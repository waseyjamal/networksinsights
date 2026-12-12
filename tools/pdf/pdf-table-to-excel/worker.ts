import { defineWorker, ToolError } from "@networksinsights/tool-sdk/worker";
import { strToU8, zipSync } from "fflate";
import { getDocument, type PDFDocumentLoadingTask, type PDFDocumentProxy, Util } from "pdfjs-dist";
// @ts-expect-error: pdfjs-dist ships no type declarations for its worker module.
import * as pdfjsWorker from "pdfjs-dist/build/pdf.worker.min.mjs";
import { type Job, type JobResult, MESSAGES, PDFJS_ASSETS, type Word } from "./logic";

// The Web Worker of "PDF Table to Excel" (ADR 0051, ADR 0057, ADR 0064). PDF.js reads the PDF and
// gives each piece of text with its position; this worker moves every position onto the page as it
// is shown (top left at 0, y going down, the page's rotation applied), keeps only text that runs
// left to right, and sends the words back for logic.ts to build the table. The Excel file is
// zipped here with fflate. PDF.js normally starts a worker of its own; here it is already in one,
// so its worker code runs in this thread. Nothing is drawn, and a PDF's own scripts never run.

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

async function open(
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
      throw new ToolError(MESSAGES.encrypted);
    }
    throw new ToolError(MESSAGES.unreadable);
  }
}

defineWorker<Job, JobResult>(async (job, { progress, signal }) => {
  if (job.kind === "zip") {
    try {
      const files: Record<string, Uint8Array> = {};
      for (const [path, text] of Object.entries(job.files)) files[path] = strToU8(text);
      // fflate always makes a new, plain ArrayBuffer.
      return { kind: "zip", bytes: zipSync(files, { level: 6 }) as Uint8Array<ArrayBuffer> };
    } catch {
      throw new ToolError(MESSAGES.zipFailed);
    }
  }

  const { task, document } = await open(job.file);
  try {
    if (document.numPages === 0) throw new ToolError(MESSAGES.noPages);
    if (job.kind === "count") return { kind: "count", pages: document.numPages };

    const pages: { page: number; width: number; words: Word[] }[] = [];
    for (const [index, number] of job.pages.entries()) {
      signal.throwIfAborted();
      progress({ done: index, total: job.pages.length, stage: `Page ${number}` });
      const page = await document.getPage(number);
      try {
        const viewport = page.getViewport({ scale: 1 });
        const content = await page.getTextContent();
        const words: Word[] = [];
        for (const item of content.items) {
          if (!("str" in item) || item.str.trim() === "") continue;
          const [a = 0, b = 0, c = 0, d = 0, x = 0, y = 0] = Util.transform(
            viewport.transform,
            item.transform,
          );
          // Only text that runs left to right on the page as shown: no vertical or upside-down labels.
          if (a <= 0 || Math.abs(b) > 0.1 * a) continue;
          const height = Math.hypot(c, d) || item.height;
          words.push({ text: item.str, x, y, width: item.width, height });
        }
        pages.push({ page: number, width: viewport.width, words });
      } catch {
        throw new ToolError(MESSAGES.failed);
      } finally {
        page.cleanup();
      }
    }
    progress({ done: job.pages.length, total: job.pages.length });
    return { kind: "read", pages };
  } finally {
    await task.destroy();
  }
});
