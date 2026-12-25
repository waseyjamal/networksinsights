// What the workers of the tools that print share (ADR 0092): loading and embedding the fonts of
// pdf-fonts.ts, drawing pages of marks (pdf-marks.ts) into a PDF, and drawing one page as a picture
// for the preview, so the preview shows the marks that are printed. For worker.ts only. pdf-lib and
// fontkit are handed in by the tool's worker; this file imports nothing but their types.

import type * as PdfLib from "pdf-lib";
import { alignGlyphs, FONT_FILES, type FontKey, type Measurer, measurerFor } from "./pdf-fonts";
import type { PdfPage } from "./pdf-marks";
import { ToolError, type WorkerContext } from "./worker";

// Web APIs a worker has; the SDK compiles against plain ES, so they are described here.
declare const self: { location: { origin: string }; fonts?: { add(face: unknown): void } };
declare const fetch: (
  url: string,
) => Promise<{ ok: boolean; status: number; arrayBuffer(): Promise<ArrayBuffer> }>;
declare const FontFace: new (
  family: string,
  source: ArrayBufferView,
) => { load(): Promise<unknown> };
declare const Path2D: new (data: string) => object;
declare const setTimeout: (callback: () => void, ms: number) => unknown;

/** A canvas context, as far as this file draws with it. */
interface Context2d {
  fillStyle: unknown;
  strokeStyle: unknown;
  lineWidth: number;
  lineCap: string;
  font: string;
  save(): void;
  restore(): void;
  scale(x: number, y: number): void;
  translate(x: number, y: number): void;
  rotate(radians: number): void;
  transform(a: number, b: number, c: number, d: number, e: number, f: number): void;
  setLineDash(segments: number[]): void;
  fillRect(x: number, y: number, width: number, height: number): void;
  beginPath(): void;
  rect(x: number, y: number, width: number, height: number): void;
  moveTo(x: number, y: number): void;
  lineTo(x: number, y: number): void;
  clip(): void;
  fill(path: object): void;
  stroke(path?: object): void;
  fillText(text: string, x: number, y: number): void;
  drawImage(image: unknown, x: number, y: number, width: number, height: number): void;
}
interface Canvas<Picture> {
  getContext(kind: "2d"): Context2d | null;
  convertToBlob(options: { type: string }): Promise<Picture>;
}

export const NO_FONTS = "The fonts could not be loaded. Check the connection and try again.";

/** The parts of pdf-lib the painter uses, as the tool's worker imports them. */
export type PdfTools = Pick<
  typeof PdfLib,
  | "clip"
  | "degrees"
  | "drawText"
  | "endPath"
  | "LineCapStyle"
  | "PDFHexString"
  | "PDFName"
  | "PDFOperator"
  | "PDFOperatorNames"
  | "popGraphicsState"
  | "pushGraphicsState"
  | "rectangle"
  | "rgb"
>;

type PdfDocument = PdfLib.PDFDocument;
type PdfFont = PdfLib.PDFFont;
type PdfImage = PdfLib.PDFImage;

const loading = new Map<string, Promise<Uint8Array>>();

/** The bytes of a font this site serves, fetched once for the life of the worker. */
export function fontBytes(url: string): Promise<Uint8Array> {
  let bytes = loading.get(url);
  if (!bytes) {
    bytes = (async () => {
      try {
        const response = await fetch(`${self.location.origin}${url}`);
        if (!response.ok) throw new Error(String(response.status));
        return new Uint8Array(await response.arrayBuffer());
      } catch {
        loading.delete(url);
        throw new ToolError(NO_FONTS);
      }
    })();
    loading.set(url, bytes);
  }
  return bytes;
}

/** Embeds fonts in a PDF that has fontkit registered, padded first (`alignGlyphs`). */
export async function embedFonts(
  pdf: PdfDocument,
  keys: Iterable<FontKey>,
): Promise<Map<FontKey, PdfFont>> {
  const fonts = new Map<FontKey, PdfFont>();
  await Promise.all(
    [...new Set(keys)].map(async (key) => {
      const bytes = await fontBytes(FONT_FILES[key]);
      fonts.set(key, await pdf.embedFont(alignGlyphs(bytes), { subset: true }));
    }),
  );
  return fonts;
}

/**
 * Measures text for a preview without making a PDF each time: one PDF that is never saved keeps the
 * fonts, each embedded the first time it is needed.
 */
export function createMeasuring(create: () => Promise<PdfDocument>) {
  const fonts = new Map<FontKey, PdfFont>();
  let pdf: Promise<PdfDocument> | null = null;
  let measurer: Measurer = measurerFor(fonts);
  return async (keys: Iterable<FontKey>): Promise<Measurer> => {
    const missing = [...new Set(keys)].filter((key) => !fonts.has(key));
    if (missing.length > 0) {
      pdf ??= create();
      for (const [key, font] of await embedFonts(await pdf, missing)) fonts.set(key, font);
      measurer = measurerFor(fonts);
    }
    return measurer;
  };
}

