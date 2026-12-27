// fontkit's Indic shaper uses regenerator-runtime's generators: it must load first (ADR 0087).
import "regenerator-runtime/runtime.js";
import { OfficeError, type OfficePackage, openOffice } from "@networksinsights/tool-sdk/office";
import { measurerFor } from "@networksinsights/tool-sdk/pdf-fonts";
import { embedFonts, pdfPainter } from "@networksinsights/tool-sdk/print-worker";
import { defineWorker, ToolError } from "@networksinsights/tool-sdk/worker";
import { openWorkbook, readSheet, type Workbook, XlsxError } from "@networksinsights/tool-sdk/xlsx";
import fontkit from "@pdf-lib/fontkit";
import { Inflate } from "fflate";
import {
  clip,
  degrees,
  drawText,
  endPath,
  LineCapStyle,
  PDFDocument,
  PDFHexString,
  type PDFImage,
  PDFName,
  PDFOperator,
  PDFOperatorNames,
  popGraphicsState,
  pushGraphicsState,
  rectangle,
  rgb,
} from "pdf-lib";
import {
  ARCHIVE_LIMITS,
  drawPage,
  fontsNeeded,
  type Job,
  type JobResult,
  type LayoutOptions,
  type Leftover,
  LIMITS,
  MESSAGES,
  notesFor,
  officeMessage,
  type PagePlan,
  placeGrid,
  planPages,
  titleOf,
  usedRange,
} from "./logic";

// The Web Worker of "Excel to PDF Converter" (ADR 0057, ADR 0064, ADR 0087, ADR 0090). The .xlsx is
// a ZIP: its index is checked before anything is unpacked, then only the parts that are asked for
// are inflated, each stopped the moment it passes its declared size. The sheets are laid out by
// layout.ts, measured with the Noto fonts this site serves, and drawn with pdf-lib, whose fontkit
// shapes Hindi. No formula and no macro runs. Nothing leaves the device.

/** Runs one step of reading the package, wording its problem for the visitor. */
function guard<T>(step: () => T): T {
  try {
    return step();
  } catch (caught) {
    if (caught instanceof OfficeError) throw new ToolError(officeMessage(caught.problem));
    if (caught instanceof XlsxError) throw new ToolError(MESSAGES[caught.problem]);
    throw caught;
  }
}

async function openBook(file: File): Promise<{ office: OfficePackage; book: Workbook }> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  return guard(() => {
    const office = openOffice(bytes, ARCHIVE_LIMITS, Inflate);
    if (office.names.includes("xl/workbook.bin")) throw new ToolError(MESSAGES.binary);
    return { office, book: openWorkbook((path) => office.text(path)) };
  });
}

/** A picture the PDF can hold: PNG and JPEG as they are, others redrawn as PNG by the browser. */
async function embedPicture(document: PDFDocument, bytes: Uint8Array): Promise<PDFImage | null> {
  try {
    if (bytes[0] === 0x89 && bytes[1] === 0x50) return await document.embedPng(bytes);
    if (bytes[0] === 0xff && bytes[1] === 0xd8) return await document.embedJpg(bytes);
  } catch {
    // An unusual PNG or JPEG: the browser may still draw it, below.
  }
  try {
    const bitmap = await createImageBitmap(new Blob([bytes as Uint8Array<ArrayBuffer>]));
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const context = canvas.getContext("2d");
    if (!context) return null;
    context.drawImage(bitmap, 0, 0);
    bitmap.close();
    const png = await canvas.convertToBlob({ type: "image/png" });
    return await document.embedPng(new Uint8Array(await png.arrayBuffer()));
  } catch {
    return null;
  }
}

const PDF_TOOLS = {
  clip,
  degrees,
  drawText,
  endPath,
  LineCapStyle,
  PDFHexString,
  PDFName,
  PDFOperator,
  PDFOperatorNames,
  popGraphicsState,
  pushGraphicsState,
  rectangle,
  rgb,
};

defineWorker<Job, JobResult>(async (job, { progress, signal }) => {
  const { office, book } = await openBook(job.file);
  if (job.kind === "open")
    return { kind: "open", sheets: book.sheets.map(({ name, hidden }) => ({ name, hidden })) };

  progress({ done: 0, total: 1, stage: "Reading the sheets" });
  const sheets = job.sheets.map((index) => guard(() => readSheet(book, index)));
  signal.throwIfAborted();

  progress({ done: 0, total: 1, stage: "Loading the fonts" });
  const pdf = await PDFDocument.create();
  pdf.registerFontkit(fontkit);
  const fonts = await embedFonts(pdf, fontsNeeded(book, sheets));
  signal.throwIfAborted();

  progress({ done: 0, total: 1, stage: "Laying out the pages" });
  const left: Leftover = {
    missing: {},
    unsaved: 0,
    charts: 0,
    shapes: 0,
    conditional: [],
    empty: [],
    pictures: 0,
    cut: false,
    scale: 1,
  };
  const env = { measurer: measurerFor(fonts), tally: left };
  const options: LayoutOptions = {
    ...job.options,
    fileName: job.file.name,
    date: job.date,
    time: job.time,
  };
  const plans: PagePlan[] = [];
  const images = new Map<string, PDFImage | null>();
  for (const sheet of sheets) {
    left.charts += sheet.skipped.charts;
    left.shapes += sheet.skipped.shapes;
    if (sheet.skipped.conditional) left.conditional.push(sheet.name);
    const used = usedRange(sheet, book);
    const blocks = sheet.printArea.length > 0 ? sheet.printArea : used ? [used] : [];
    const before = plans.length;
    for (const block of blocks) {
      // A print area of whole columns reaches the end of the sheet: only its used part is drawn.
      const range = used
        ? {
            ...block,
            bottom: Math.min(block.bottom, Math.max(used.bottom, block.top)),
            right: Math.min(block.right, Math.max(used.right, block.left)),
          }
        : null;
      if (range)
        plans.push(...planPages(placeGrid(sheet, book, range, env, options.region), options));
    }
    if (plans.length === before) left.empty.push(sheet.name);
    for (const { path } of sheet.pictures) {
      if (images.has(path)) continue;
      const bytes = guard(() => office.bytes(path));
      images.set(path, bytes ? await embedPicture(pdf, bytes) : null);
    }
    signal.throwIfAborted();
  }
  if (plans.length === 0) throw new ToolError(MESSAGES.empty);
  left.cut = plans.length > LIMITS.maxPages;
  left.pictures = [...images.values()].filter((image) => image === null).length;
  const pages = plans.slice(0, LIMITS.maxPages);
  left.scale = Math.min(...pages.map((plan) => plan.scale));

  const paint = pdfPainter(PDF_TOOLS, pdf, fonts);
  for (const [index, plan] of pages.entries()) {
    signal.throwIfAborted();
    if (index % 5 === 0)
      progress({ done: index, total: pages.length, stage: `Drawing page ${index + 1}` });
    paint(drawPage(plan, index + 1, pages.length, options, env), images);
  }
  pdf.setTitle(titleOf(job.file.name));
  pdf.setCreator("NetworksInsights Excel to PDF Converter");
  pdf.setProducer("pdf-lib (https://github.com/Hopding/pdf-lib)");
  const saved = await pdf.save({ useObjectStreams: true });
  return {
    kind: "convert",
    bytes: saved as Uint8Array<ArrayBuffer>,
    pages: pages.length,
    notes: notesFor(left),
  };
});
