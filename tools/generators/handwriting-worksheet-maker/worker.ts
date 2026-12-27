// fontkit's Indic shaper uses regenerator-runtime's generators: it must load first (ADR 0087).
import "regenerator-runtime/runtime.js";
import type { ShapingFont } from "@networksinsights/tool-sdk/glyph-outlines";
import { fontsForText } from "@networksinsights/tool-sdk/pdf-marks";
import {
  createMeasuring,
  fontBytes,
  NO_FONTS,
  pagesToPdf,
  previewPage,
} from "@networksinsights/tool-sdk/print-worker";
import { defineWorker, ToolError } from "@networksinsights/tool-sdk/worker";
import fontkit from "@pdf-lib/fontkit";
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
  type Hand,
  type Hands,
  handsFor,
  type Job,
  type JobResult,
  LIMITS,
  layOutSheet,
  MESSAGES,
  type Settings,
} from "./logic";

// The Web Worker of "Handwriting Worksheet Maker" (ADR 0092): it opens the fonts for the letters this
// sheet needs and no others, finds their pen lines once, and draws the pages, for the screen and for
// the PDF from the same marks. Nothing leaves the device.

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

/** Fonts to learn from: their lines are even, and Playwrite follows the way India teaches writing. */
const FONTS = {
  print: "/vendor/expo-google-fonts-andika/0.4.1/Andika_400Regular.ttf",
  joined: "/vendor/expo-google-fonts-playwrite-in/0.4.1/PlaywriteIN_100Thin.ttf",
  hindi: "/vendor/expo-google-fonts-noto-sans-devanagari/0.4.2/NotoSansDevanagari_100Thin.ttf",
} as const;

const newPdf = async () => {
  const pdf = await PDFDocument.create();
  pdf.registerFontkit(fontkit);
  return pdf;
};
const measuring = createMeasuring(newPdf);

const opened = new Map<keyof typeof FONTS, Hand>();

async function open(id: keyof typeof FONTS): Promise<Hand> {
  let hand = opened.get(id);
  if (!hand) {
    const bytes = await fontBytes(FONTS[id]);
    let font: ShapingFont;
    try {
      font = fontkit.create(bytes) as unknown as ShapingFont;
    } catch {
      throw new ToolError(NO_FONTS);
    }
    hand = { font, hindi: id === "hindi", found: new Map() };
    opened.set(id, hand);
  }
  return hand;
}

async function lay(settings: Settings) {
  const needs = handsFor(settings.text);
  const [latin, hindi] = await Promise.all([
    needs.latin ? open(settings.hand) : null,
    needs.hindi ? open("hindi") : null,
  ]);
  const hands: Hands = { latin, hindi };
  const measurer = await measuring([
    ...(settings.title.trim() ? fontsForText(settings.title, "sans-bold", true) : []),
    ...(settings.nameLine ? (["sans"] as const) : []),
  ]);
  return layOutSheet(settings, hands, measurer);
}

defineWorker<Job, JobResult>(async (input, context) => {
  const { pages, needed, problems } = await lay(input.settings);
  context.signal.throwIfAborted();
  if (input.kind === "preview") {
    const page = pages[Math.min(input.page, pages.length - 1)];
    const picture = page
      ? await previewPage<Blob>(page, 1000, new Map(), (w, h) => new OffscreenCanvas(w, h))
      : null;
    return { kind: "preview", picture, pages: pages.length, needed, problems };
  }
  if (pages.length === 0) throw new ToolError(problems[0]?.error ?? MESSAGES.nothing);
  if (needed > LIMITS.maxPages) throw new ToolError(MESSAGES.failed);
  const title = input.settings.title.trim() || "Handwriting worksheet";
  const bytes = await pagesToPdf(PDF_TOOLS, newPdf, pages, title, context);
  return { kind: "make", bytes, pages: pages.length };
});
