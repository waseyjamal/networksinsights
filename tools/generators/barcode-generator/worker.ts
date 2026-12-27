// fontkit's Indic shaper uses regenerator-runtime's generators: it must load first (ADR 0087).
import "regenerator-runtime/runtime.js";
import {
  flattenOutline,
  type GlyphCommand,
  outlineText,
  pathData,
  type ShapingFont,
  textWidth,
} from "@networksinsights/tool-sdk/glyph-outlines";
import { testPage } from "@networksinsights/tool-sdk/label-sheets";
import { ListFileError, openListFile } from "@networksinsights/tool-sdk/list-file";
import { FONT_FILES, type FontKey } from "@networksinsights/tool-sdk/pdf-fonts";
import {
  cutPieces,
  fontsForText,
  lookOf,
  type TextEnv,
  widthOf,
} from "@networksinsights/tool-sdk/pdf-marks";
import {
  breathe,
  createMeasuring,
  fontBytes,
  pagesToPdf,
  previewPage,
} from "@networksinsights/tool-sdk/print-worker";
import { defineWorker, ToolError } from "@networksinsights/tool-sdk/worker";
import fontkit from "@pdf-lib/fontkit";
import { Inflate, zipSync, zlibSync } from "fflate";
import {
  clip,
  degrees,
  drawText,
  endPath,
  LineCapStyle,
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFOperator,
  PDFOperatorNames,
  popGraphicsState,
  pushGraphicsState,
  rectangle,
  rgb,
} from "pdf-lib";
import {
  barsPath,
  CAPTION_SIZE,
  drawCode,
  encode,
  type Format,
  type Item,
  imageName,
  type Job,
  type JobResult,
  layOutLabels,
  MESSAGES,
  pixelModule,
  singleName,
  svgFile,
} from "./logic";
import { blankRaster, fillBoxes, fillOutlines, writePng } from "./raster";

// The Web Worker of "Barcode Generator" (ADR 0092). PNG and SVG files are written here byte by byte:
// the letters are outlines of Noto Sans, so a file looks the same on every device. Label sheets are
// PDF pages drawn with pdf-lib. Nothing leaves the device.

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

const newPdf = async () => {
  const pdf = await PDFDocument.create();
  pdf.registerFontkit(fontkit);
  return pdf;
};
const measuring = createMeasuring(newPdf);

const shaping = new Map<FontKey, ShapingFont>();

/** Opens the fonts some texts need, for outlines. */
async function shapeWith(texts: readonly string[]): Promise<TextEnv["measurer"]> {
  const keys = new Set(texts.flatMap((text) => fontsForText(text, "sans")));
  await Promise.all(
    [...keys].map(async (key) => {
      if (shaping.has(key)) return;
      const font = fontkit.create(await fontBytes(FONT_FILES[key])) as unknown as ShapingFont;
      shaping.set(key, font);
    }),
  );
  return {
    has: (code, key) => shaping.get(key)?.hasGlyphForCodePoint(code) ?? false,
    width: (text, key, size) => {
      const font = shaping.get(key);
      return font ? textWidth(font, text, size) : 0;
    },
  };
}

