import { defineWorker, ToolError } from "@networksinsights/tool-sdk/worker";
import { strToU8, type Zippable, zipSync } from "fflate";
import {
  getDocument,
  OPS,
  type PDFDocumentLoadingTask,
  type PDFDocumentProxy,
  type PDFPageProxy,
  Util,
} from "pdfjs-dist";
// @ts-expect-error: pdfjs-dist ships no type declarations for its worker module.
import * as pdfjsWorker from "pdfjs-dist/build/pdf.worker.min.mjs";
import {
  buildDocx,
  documentBlocks,
  type EncodedPicture,
  type FontInfo,
  type Job,
  type JobResult,
  LIMITS,
  MESSAGES,
  type PageContent,
  PDFJS_ASSETS,
  type PicturePlacement,
  scannedPages,
  type TextPiece,
} from "./logic";

// The Web Worker of "PDF to Word" (ADR 0051, ADR 0057, ADR 0064). PDF.js reads each page: the
// pieces of text with their positions and fonts, and, from the page's drawing operations, where
// each picture is drawn. The pictures are encoded here (PNG, or JPEG for photographs), logic.ts
// rebuilds the paragraphs and writes the parts of the .docx, and fflate zips them. PDF.js
// normally starts a worker of its own; here it is already in one, so its worker code runs in this
// thread. A PDF's own scripts never run.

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
    // Keeps each font's name, bold, italic, serif and monospace flags for the runs of text.
    fontExtraProperties: true,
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

type Matrix = [number, number, number, number, number, number];

/** A decoded image as PDF.js hands it over: a bitmap, or raw pixels of one of three kinds. */
interface PdfImage {
  width: number;
  height: number;
  bitmap?: ImageBitmap;
  kind?: number;
  data?: Uint8Array | Uint8ClampedArray;
}

/** PDF.js's ImageKind: 1 bit grey, 8-bit RGB, 8-bit RGBA. */
const GRAYSCALE_1BPP = 1;
const RGB_24BPP = 2;
const RGBA_32BPP = 3;

function objectOf(page: PDFPageProxy, id: string): Promise<PdfImage | null> {
  const store = id.startsWith("g_") ? page.commonObjs : page.objs;
  return new Promise((resolve) => {
    try {
      store.get(id, (value: unknown) => resolve((value as PdfImage | null) ?? null));
    } catch {
      resolve(null);
    }
  });
}

/** Raw pixels as RGBA, whatever kind PDF.js gave. */
function rgbaOf(image: PdfImage): Uint8ClampedArray<ArrayBuffer> | null {
  const { width, height, kind, data } = image;
  if (!data || width <= 0 || height <= 0) return null;
  const out = new Uint8ClampedArray(width * height * 4);
  if (kind === RGBA_32BPP) {
    out.set(data.subarray(0, out.length));
  } else if (kind === RGB_24BPP) {
    for (let source = 0, target = 0; target < out.length; source += 3, target += 4) {
      out[target] = data[source] ?? 0;
      out[target + 1] = data[source + 1] ?? 0;
      out[target + 2] = data[source + 2] ?? 0;
      out[target + 3] = 255;
    }
  } else if (kind === GRAYSCALE_1BPP) {
    const rowBytes = (width + 7) >> 3;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const bit = ((data[y * rowBytes + (x >> 3)] ?? 0) >> (7 - (x & 7))) & 1;
        const value = bit ? 255 : 0;
        const at = (y * width + x) * 4;
        out[at] = value;
        out[at + 1] = value;
        out[at + 2] = value;
        out[at + 3] = 255;
      }
    }
  } else {
    return null;
  }
  return out;
}

/**
 * The picture as a PNG, or a JPEG when it is an opaque photograph, scaled down to twice its shown
 * size in points (about 144 dots per inch) when its pixels are far more than the page shows.
 */
