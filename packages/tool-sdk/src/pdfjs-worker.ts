// How a tool's worker opens a PDF with PDF.js (ADR 0057, ADR 0094). For worker.ts only. PDF.js itself is
// imported by the tool's worker; this file gives the options for its `getDocument`: canvases with no
// document, no SVG filters, the data files this site serves, and never a script of the PDF's own.

declare const self: { location: { origin: string } };
interface Canvas {
  width: number;
  height: number;
  getContext(
    kind: "2d",
    options?: { willReadFrequently: boolean },
  ): { fillStyle: unknown; fillRect(x: number, y: number, w: number, h: number): void } | null;
}
declare const OffscreenCanvas: new (width: number, height: number) => Canvas;

/** PDF.js's data files, served from this site. Keep the version in step with pdfjs-dist. */
export const PDFJS_ASSETS = "/vendor/pdfjs/6.3.289/";

/** Canvases for PDF.js, with no document. */
class OffscreenCanvasFactory {
  create(width: number, height: number) {
    if (width <= 0 || height <= 0) throw new Error("Invalid canvas size");
    const canvas = new OffscreenCanvas(width, height);
    return { canvas, context: canvas.getContext("2d", { willReadFrequently: true }) };
  }
  reset(target: { canvas: Canvas | null }, width: number, height: number) {
    if (!target.canvas) throw new Error("Canvas is not specified");
    target.canvas.width = width;
    target.canvas.height = height;
  }
  destroy(target: { canvas: Canvas | null; context: unknown }) {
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

export interface PdfjsOptions {
  password?: string;
  /** Keeps each font's name and whether it is bold, italic, with serifs or monospaced. */
  fontFacts?: boolean;
}

/** The options for `getDocument`. PDF.js takes over `data`: hand it a copy to keep the bytes. */
export function pdfjsOptions(
  data: Uint8Array,
  options: PdfjsOptions = {},
): Record<string, unknown> {
  const base = `${self.location.origin}${PDFJS_ASSETS}`;
  return {
    data,
    ...(options.password === undefined ? {} : { password: options.password }),
    ...(options.fontFacts ? { fontExtraProperties: true } : {}),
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
  };
}

/** True when PDF.js stopped because the PDF needs a password, or a different one. */
export const needsPassword = (caught: unknown) =>
  (caught as { name?: string } | null)?.name === "PasswordException";

/** A page of PDF.js, as far as drawing it needs. */
interface DrawablePage {
  getViewport(options: { scale: number }): { width: number; height: number };
  render(options: Record<string, unknown>): { promise: Promise<unknown> };
}

/** Draws a page on white, filling a canvas made by the tool. `options` go to PDF.js's `render`. */
export async function drawPage(
  page: unknown,
  canvas: Canvas,
  options: Record<string, unknown> = {},
): Promise<void> {
  const drawn = page as DrawablePage;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) throw new Error("No canvas to draw on");
  const base = drawn.getViewport({ scale: 1 });
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  await drawn.render({
    canvas,
    canvasContext: context,
    viewport: drawn.getViewport({
      scale: Math.min(canvas.width / base.width, canvas.height / base.height),
    }),
    background: "#ffffff",
    ...options,
  }).promise;
}

/** What PDF.js found in a file: the text of each page, or that it needs a password. */
export type Reading = { locked: true } | { locked: false; texts: string[] };

/** The part of PDF.js that reading needs; the tool's worker hands in its `getDocument`. */
type GetDocument = (options: Record<string, unknown>) => {
  promise: Promise<{
    numPages: number;
    getPage(number: number): Promise<{
      getTextContent(): Promise<{ items: readonly object[] }>;
      cleanup(): unknown;
    }>;
  }>;
  destroy(): Promise<void>;
};

/** Every page's text, read with a password when one is given. */
export async function readTexts(
  getDocument: unknown,
  bytes: Uint8Array,
  password?: string,
): Promise<Reading> {
  // PDF.js may take over the buffer it is given: give it a copy.
  const task = (getDocument as GetDocument)(
    pdfjsOptions(bytes.slice(), password === undefined ? {} : { password }),
  );
  try {
    const document = await task.promise;
    const texts: string[] = [];
    for (let number = 1; number <= document.numPages; number++) {
      const page = await document.getPage(number);
      const { items } = await page.getTextContent();
      texts.push(items.map((item) => ("str" in item ? String(item.str) : "")).join(""));
      page.cleanup();
    }
    return { locked: false, texts };
  } catch (caught) {
    if (needsPassword(caught)) return { locked: true };
    throw caught;
  } finally {
    await task.destroy();
  }
}

/**
 * True when a copy opened, has as many pages as the original and reads the same on every one. A tool
 * gives a copy back only then.
 */
export function sameReading(original: Reading, copy: Reading): boolean {
  if (original.locked || copy.locked) return false;
  if (original.texts.length === 0 || copy.texts.length !== original.texts.length) return false;
  return copy.texts.every((text, index) => text === original.texts[index]);
}