/** One barcode as a PNG or SVG file. */
function image(
  item: Item,
  job: Extract<Job, { kind: "images" }>,
  measurer: TextEnv["measurer"],
): Uint8Array<ArrayBuffer> {
  const result = encode(job.type, item.value);
  if (!result.ok) throw new ToolError(result.error);
  const png = job.format === "png";
  const module = png ? pixelModule(job.look.module, job.dpi).module : job.look.module;
  const drawing = drawCode(result.code, { ...job.look, module });
  const env = { measurer, tally: { missing: {} } };
  const caption = cutPieces(item.caption, lookOf("sans", CAPTION_SIZE, "000000"), env);
  const wide = widthOf(caption);
  const above = item.caption === "" ? 0 : CAPTION_SIZE * 1.6;
  const width = Math.max(drawing.width, wide === 0 ? 0 : wide + 2);
  const height = drawing.height + above;
  // The bars start on a whole pixel, or they would not all be equally wide.
  const pixel = 25.4 / job.dpi;
  const shift = Math.round((width - drawing.width) / 2 / pixel) * pixel;
  const bars = drawing.bars.map((bar) => ({ ...bar, x: bar.x + shift, y: bar.y + above }));

  const letters: GlyphCommand[] = [];
  let x = (width - wide) / 2;
  for (const piece of caption) {
    const font = shaping.get(piece.key);
    if (font) letters.push(...outlineText(font, piece.text, CAPTION_SIZE, x, CAPTION_SIZE * 1.15));
    x += piece.width;
  }
  const sans = shaping.get("sans");
  for (const text of sans ? drawing.texts : []) {
    if (!sans) break;
    const natural = textWidth(sans, text.text, text.size);
    const size = natural > text.room ? (text.size * text.room) / natural : text.size;
    const left = text.x + shift - textWidth(sans, text.text, size) / 2;
    letters.push(...outlineText(sans, text.text, size, left, text.y + above));
  }

  if (!png)
    return new TextEncoder().encode(
      svgFile(width, height, barsPath(bars), pathData(letters), item.caption || item.value),
    );
  const raster = blankRaster(Math.round(width / pixel), Math.round(height / pixel));
  fillBoxes(
    raster,
    bars.map((bar) => ({
      x: bar.x / pixel,
      y: bar.y / pixel,
      width: bar.width / pixel,
      height: bar.height / pixel,
    })),
  );
  fillOutlines(
    raster,
    flattenOutline(
      letters.map(({ command, args }) => ({ command, args: args.map((value) => value / pixel) })),
      1,
    ),
  );
  return writePng(raster, job.dpi, (data) => zlibSync(data, { level: 2 }));
}

defineWorker<Job, JobResult>(async (job, context) => {
  const { progress, signal } = context;
  if (job.kind === "open") {
    try {
      const bytes = new Uint8Array(await job.file.arrayBuffer());
      return { kind: "open", sheets: openListFile(job.file.name, bytes, Inflate, "other") };
    } catch (caught) {
      throw new ToolError(caught instanceof ListFileError ? caught.message : MESSAGES.damaged);
    }
  }

  if (job.kind === "images") {
    const { items, type } = job;
    const first = items[0];
    if (!first) throw new ToolError(MESSAGES.nothing);
    progress({ done: 0, total: items.length });
    const measurer = await shapeWith([
      ...(job.look.text ? ["0"] : []),
      ...items.map((item) => item.caption).filter((caption) => caption !== ""),
    ]);
    if (items.length === 1)
      return {
        kind: "images",
        bytes: image(first, job, measurer),
        name: singleName(type, first.value, job.format as Format),
      };
    const files: Record<string, Uint8Array> = {};
    for (const [index, item] of items.entries()) {
      if (index % 20 === 0) {
        progress({ done: index, total: items.length });
        await breathe();
        signal.throwIfAborted();
      }
      files[imageName(index, items.length, item.value, job.format)] = image(item, job, measurer);
    }
    // PNG files are packed already.
    const bytes = zipSync(files, { level: job.format === "png" ? 0 : 6 });
    return { kind: "images", bytes: bytes as Uint8Array<ArrayBuffer>, name: "barcodes.zip" };
  }

  if (job.kind === "test") {
    const measurer = await measuring(["sans"]);
    const page = testPage(job.sheet, job.nudge, { measurer, tally: { missing: {} } });
    const bytes = await pagesToPdf(PDF_TOOLS, newPdf, [page], "Label test page", context);
    return { kind: "test", bytes };
  }

  const { items, options } = job;
  const keys = new Set<FontKey>(
    items.flatMap((item) => fontsForText(item.caption, "sans")).concat("sans"),
  );
  const env = { measurer: await measuring(keys), tally: { missing: {} } };
  const { pages, labels, problems, narrowest } = layOutLabels(items, options, env);
  if (job.kind === "preview") {
    // Every label is checked, but only the first sheet is drawn.
    const picture = pages[0]
      ? await previewPage<Blob>(pages[0], 900, new Map(), (w, h) => new OffscreenCanvas(w, h))
      : null;
    return { kind: "preview", picture, problems, narrowest };
  }
  if (pages.length === 0) throw new ToolError(problems[0]?.error ?? MESSAGES.nothing);
  const bytes = await pagesToPdf(PDF_TOOLS, newPdf, pages, "Barcode labels", context);
  return { kind: "labels", bytes, sheets: pages.length, labels, problems, narrowest };
});
