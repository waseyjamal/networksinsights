import type { FontInfo } from "@networksinsights/tool-sdk/pdf-lines";
import { drawPage, needsPassword, pdfjsOptions } from "@networksinsights/tool-sdk/pdfjs-worker";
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
  colorOfPiece,
  dropDoubles,
  type Found,
  type Job,
  type JobResult,
  type Matrix,
  MESSAGES,
  type Piece,
  type Pixels,
  pictureBehind,
  pictureSize,
  pieceOf,
  plainColor,
  settle,
  type TextBox,
  textBoxes,
} from "./logic";
import { buildPptx, type Picture, type Slide } from "./pptx";

// The Web Worker of "PDF to PowerPoint" (ADR 0094). PDF.js draws each page twice, with its text and
// without, and reads its text; logic.ts makes the boxes and the picture behind them, and fflate zips the
// file. A PDF's own scripts never run.

(globalThis as { pdfjsWorker?: unknown }).pdfjsWorker = pdfjsWorker;

async function open(
  file: Blob,
): Promise<{ task: PDFDocumentLoadingTask; document: PDFDocumentProxy }> {
  const task = getDocument(
    pdfjsOptions(new Uint8Array(await file.arrayBuffer()), {
      fontFacts: true,
    }) as Parameters<typeof getDocument>[0],
  );
  try {
    return { task, document: await task.promise };
  } catch (caught) {
    await task.destroy();
    throw new ToolError(needsPassword(caught) ? MESSAGES.encrypted : MESSAGES.unreadable);
  }
}

const TEXT_OPS: ReadonlySet<number> = new Set([
  OPS.showText,
  OPS.showSpacedText,
  OPS.nextLineShowText,
  OPS.nextLineSetSpacingShowText,
]);

/** The page's pixels, with its text or without. */
async function draw(
  page: PDFPageProxy,
  canvas: OffscreenCanvas,
  withText: boolean,
): Promise<Pixels> {
  const target = canvas as unknown as Parameters<typeof drawPage>[1];
  if (withText) await drawPage(page, target);
  else {
    // PDF.js joins some operations before it draws, so an operation's number means something only in the
    // list of this very drawing, which the drawing's own task holds.
    let numbers: readonly number[] | undefined;
    const render = page.render.bind(page);
    const watched = {
      getViewport: page.getViewport.bind(page),
      render(options: Parameters<typeof render>[0]) {
        const task = render(options);
        numbers = (
          task as unknown as { _internalRenderTask?: { operatorList?: { fnArray?: number[] } } }
        )._internalRenderTask?.operatorList?.fnArray;
        return task;
      },
    };
    await drawPage(watched, target, {
      operationsFilter: (index: number) => {
        if (!numbers) throw new Error("PDF.js keeps its list of operations elsewhere");
        return !TEXT_OPS.has(numbers[index] ?? -1);
      },
    });
  }
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) throw new ToolError(MESSAGES.noCanvas);
  return context.getImageData(0, 0, canvas.width, canvas.height);
}

/** A small PNG, or a JPEG when that is far smaller, as for photographs. */
async function encode(canvas: OffscreenCanvas): Promise<Picture> {
  const png = await canvas.convertToBlob({ type: "image/png" });
  let best = png;
  if (png.size > 300_000) {
    const jpeg = await canvas.convertToBlob({ type: "image/jpeg", quality: 0.9 });
    if (jpeg.size < png.size * 0.6) best = jpeg;
  }
  return {
    type: best === png ? "png" : "jpeg",
    bytes: new Uint8Array(await best.arrayBuffer()),
  };
}

const NO_FONT: FontInfo = { name: "", bold: false, italic: false, serif: false, mono: false };

function fontOf(page: PDFPageProxy, id: string): FontInfo {
  try {
    const font = page.commonObjs.get(id) as {
      name?: string;
      bold?: boolean;
      italic?: boolean;
      isSerifFont?: boolean;
      isMonospace?: boolean;
    } | null;
    if (!font) return NO_FONT;
    return {
      name: font.name ?? "",
      bold: font.bold === true,
      italic: font.italic === true,
      serif: font.isSerifFont === true,
      mono: font.isMonospace === true,
    };
  } catch {
    // Not loaded: the text gets a plain font.
    return NO_FONT;
  }
}