const DASHES = { solid: null, dashed: [3, 2], dotted: [0.8, 1.6] } as const;
/** A font with no italic of its own is slanted by this many degrees. */
const SLANT = 12;

/**
 * Draws pages of marks into a PDF, each on a new page or, when one is given, over that page (ADR 0094).
 * Shaped words and colours are kept: pages repeat them.
 */
export function pdfPainter(
  lib: PdfTools,
  pdf: PdfDocument,
  fonts: ReadonlyMap<FontKey, PdfFont>,
): (
  laid: PdfPage,
  images: ReadonlyMap<string, PdfImage | null>,
  over?: PdfLib.PDFPage,
) => PdfLib.PDFPage {
  const { PDFHexString, PDFName, PDFOperator, PDFOperatorNames, degrees } = lib;
  const encoded = new Map<string, PdfLib.PDFHexString>();
  const colors = new Map<string, PdfLib.RGB>();
  const colorOf = (hex: string) => {
    let color = colors.get(hex);
    if (!color) {
      const value = Number.parseInt(hex, 16);
      color = lib.rgb(((value >> 16) & 255) / 255, ((value >> 8) & 255) / 255, (value & 255) / 255);
      colors.set(hex, color);
    }
    return color;
  };
  const encode = (key: FontKey, font: PdfFont, text: string) => {
    const id = `${key}:${text}`;
    let hex = encoded.get(id);
    if (!hex) {
      hex = font.encodeText(text) as PdfLib.PDFHexString;
      encoded.set(id, hex);
    }
    return hex;
  };
  /** Begins a marked span whose ActualText is the text in typed order, for copying and search. */
  const beginActualText = (page: PdfLib.PDFPage, text: string) => {
    // BDC takes an inline property dictionary (ISO 32000-1, 14.6.2); pdf-lib's operator type does
    // not list PDFDict, but writes it as `<< … >>` like any other operand.
    const operand = pdf.context.obj({ ActualText: PDFHexString.fromText(text) });
    page.pushOperators(
      PDFOperator.of(PDFOperatorNames.BeginMarkedContentSequence, [
        PDFName.of("Span"),
        operand as unknown as PdfLib.PDFName,
      ]),
    );
  };

  return (laid, images, over) => {
    const page = over ?? pdf.addPage([laid.width, laid.height]);
    const flip = (y: number) => laid.height - y;
    const fontNames = new Map<FontKey, PdfLib.PDFName>();
    for (const mark of laid.marks) {
      switch (mark.kind) {
        case "clip":
          page.pushOperators(
            lib.pushGraphicsState(),
            lib.rectangle(mark.x, flip(mark.y + mark.height), mark.width, mark.height),
            lib.clip(),
            lib.endPath(),
          );
          break;
        case "unclip":
          page.pushOperators(lib.popGraphicsState());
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
        case "path": {
          const { stroke, fill, scale } = mark;
          page.drawSvgPath(mark.d, {
            x: mark.x,
            y: flip(mark.y),
            scale,
            ...(fill ? { color: colorOf(fill) } : {}),
            ...(stroke
              ? {
                  borderColor: colorOf(stroke.color),
                  // The outline is scaled with its width, so the width is divided first.
                  borderWidth: stroke.width / scale,
                  ...(stroke.round ? { borderLineCap: lib.LineCapStyle.Round } : {}),
                  ...(stroke.dash
                    ? { borderDashArray: stroke.dash.map((part) => part / scale) }
                    : {}),
                }
              : {}),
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
          if (mark.actualText) beginActualText(page, mark.actualText);
          if (image) page.drawImage(image, box);
          else page.drawRectangle({ ...box, color: colorOf("E5E5E5") });
          if (mark.actualText)
            page.pushOperators(PDFOperator.of(PDFOperatorNames.EndMarkedContent));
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
            ...lib.drawText(encode(key, font, mark.text), {
              x: mark.x,
              y: flip(mark.y),
              size: mark.size,
              font: name,
              color: colorOf(mark.color),
              rotate: degrees(mark.angle),
              xSkew: degrees(0),
              // The slant is the text matrix's c term.
              ySkew: degrees(mark.skew ? SLANT : 0),
            }),
          );
          if (mark.actualText)
            page.pushOperators(PDFOperator.of(PDFOperatorNames.EndMarkedContent));
          break;
        }
      }
    }
    return page;
  };
}

const registered = new Map<FontKey, Promise<unknown>>();
const familyOf = (key: FontKey) => `NI ${key}`;

/** Makes the fonts of some marks usable on this worker's canvases. */
async function registerFonts(keys: Iterable<FontKey>): Promise<void> {
  await Promise.all(
    [...new Set(keys)].map((key) => {
      let ready = registered.get(key);
      if (!ready) {
        ready = fontBytes(FONT_FILES[key]).then(async (bytes) => {
          const face = new FontFace(familyOf(key), bytes);
          await face.load();
          self.fonts?.add(face);
        });
        ready.catch(() => registered.delete(key));
        registered.set(key, ready);
      }
      return ready;
    }),
  );
}

/** Draws a page of marks on a canvas whose units are the points of the page. */
function paintCanvas(
  context: Context2d,
  laid: PdfPage,
  images: ReadonlyMap<string, unknown>,
): void {
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, laid.width, laid.height);
  for (const mark of laid.marks) {
    switch (mark.kind) {
      case "clip":
        context.save();
        context.beginPath();
        context.rect(mark.x, mark.y, mark.width, mark.height);
        context.clip();
        break;
      case "unclip":
        context.restore();
        break;
      case "rect":
        context.fillStyle = `#${mark.color}`;
        context.fillRect(mark.x, mark.y, mark.width, mark.height);
        break;
      case "line":
        context.strokeStyle = `#${mark.color}`;
        context.lineWidth = mark.width;
        context.lineCap = "butt";
        context.setLineDash([...(DASHES[mark.dash] ?? [])]);
        context.beginPath();
        context.moveTo(mark.x1, mark.y1);
        context.lineTo(mark.x2, mark.y2);
        context.stroke();
        break;
      case "path": {
        const path = new Path2D(mark.d);
        context.save();
        context.translate(mark.x, mark.y);
        context.scale(mark.scale, mark.scale);
        if (mark.fill) {
          context.fillStyle = `#${mark.fill}`;
          context.fill(path);
        }
        if (mark.stroke) {
          context.strokeStyle = `#${mark.stroke.color}`;
          context.lineWidth = mark.stroke.width / mark.scale;
          context.lineCap = mark.stroke.round ? "round" : "butt";
          context.setLineDash((mark.stroke.dash ?? []).map((part) => part / mark.scale));
          context.stroke(path);
        }
        context.restore();
        break;
      }
      case "image": {
        const image = images.get(mark.path);
        if (image) context.drawImage(image, mark.x, mark.y, mark.width, mark.height);
        else {
          context.fillStyle = "#e5e5e5";
          context.fillRect(mark.x, mark.y, mark.width, mark.height);
        }
        break;
      }
      case "text":
        context.save();
        context.translate(mark.x, mark.y);
        context.rotate((-mark.angle * Math.PI) / 180);
        if (mark.skew) context.transform(1, 0, -Math.tan((SLANT * Math.PI) / 180), 1, 0, 0);
        context.fillStyle = `#${mark.color}`;
        context.font = `${mark.size}px "${familyOf(mark.font)}"`;
        context.fillText(mark.text, 0, 0);
        context.restore();
        break;
    }
  }
}