async function encode(
  image: PdfImage,
  shownWidth: number,
  shownHeight: number,
): Promise<EncodedPicture | null> {
  const { width, height } = image;
  if (width <= 0 || height <= 0) return null;
  const source = new OffscreenCanvas(width, height);
  const sourceContext = source.getContext("2d", { willReadFrequently: true });
  if (!sourceContext) return null;
  if (image.bitmap) {
    sourceContext.drawImage(image.bitmap, 0, 0);
  } else {
    const rgba = rgbaOf(image);
    if (!rgba) return null;
    sourceContext.putImageData(new ImageData(rgba, width, height), 0, 0);
  }
  const scale = Math.min(
    1,
    (2 * shownWidth) / width,
    (2 * shownHeight) / height,
    3000 / width,
    3000 / height,
  );
  const targetWidth = Math.max(1, Math.round(width * scale));
  const targetHeight = Math.max(1, Math.round(height * scale));
  let canvas = source;
  if (scale < 1) {
    canvas = new OffscreenCanvas(targetWidth, targetHeight);
    const context = canvas.getContext("2d");
    if (!context) return null;
    context.imageSmoothingQuality = "high";
    context.drawImage(source, 0, 0, targetWidth, targetHeight);
  }
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) return null;
  const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
  let transparent = false;
  for (let at = 3; at < pixels.length; at += 4) {
    if ((pixels[at] ?? 255) < 255) {
      transparent = true;
      break;
    }
  }
  // Photographs are smaller as JPEG; line art, one-bit scans and anything see-through stay PNG.
  const photo =
    !transparent &&
    image.kind !== GRAYSCALE_1BPP &&
    (image.bitmap !== undefined || image.kind === RGB_24BPP);
  const type = photo ? "jpeg" : "png";
  const blob = await canvas.convertToBlob(
    photo ? { type: "image/jpeg", quality: 0.9 } : { type: "image/png" },
  );
  return { type, bytes: new Uint8Array(await blob.arrayBuffer()) };
}

/** Where the unit square, drawn through `matrix`, lands on the page as shown. */
function box(matrix: Matrix): { x: number; y: number; width: number; height: number } {
  const [a, b, c, d, e, f] = matrix;
  const xs = [e, a + e, c + e, a + c + e];
  const ys = [f, b + f, d + f, b + d + f];
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y };
}

interface PictureState {
  pictures: EncodedPicture[];
  /** Image object id → index, so an image drawn many times is stored once. */
  seen: Map<string, number>;
}

/** The pictures of a page: follows the drawing operations to know where each image lands. */
async function pagePictures(
  page: PDFPageProxy,
  viewport: Matrix,
  state: PictureState,
): Promise<PicturePlacement[]> {
  const list = await page.getOperatorList();
  const placements: PicturePlacement[] = [];
  let ctm: Matrix = [1, 0, 0, 1, 0, 0];
  const stack: Matrix[] = [];
  for (let index = 0; index < list.fnArray.length; index++) {
    const fn = list.fnArray[index];
    const args = list.argsArray[index] as unknown[];
    if (fn === OPS.save) stack.push(ctm);
    else if (fn === OPS.restore) ctm = stack.pop() ?? ctm;
    else if (fn === OPS.transform) ctm = Util.transform(ctm, args as Matrix) as Matrix;
    else if (fn === OPS.paintFormXObjectBegin) {
      stack.push(ctm);
      const matrix = args[0];
      if (Array.isArray(matrix) && matrix.length === 6)
        ctm = Util.transform(ctm, matrix as Matrix) as Matrix;
    } else if (fn === OPS.paintFormXObjectEnd) ctm = stack.pop() ?? ctm;
    else if (fn === OPS.paintImageXObject || fn === OPS.paintInlineImageXObject) {
      const placed = box(Util.transform(viewport, ctm) as Matrix);
      if (placed.width < 8 || placed.height < 8) continue;
      const id = fn === OPS.paintImageXObject && typeof args[0] === "string" ? args[0] : null;
      let image = id !== null ? state.seen.get(id) : undefined;
      if (image === undefined) {
        if (state.pictures.length >= LIMITS.maxPictures) continue;
        const object = id !== null ? await objectOf(page, id) : (args[0] as PdfImage | null);
        if (!object) continue;
        const encoded = await encode(object, placed.width, placed.height).catch(() => null);
        if (!encoded) continue;
        image = state.pictures.length;
        state.pictures.push(encoded);
        if (id !== null) state.seen.set(id, image);
      }
      placements.push({ image, ...placed });
    }
  }
  return placements;
}