/** What the page says and where. */
async function readText(page: PDFPageProxy): Promise<Found[]> {
  const { items, styles } = await page.getTextContent();
  const transform = page.getViewport({ scale: 1 }).transform as Matrix;
  const found: Found[] = [];
  for (const item of items) {
    if (!("str" in item) || item.str === "") continue;
    const matrix = Util.transform(transform, item.transform) as Matrix;
    const piece = pieceOf(
      {
        text: item.str,
        width: item.width,
        matrix,
        rtl: item.dir === "rtl",
        vertical: styles[item.fontName]?.vertical === true,
      },
      fontOf(page, item.fontName),
    );
    const [a, b, c, d, x, y] = matrix;
    const angle = piece?.angle ?? ((Math.atan2(b, a) * 180) / Math.PI + 360) % 360;
    found.push({ text: item.str, x, y, width: item.width, size: Math.hypot(c, d), angle, piece });
  }
  return found;
}

async function slideOf(
  page: PDFPageProxy,
  editable: boolean,
): Promise<Slide & { unsure: boolean }> {
  const { width, height } = page.getViewport({ scale: 1 });
  const size = pictureSize(width, height);
  const canvas = new OffscreenCanvas(size.width, size.height);
  const scale = size.width / width;
  try {
    // The drawing also loads the fonts the text needs.
    let picture = await draw(page, canvas, true);
    let boxes: TextBox[] = [];
    const { pieces, kept, unsure } = settle(editable ? await readText(page) : []);
    if (pieces.some((piece) => piece.text.trim() !== "")) {
      const second = new OffscreenCanvas(size.width, size.height);
      const bare = await draw(page, second, false);
      const seen: Piece[] = [];
      for (const piece of pieces) {
        if (piece.text.trim() === "") {
          seen.push(piece);
          continue;
        }
        const color = colorOfPiece(piece, picture, bare, scale);
        // Text that cannot be seen, such as the hidden layer of a scan, makes no box.
        if (color !== null) seen.push({ ...piece, color });
      }
      const boxed = seen.filter((piece) => piece.text.trim() !== "");
      boxes = textBoxes(dropDoubles(seen));
      if (boxed.length > 0) {
        picture = pictureBehind(picture, bare, boxed, kept, scale);
        canvas.getContext("2d")?.putImageData(picture as ImageData, 0, 0);
      }
      second.width = 0;
      second.height = 0;
    }
    const color = plainColor(picture);
    return {
      width,
      height,
      behind: color === null ? { picture: await encode(canvas) } : { color },
      boxes,
      unsure,
    };
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}

defineWorker<Job, JobResult>(async (job, { progress, signal }) => {
  if (typeof OffscreenCanvas === "undefined") throw new ToolError(MESSAGES.noCanvas);
  const { task, document } = await open(job.file);
  try {
    if (document.numPages === 0) throw new ToolError(MESSAGES.noPages);
    if (job.kind === "count") return { kind: "count", pages: document.numPages };
    const total = job.pages.length + 1;
    const slides: Awaited<ReturnType<typeof slideOf>>[] = [];
    for (const [index, number] of job.pages.entries()) {
      signal.throwIfAborted();
      progress({ done: index, total, stage: `Page ${number}` });
      const page = await document.getPage(number);
      try {
        slides.push(await slideOf(page, job.mode === "editable"));
      } catch (caught) {
        if (caught instanceof ToolError) throw caught;
        throw new ToolError(caught instanceof RangeError ? MESSAGES.tooBig : MESSAGES.failed);
      } finally {
        page.cleanup();
      }
    }
    signal.throwIfAborted();
    progress({ done: job.pages.length, total, stage: "Writing the slides" });
    const { files, media } = buildPptx(slides, job.title);
    const zip: Zippable = {};
    for (const [path, text] of Object.entries(files)) zip[path] = strToU8(text);
    // Pictures are already compressed: stored as they are.
    for (const { path, bytes } of media) zip[path] = [bytes, { level: 0 }];
    let bytes: Uint8Array<ArrayBuffer>;
    try {
      // fflate always makes a new, plain ArrayBuffer.
      bytes = zipSync(zip, { level: 6 }) as Uint8Array<ArrayBuffer>;
    } catch {
      throw new ToolError(MESSAGES.tooBig);
    }
    progress({ done: total, total });
    return {
      kind: "convert",
      bytes,
      stats: {
        slides: slides.length,
        boxes: slides.reduce((sum, slide) => sum + slide.boxes.length, 0),
        pictureOnly: slides.filter((slide) => slide.boxes.length === 0 && "picture" in slide.behind)
          .length,
        unsure: slides.filter((slide) => slide.unsure).length,
      },
    };
  } finally {
    await task.destroy();
  }
});
