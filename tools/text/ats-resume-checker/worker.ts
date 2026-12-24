import { mainPartPath } from "@networksinsights/tool-sdk/docx";
import { OfficeError, openOffice } from "@networksinsights/tool-sdk/office";
import { defineWorker, ToolError } from "@networksinsights/tool-sdk/worker";
import { Inflate } from "fflate";
import {
  getDocument,
  OPS,
  type PDFDocumentLoadingTask,
  type PDFDocumentProxy,
  Util,
} from "pdfjs-dist";
// @ts-expect-error: pdfjs-dist ships no type declarations for its worker module.
import * as pdfjsWorker from "pdfjs-dist/build/pdf.worker.min.mjs";
import {
  ARCHIVE_LIMITS,
  type Job,
  LIMITS,
  MESSAGES,
  PDFJS_ASSETS,
  type PdfPage,
  packageMessage,
  type Result,
  readDocx,
  readPdf,
  type TextPiece,
} from "./logic";

// The Web Worker of "ATS Resume Checker" (ADR 0057, ADR 0064, ADR 0093). A PDF is read with PDF.js and
// a Word file, once its index has passed the tool SDK's checks, part by part; logic.ts turns both into
// the lines a program would get. PDF.js normally starts a worker of its own; here it is already in one.
// A PDF's own scripts never run, and nothing leaves the device.

(globalThis as { pdfjsWorker?: unknown }).pdfjsWorker = pdfjsWorker;

/** Canvases for PDF.js, with no document. */
class OffscreenCanvasFactory {
  create(width: number, height: number) {
    if (width <= 0 || height <= 0) throw new Error("Invalid canvas size");
    const canvas = new OffscreenCanvas(width, height);
    return { canvas, context: canvas.getContext("2d", { willReadFrequently: true }) };
  }
  reset(target: { canvas: OffscreenCanvas | null }, width: number, height: number) {
    if (!target.canvas) throw new Error("Canvas is not specified");
    target.canvas.width = width;
    target.canvas.height = height;
  }
  destroy(target: { canvas: OffscreenCanvas | null; context: unknown }) {
    if (target.canvas) {
      target.canvas.width = 0;
      target.canvas.height = 0;
    }
    target.canvas = null;
    target.context = null;
  }
}

/** No SVG filters in a worker: PDF.js then draws without them, as it does in Node. */
class NoFilterFactory {
  addFilter() {
    return "none";
  }
  addHCMFilter() {
    return "none";
  }
  addAlphaFilter() {
    return "none";
  }
  addLuminosityFilter() {
    return "none";
  }
  addKnockoutFilter() {
    return "none";
  }
  addHighlightHCMFilter() {
    return "none";
  }
  addSelectionHCMFilter() {
    return "none";
  }
  destroy() {}
}

const origin = () => self.location.origin;

async function openPdf(
  file: Blob,
): Promise<{ task: PDFDocumentLoadingTask; document: PDFDocumentProxy }> {
  const data = new Uint8Array(await file.arrayBuffer());
  const base = new URL(PDFJS_ASSETS, origin()).href;
  const task = getDocument({
    data,
    isEvalSupported: false,
    enableXfa: false,
    disableFontFace: true,
    useSystemFonts: false,
    isOffscreenCanvasSupported: true,
    // Set, so PDF.js does not read `document.baseURI` to decide it: there is no document here.
    useWorkerFetch: true,
    cMapUrl: `${base}cmaps/`,
    cMapPacked: true,
    standardFontDataUrl: `${base}standard_fonts/`,
    wasmUrl: `${base}wasm/`,
    iccUrl: `${base}iccs/`,
    CanvasFactory: OffscreenCanvasFactory,
    FilterFactory: NoFilterFactory,
    verbosity: 0,
  } as Parameters<typeof getDocument>[0]);
  try {
    return { task, document: await task.promise };
  } catch (caught) {
    await task.destroy();
    if ((caught as { name?: string }).name === "PasswordException") {
      throw new ToolError(MESSAGES.protected);
    }
    throw new ToolError(MESSAGES.damaged);
  }
}

/** Every page's pieces of text with their places, and how many pictures it shows. */
async function pdfPages(
  file: Blob,
  progress: (done: number, total: number) => void,
  signal: { throwIfAborted(): void },
): Promise<PdfPage[]> {
  const { task, document } = await openPdf(file);
  try {
    const total = document.numPages;
    if (total > LIMITS.maxPages) throw new ToolError(MESSAGES.tooManyPages(total));
    const pages: PdfPage[] = [];
    for (let number = 1; number <= total; number++) {
      signal.throwIfAborted();
      progress(number - 1, total);
      const page = await document.getPage(number);
      try {
        const viewport = page.getViewport({ scale: 1 });
        const content = await page.getTextContent();
        const pieces: TextPiece[] = [];
        for (const item of content.items) {
          if (!("str" in item) || item.str === "") continue;
          const [a = 0, b = 0, c = 0, d = 0, x = 0, y = 0] = Util.transform(
            viewport.transform,
            item.transform,
          );
          // Only text that runs left to right as shown: no watermarks set at an angle.
          if (a <= 0 || Math.abs(b) > 0.1 * a) continue;
          const size = Math.hypot(c, d) || item.height;
          pieces.push({ text: item.str, x, y, width: item.width, size, font: NO_FONT });
        }
        const { fnArray } = await page.getOperatorList();
        const pictures = fnArray.filter(
          (fn) => fn === OPS.paintImageXObject || fn === OPS.paintInlineImageXObject,
        ).length;
        pages.push({ width: viewport.width, pieces, pictures });
      } catch {
        throw new ToolError(MESSAGES.damaged);
      } finally {
        page.cleanup();
      }
    }
    return pages;
  } finally {
    await task.destroy();
  }
}

/** The font of a piece plays no part in reading it as plain text. */
const NO_FONT = { name: "", bold: false, italic: false, serif: false, mono: false };

defineWorker<Job, Result>(async (job, { progress, signal }) => {
  if (job.kind === "pdf")
    return readPdf(await pdfPages(job.file, (done, total) => progress({ done, total }), signal));
  const bytes = new Uint8Array(await job.file.arrayBuffer());
  try {
    const office = openOffice(bytes, ARCHIVE_LIMITS, Inflate);
    const read = readDocx(office.text, mainPartPath(office.text("_rels/.rels")));
    if (!read.ok)
      throw new ToolError(read.problem === "notWord" ? MESSAGES.notAResume : MESSAGES.damaged);
    return read.reading;
  } catch (caught) {
    if (caught instanceof OfficeError) throw new ToolError(packageMessage(caught.problem));
    throw caught;
  }
});
