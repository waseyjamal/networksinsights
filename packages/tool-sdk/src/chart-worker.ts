// What the workers of the tools that draw a chart share (ADR 0096): the fonts a chart needs, its
// picture and its PDF, all from the same marks. For worker.ts only; pdf-lib and fontkit are handed in
// by the tool's worker, as in print-worker.ts.

import { ListFileError, openListFile } from "./list-file";
import type { ListSheet } from "./lists";
import type { FontKey } from "./pdf-fonts";
import { fontsForText, type PdfPage, type TextEnv } from "./pdf-marks";
import { createMeasuring, type PdfTools, pagesToPdf, previewPage } from "./print-worker";
import { ToolError, type WorkerContext } from "./worker";

type Create = Parameters<typeof createMeasuring>[0];
type EmbedImages = Parameters<typeof pagesToPdf>[5];

export const NO_PICTURE = "This browser cannot make a picture of the chart. Save it as a PDF.";
export const NO_LIST = "This file could not be read. Try another one.";

/** A picture no browser refuses: Safari on an iPhone stops at 16.7 million pixels. */
const MOST_PIXELS = 16_000_000;
const MOST_SIDE = 8192;

/** How wide the picture of a page is, in pixels: `sharpness` for each point, or what is allowed. */
export function pictureWidth(page: Pick<PdfPage, "width" | "height">, sharpness: number): number {
  const scale = Math.min(
    sharpness,
    MOST_SIDE / Math.max(page.width, page.height),
    Math.sqrt(MOST_PIXELS / (page.width * page.height)),
  );
  return Math.max(1, Math.floor(page.width * scale));
}

/** The canvas a worker makes, as previewPage asks for it. */
type CanvasOf<Picture> = Parameters<typeof previewPage<Picture>>[3];

export function chartWorker<Picture>(lib: PdfTools, create: Create, canvasOf: CanvasOf<Picture>) {
  const measuring = createMeasuring(create);
  const draw = (page: PdfPage, sharpness: number, images: ReadonlyMap<string, unknown>) =>
    previewPage<Picture>(page, pictureWidth(page, sharpness), images, canvasOf);
  return {
    /** Measures text in Noto Sans, plain and bold, with the fonts for what is in the texts. */
    async textEnv(texts: Iterable<string>): Promise<TextEnv> {
      const keys = new Set<FontKey>(["sans", "sans-bold"]);
      for (const text of texts) {
        for (const key of fontsForText(text, "sans")) keys.add(key);
        for (const key of fontsForText(text, "sans-bold", true)) keys.add(key);
      }
      return { measurer: await measuring(keys), tally: { missing: {} } };
    },
    /** The picture for the page, or null when this browser cannot draw in a worker. */
    preview: (page: PdfPage, images: ReadonlyMap<string, unknown> = new Map()) =>
      draw(page, 2, images),
    /** The picture to save. */
    async picture(page: PdfPage, images: ReadonlyMap<string, unknown> = new Map()) {
      const picture = await draw(page, 3, images);
      if (picture === null) throw new ToolError(NO_PICTURE);
      return picture;
    },
    pdf: (
      pages: readonly PdfPage[],
      title: string,
      context: Pick<WorkerContext, "progress" | "signal">,
      images?: EmbedImages,
    ) => pagesToPdf(lib, create, pages, title, context, images),
  };
}

/** The sheets of a list file; a problem of the file is one the visitor can read. */
export async function listFrom(
  file: { name: string; arrayBuffer(): Promise<ArrayBuffer> },
  inflate: Parameters<typeof openListFile>[2],
): Promise<ListSheet[]> {
  try {
    return openListFile(file.name, new Uint8Array(await file.arrayBuffer()), inflate, "other");
  } catch (caught) {
    throw new ToolError(caught instanceof ListFileError ? caught.message : NO_LIST);
  }
}
