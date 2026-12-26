// fontkit's Indic shaper uses regenerator-runtime's generators: it must load first (ADR 0087).
import "regenerator-runtime/runtime.js";
import { chartWorker, listFrom } from "@networksinsights/tool-sdk/chart-worker";
import { outlineText, type ShapingFont } from "@networksinsights/tool-sdk/glyph-outlines";
import { FONT_FILES } from "@networksinsights/tool-sdk/pdf-fonts";
import { fontBytes } from "@networksinsights/tool-sdk/print-worker";
import { defineWorker, ToolError } from "@networksinsights/tool-sdk/worker";
import fontkit from "@pdf-lib/fontkit";
import { Inflate } from "fflate";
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
import { chartPages, type Ink, labelOf } from "./chart";
import type { Job, JobResult } from "./jobs";
import { MESSAGES, makePattern } from "./logic";

// The Web Worker of "Photo to Cross-Stitch Pattern" (ADR 0099): it reads the visitor's list of
// threads, finds the colour of every stitch, and prints the chart. Nothing leaves the device.

const charts = chartWorker<Blob>(
  {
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
  },
  async () => {
    const pdf = await PDFDocument.create();
    pdf.registerFontkit(fontkit);
    return pdf;
  },
  (width, height) => new OffscreenCanvas(width, height),
);

let measuring: Promise<(symbol: string) => Ink> | undefined;
/** The box around the ink of each symbol, so that it sits in the middle of its square. */
function symbolInk(): Promise<(symbol: string) => Ink> {
  measuring ??= fontBytes(FONT_FILES["mono-bold"])
    .then((bytes) => {
      const font = fontkit.create(bytes) as unknown as ShapingFont;
      const known = new Map<string, Ink>();
      return (symbol: string) => {
        let ink = known.get(symbol);
        if (!ink) {
          const points = outlineText(font, symbol, 1, 0, 0).flatMap(({ args }) => args);
          const [xs, ys] = [0, 1].map((from) => points.filter((_, at) => at % 2 === from));
          ink = {
            left: Math.min(...(xs ?? [])),
            right: Math.max(...(xs ?? [])),
            // Outlines go down the page; the box is given with y going up.
            bottom: -Math.max(...(ys ?? [])),
            top: -Math.min(...(ys ?? [])),
          };
          known.set(symbol, ink);
        }
        return ink;
      };
    })
    .catch((caught) => {
      measuring = undefined;
      throw caught;
    });
  return measuring;
}

defineWorker<Job, JobResult>(async (job, context) => {
  if (job.kind === "open") return { kind: "open", sheets: await listFrom(job.file, Inflate) };
  if (job.kind === "pattern") {
    const pattern = makePattern(job.photo, job.settings, job.threads);
    if (!pattern) throw new ToolError(MESSAGES.empty);
    return { kind: "pattern", pattern };
  }
  const { pattern, options } = job;
  const labels = pattern.colors.map((color, index) => labelOf(color, options.labels[index]));
  const [env, ink] = await Promise.all([charts.textEnv(labels), symbolInk()]);
  context.signal.throwIfAborted();
  const pages = chartPages(pattern, options, env, ink);
  const bytes = await charts.pdf(pages, "Cross-stitch pattern", context);
  return { kind: "pdf", bytes, pages: pages.length, missing: env.tally.missing };
});
