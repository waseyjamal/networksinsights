import { defineWorker, ToolError } from "@networksinsights/tool-sdk/worker";
import { BlendMode, PDFDocument, rgb } from "pdf-lib";
import { getDocument, type PDFDocumentLoadingTask, type PDFDocumentProxy, Util } from "pdfjs-dist";
// @ts-expect-error: pdfjs-dist ships no type declarations for its worker module.
import * as pdfjsWorker from "pdfjs-dist/build/pdf.worker.min.mjs";
import {
  compareLooks,
  compareTexts,
  extraPages,
  type Grey,
  gather,
  type Input,
  type Job,
  type JobResult,
  LIMITS,
  LOOKS_SIDE,
  lookChange,
  type Mark,
  MESSAGES,
  type PageText,
  PDFJS_ASSETS,
  PREVIEW_SIDE,
  pagesToLook,
  type Source,
  type TextPiece,
} from "./logic";

// The Web Worker of "Compare Two PDFs" (ADR 0051, ADR 0057). PDF.js reads the words of both PDFs with
// their places, draws the pages the visitor looks at, and draws pages with no words in grey so that
// they can be compared by their looks. The two files in use stay open here. A marked copy is the
// original with see-through boxes added by pdf-lib. PDF.js normally starts a worker of its own; here
// it is already in one, so its worker code runs in this thread. A PDF's own scripts never run.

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

interface Opened {
  task: PDFDocumentLoadingTask;
  document: PDFDocumentProxy;
  texts: PageText[];
}

const files = new Map<number, Promise<Opened>>();

async function load(file: File): Promise<Opened> {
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
  let document: PDFDocumentProxy;
  try {
    document = await task.promise;
  } catch (caught) {
    await task.destroy();
    if ((caught as { name?: string }).name === "PasswordException")
      throw new ToolError(MESSAGES.locked);
    throw new ToolError(MESSAGES.unreadable);
  }
  if (document.numPages > LIMITS.maxPages) {
    await task.destroy();
    throw new ToolError(MESSAGES.tooManyPages);
  }
  const texts: PageText[] = [];
  try {
    for (let number = 1; number <= document.numPages; number++)
      texts.push(await read(document, number));
  } catch {
    await task.destroy();
    throw new ToolError(MESSAGES.unreadable);
  }
  return { task, document, texts };
}

/** The pieces of text of one page, placed on it as it is shown. */
async function read(document: PDFDocumentProxy, number: number): Promise<PageText> {
  const page = await document.getPage(number);
  const viewport = page.getViewport({ scale: 1 });
  const content = await page.getTextContent();
  const pieces: TextPiece[] = [];
  for (const item of content.items) {
    if (!("str" in item) || item.str === "") continue;
    const [a = 0, b = 0, c = 0, d = 0, x = 0, y = 0] = Util.transform(
      viewport.transform,
      item.transform,
    );
    const along = Math.hypot(a, b) || 1;
    pieces.push({
      text: item.str,
      x,
      y,
      dx: a / along,
      dy: b / along,
      length: item.width,
      size: Math.hypot(c, d) || item.height,
    });
  }
  page.cleanup();
  return { width: viewport.width, height: viewport.height, pieces };
}

/** The file, opened now or before. Two are in use at a time; an older one is closed. */
function open(source: Source): Promise<Opened> {
  const known = files.get(source.id);
  if (known) return known;
  const opening = load(source.file);
  files.set(source.id, opening);
  opening.catch(() => files.delete(source.id));
  for (const old of [...files.keys()].slice(0, -2)) {
    files.get(old)?.then(
      ({ task }) => task.destroy(),
      () => {},
    );
    files.delete(old);
  }
  return opening;
}

async function draw(document: PDFDocumentProxy, number: number, scale: number) {
  const page = await document.getPage(number);
  try {
    const viewport = page.getViewport({ scale });
    const canvas = new OffscreenCanvas(
      Math.max(1, Math.round(viewport.width)),
      Math.max(1, Math.round(viewport.height)),
    );
    const context = canvas.getContext("2d", { alpha: false, willReadFrequently: true });
    if (!context) throw new ToolError(MESSAGES.renderFailed);
    context.fillStyle = "white";
    context.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({
      canvas: canvas as unknown as HTMLCanvasElement,
      canvasContext: context as unknown as CanvasRenderingContext2D,
      viewport,
    }).promise;
    return { canvas, context };
  } catch {
    throw new ToolError(MESSAGES.renderFailed);
  } finally {
    page.cleanup();
  }
}