const NO_FONT: FontInfo = { name: "", bold: false, italic: false, serif: false, mono: false };

function fontOf(page: PDFPageProxy, id: string, cache: Map<string, FontInfo>): FontInfo {
  const known = cache.get(id);
  if (known) return known;
  let info = NO_FONT;
  try {
    const font = page.commonObjs.get(id) as {
      name?: string;
      bold?: boolean;
      italic?: boolean;
      isSerifFont?: boolean;
      isMonospace?: boolean;
    } | null;
    if (font) {
      info = {
        name: font.name ?? "",
        bold: font.bold === true,
        italic: font.italic === true,
        serif: font.isSerifFont === true,
        mono: font.isMonospace === true,
      };
    }
  } catch {
    // Not loaded: the run keeps the body style.
  }
  cache.set(id, info);
  return info;
}

defineWorker<Job, JobResult>(async (job, { progress, signal }) => {
  const { task, document } = await open(job.file);
  try {
    if (document.numPages === 0) throw new ToolError(MESSAGES.noPages);
    if (job.kind === "count") return { kind: "count", pages: document.numPages };

    const contents: PageContent[] = [];
    const state: PictureState = { pictures: [], seen: new Map() };
    const fonts = new Map<string, FontInfo>();
    for (const [index, number] of job.pages.entries()) {
      signal.throwIfAborted();
      progress({ done: index, total: job.pages.length + 1, stage: `Page ${number}` });
      const page = await document.getPage(number);
      try {
        const viewport = page.getViewport({ scale: 1 });
        const transform = viewport.transform as Matrix;
        // The drawing operations first: they also load the fonts the text needs.
        const pictures = await pagePictures(page, transform, state);
        const content = await page.getTextContent();
        const pieces: TextPiece[] = [];
        for (const item of content.items) {
          if (!("str" in item) || item.str === "") continue;
          const [a = 0, b = 0, c = 0, d = 0, x = 0, y = 0] = Util.transform(
            transform,
            item.transform,
          );
          // Only text that runs left to right on the page as shown: no rotated watermarks.
          if (a <= 0 || Math.abs(b) > 0.1 * a) continue;
          const size = Math.hypot(c, d) || item.height;
          pieces.push({
            text: item.str,
            x,
            y,
            width: item.width,
            size,
            font: fontOf(page, item.fontName, fonts),
          });
        }
        contents.push({ width: viewport.width, height: viewport.height, pieces, pictures });
      } catch (caught) {
        if (caught instanceof ToolError) throw caught;
        throw new ToolError(MESSAGES.failed);
      } finally {
        page.cleanup();
      }
    }
    signal.throwIfAborted();
    progress({
      done: job.pages.length,
      total: job.pages.length + 1,
      stage: "Writing the Word file",
    });

    const scanned = scannedPages(contents);
    if (contents.every((page) => page.pieces.length === 0 && page.pictures.length === 0))
      throw new ToolError(MESSAGES.nothing);
    const blocks = documentBlocks(contents);
    const docx = buildDocx(
      contents.map((page, index) => ({ page, blocks: blocks[index] ?? [] })),
      state.pictures,
      { pageBreaks: job.pageBreaks, title: job.title },
    );
    let bytes: Uint8Array<ArrayBuffer>;
    try {
      const files: Zippable = {};
      for (const [path, text] of Object.entries(docx.files)) files[path] = strToU8(text);
      for (const { path, image } of docx.media) {
        const picture = state.pictures[image];
        // Pictures are already compressed: stored as they are.
        if (picture) files[path] = [picture.bytes, { level: 0 }];
      }
      // fflate always makes a new, plain ArrayBuffer.
      bytes = zipSync(files, { level: 6 }) as Uint8Array<ArrayBuffer>;
    } catch {
      throw new ToolError(MESSAGES.zipFailed);
    }
    progress({ done: job.pages.length + 1, total: job.pages.length + 1 });
    return {
      kind: "convert",
      bytes,
      stats: { ...docx.stats, scannedPages: scanned },
      preview: docx.preview,
    };
  } finally {
    await task.destroy();
  }
});
