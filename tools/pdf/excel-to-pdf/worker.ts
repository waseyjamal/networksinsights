// fontkit's Indic shaper uses regenerator-runtime's generators: it must load first (ADR 0087).
import "regenerator-runtime/runtime.js";
import { OfficeError, type OfficePackage, openOffice } from "@networksinsights/tool-sdk/office";
import { measurerFor } from "@networksinsights/tool-sdk/pdf-fonts";
import { defineWorker, ToolError } from "@networksinsights/tool-sdk/worker";
import { openWorkbook, readSheet, type Workbook, XlsxError } from "@networksinsights/tool-sdk/xlsx";
import fontkit from "@pdf-lib/fontkit";
import { Inflate } from "fflate";
import {
  clip,
  degrees,
  endPath,
  PDFDocument,
  type PDFFont,
  PDFHexString,
  type PDFImage,
  PDFName,
  PDFOperator,
  PDFOperatorNames,
  type PDFPage,
  popGraphicsState,
  pushGraphicsState,
  rectangle,
  rgb,
  drawText as textOperators,
} from "pdf-lib";
import {
  ARCHIVE_LIMITS,
  alignGlyphs,
  drawPage,
  FONT_FILES,
  type FontKey,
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
  type PdfPage,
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

async function loadFonts(document: PDFDocument, keys: readonly FontKey[]) {
  const fonts = new Map<FontKey, PDFFont>();
  await Promise.all(
    keys.map(async (key) => {
      let bytes: ArrayBuffer;
      try {
        const response = await fetch(new URL(FONT_FILES[key], self.location.origin));
        if (!response.ok) throw new Error(String(response.status));
        bytes = await response.arrayBuffer();
      } catch {
        throw new ToolError(MESSAGES.noFonts);
      }
      // Padded first, or fontkit's subset of the Latin fonts loses glyphs (pdf-fonts.ts).
      fonts.set(
        key,
        await document.embedFont(alignGlyphs(new Uint8Array(bytes)), { subset: true }),
      );
    }),
  );
  return fonts;
}

const DASHES = { solid: null, dashed: [3, 2], dotted: [0.8, 1.6] } as const;

/** Draws the marks of one page. Shaped words and colours are kept: a sheet repeats them. */
function painter(pdf: PDFDocument, fonts: ReadonlyMap<FontKey, PDFFont>) {
  const encoded = new Map<string, PDFHexString>();
  const colors = new Map<string, ReturnType<typeof rgb>>();
  const colorOf = (hex: string) => {
    let color = colors.get(hex);
    if (!color) {
      const value = Number.parseInt(hex, 16);
      color = rgb(((value >> 16) & 255) / 255, ((value >> 8) & 255) / 255, (value & 255) / 255);
      colors.set(hex, color);
    }
    return color;
  };
  const encode = (key: FontKey, font: PDFFont, text: string) => {
    const id = `${key}\u0000${text}`;
    let hex = encoded.get(id);
    if (!hex) {
      hex = font.encodeText(text) as PDFHexString;
      encoded.set(id, hex);
    }
    return hex;
  };
  /** Begins a marked span whose ActualText is the text in typed order, for copying and search. */
  const beginActualText = (page: PDFPage, text: string) => {
    // BDC takes an inline property dictionary (ISO 32000-1, 14.6.2); pdf-lib's operator type does
    // not list PDFDict, but writes it as `<< … >>` like any other operand.
    const operand = pdf.context.obj({ ActualText: PDFHexString.fromText(text) });
    page.pushOperators(
      PDFOperator.of(PDFOperatorNames.BeginMarkedContentSequence, [
        PDFName.of("Span"),
        operand as unknown as PDFName,
      ]),
    );
  };

  return (laid: PdfPage, images: ReadonlyMap<string, PDFImage | null>) => {
    const page = pdf.addPage([laid.width, laid.height]);
    const flip = (y: number) => laid.height - y;
    const fontNames = new Map<FontKey, PDFName>();
    for (const mark of laid.marks) {
      switch (mark.kind) {
        case "clip":
          page.pushOperators(
            pushGraphicsState(),
            rectangle(mark.x, flip(mark.y + mark.height), mark.width, mark.height),
            clip(),
            endPath(),
          );
          break;
        case "unclip":
          page.pushOperators(popGraphicsState());
          break;
        case "rect":
          page.drawRectangle({
            x: mark.x,
            y: flip(mark.y + mark.height),
            width: mark.width,
            height: mark.height,
            color: colorOf(mark.color),
          });
          break;
        case "line": {
          const dash = DASHES[mark.dash];
          page.drawLine({
            start: { x: mark.x1, y: flip(mark.y1) },
            end: { x: mark.x2, y: flip(mark.y2) },
            thickness: mark.width,
            color: colorOf(mark.color),
            ...(dash ? { dashArray: [...dash] } : {}),
          });
          break;
        }
        case "image": {
          const image = images.get(mark.path);
          const box = {
            x: mark.x,
            y: flip(mark.y + mark.height),
            width: mark.width,
            height: mark.height,
          };
          if (image) page.drawImage(image, box);
          else page.drawRectangle({ ...box, color: colorOf("E5E5E5") });
          break;
        }
        case "text": {
          const key: FontKey = fonts.has(mark.font) ? mark.font : "sans";
          const font = fonts.get(key);
          if (!font) break;
          let name = fontNames.get(key);
          if (!name) {
            name = page.node.newFontDictionary(font.name, font.ref);
            fontNames.set(key, name);
          }
          if (mark.actualText) beginActualText(page, mark.text);
          page.pushOperators(
            ...textOperators(encode(key, font, mark.text), {
              x: mark.x,
              y: flip(mark.y),
              size: mark.size,
              font: name,
              color: colorOf(mark.color),
              rotate: degrees(mark.angle),
              xSkew: degrees(0),
              // A font with no italic of its own is slanted 12 degrees (the text matrix's c term).
              ySkew: degrees(mark.skew ? 12 : 0),
            }),
          );
          if (mark.actualText)
            page.pushOperators(PDFOperator.of(PDFOperatorNames.EndMarkedContent));
          break;
        }
      }
    }
  };
}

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
  const fonts = await loadFonts(pdf, fontsNeeded(book, sheets));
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

  const paint = painter(pdf, fonts);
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