/** The fonts the texts of some pages are set in. */
export const fontsOf = (pages: readonly PdfPage[]): Set<FontKey> =>
  new Set(
    pages.flatMap((page) =>
      page.marks.flatMap((mark) => (mark.kind === "text" ? [mark.font] : [])),
    ),
  );

/**
 * A page of marks as a PNG `pixels` wide, or null in a browser that cannot draw in a worker. The tool
 * hands in how to make a canvas, so its own types stay the browser's.
 */
export async function previewPage<Picture>(
  laid: PdfPage,
  pixels: number,
  images: ReadonlyMap<string, unknown>,
  canvasOf: (width: number, height: number) => Canvas<Picture>,
): Promise<Picture | null> {
  const scale = pixels / laid.width;
  try {
    const canvas = canvasOf(Math.round(pixels), Math.round(laid.height * scale));
    const context = canvas.getContext("2d");
    if (!context) return null;
    await registerFonts(fontsOf([laid]));
    context.scale(scale, scale);
    paintCanvas(context, laid, images);
    return await canvas.convertToBlob({ type: "image/png" });
  } catch (caught) {
    if (caught instanceof ToolError) throw caught;
    return null;
  }
}

/** Lets a worker hear a cancel between two pieces of work. */
export const breathe = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

/** Pages of marks as a finished PDF, with the fonts they use; hears a cancel every few pages. */
export async function pagesToPdf(
  lib: PdfTools,
  create: () => Promise<PdfDocument>,
  pages: readonly PdfPage[],
  title: string,
  { progress, signal }: Pick<WorkerContext, "progress" | "signal">,
  embedImages?: (pdf: PdfDocument) => Promise<ReadonlyMap<string, PdfImage | null>>,
): Promise<Uint8Array<ArrayBuffer>> {
  const pdf = await create();
  pdf.setTitle(title);
  const paint = pdfPainter(lib, pdf, await embedFonts(pdf, fontsOf(pages)));
  const images = (await embedImages?.(pdf)) ?? new Map<string, PdfImage | null>();
  for (const [index, page] of pages.entries()) {
    progress({ done: index, total: pages.length });
    if (index % 5 === 0) await breathe();
    signal.throwIfAborted();
    paint(page, images);
  }
  return (await pdf.save()) as Uint8Array<ArrayBuffer>;
}