/** One page in grey, drawn as large as the comparison needs and fitted to `size`. */
async function grey(file: Opened, number: number, size: { width: number; height: number }) {
  const text = file.texts[number - 1];
  const scale = size.width / (text?.width || 1);
  const { canvas } = await draw(file.document, number, scale);
  const fitted = new OffscreenCanvas(size.width, size.height);
  const context = fitted.getContext("2d", { alpha: false, willReadFrequently: true });
  if (!context) throw new ToolError(MESSAGES.renderFailed);
  context.fillStyle = "white";
  context.fillRect(0, 0, size.width, size.height);
  context.drawImage(canvas, 0, 0);
  const { data } = context.getImageData(0, 0, size.width, size.height);
  const pixels = new Uint8Array(size.width * size.height);
  for (let at = 0; at < pixels.length; at++)
    pixels[at] =
      0.299 * (data[at * 4] ?? 0) +
      0.587 * (data[at * 4 + 1] ?? 0) +
      0.114 * (data[at * 4 + 2] ?? 0);
  return { ...size, pixels } satisfies Grey;
}

async function compare(
  left: Opened,
  right: Opened,
  options: Input,
  step: (done: number, total: number) => void,
) {
  const words =
    options.method === "looks"
      ? { changes: [], same: 0, approximate: false }
      : compareTexts(left.texts, right.texts, options);
  const wanted = pagesToLook(left.texts, right.texts, options.method);
  const looked = wanted.slice(0, LIMITS.maxLooks);
  const looks = options.method === "looks" ? extraPages(left.texts.length, right.texts.length) : [];
  for (const [index, page] of looked.entries()) {
    step(index, looked.length);
    const { width = 1, height = 1 } = left.texts[page - 1] ?? {};
    const scale = LOOKS_SIDE / Math.max(width, height);
    const size = { width: Math.round(width * scale), height: Math.round(height * scale) };
    const found = compareLooks(await grey(left, page, size), await grey(right, page, size));
    for (const [at, box] of found.left.entries()) {
      const other = found.right[at];
      if (other) looks.push(lookChange(page, [box], [other]));
    }
  }
  return gather(words, looks, looked, wanted.length - looked.length);
}

const TONES = {
  added: rgb(0.2, 0.75, 0.35),
  removed: rgb(0.95, 0.35, 0.3),
  changed: rgb(1, 0.8, 0.2),
};

/** A copy of the PDF with its marks drawn over it, see-through like a marker pen. */
async function markCopy(source: Source, marks: readonly Mark[]): Promise<Uint8Array<ArrayBuffer>> {
  let pdf: PDFDocument;
  try {
    pdf = await PDFDocument.load(await source.file.arrayBuffer(), { updateMetadata: false });
  } catch {
    throw new ToolError(MESSAGES.noCopy);
  }
  const { document } = await open(source);
  for (let number = 1; number <= pdf.getPageCount(); number++) {
    const own = marks.filter((mark) => mark.page === number);
    if (own.length === 0) continue;
    // PDF.js turns a place on the page as shown into the PDF's own coordinates, rotation included.
    const viewport = (await document.getPage(number)).getViewport({ scale: 1 });
    const page = pdf.getPage(number - 1);
    for (const mark of own) {
      const [x1 = 0, y1 = 0] = viewport.convertToPdfPoint(
        mark.x * viewport.width,
        mark.y * viewport.height,
      );
      const [x2 = 0, y2 = 0] = viewport.convertToPdfPoint(
        (mark.x + mark.width) * viewport.width,
        (mark.y + mark.height) * viewport.height,
      );
      page.drawRectangle({
        x: Math.min(x1, x2),
        y: Math.min(y1, y2),
        width: Math.abs(x2 - x1),
        height: Math.abs(y2 - y1),
        color: TONES[mark.tone],
        opacity: 0.45,
        blendMode: BlendMode.Multiply,
      });
    }
  }
  return (await pdf.save()) as Uint8Array<ArrayBuffer>;
}

defineWorker<Job, JobResult>(async (job, { progress, signal }) => {
  if (job.kind === "open") {
    const { document, texts } = await open(job.source);
    const words = texts.reduce((sum, page) => sum + page.pieces.length, 0);
    return { kind: "open", pages: document.numPages, words };
  }
  if (job.kind === "page") {
    const { document, texts } = await open(job.source);
    const { width = 1, height = 1 } = texts[job.page - 1] ?? {};
    const { canvas } = await draw(document, job.page, PREVIEW_SIDE / Math.max(width, height));
    const picture = await canvas.convertToBlob({ type: "image/jpeg", quality: 0.9 });
    return { kind: "page", picture, aspectRatio: width / height };
  }
  if (job.kind === "mark") return { kind: "mark", bytes: await markCopy(job.source, job.marks) };
  const [left, right] = [await open(job.left), await open(job.right)];
  const comparison = await compare(left, right, job.options, (done, total) => {
    signal.throwIfAborted();
    progress({ done, total, stage: `Comparing page ${done + 1}` });
  });
  return { kind: "compare", comparison };
});
