// fontkit's Indic shaper uses regenerator-runtime's generators: it must load first (ADR 0087).
import "regenerator-runtime/runtime.js";
import { testPage } from "@networksinsights/tool-sdk/label-sheets";
import { ListFileError, openListFile } from "@networksinsights/tool-sdk/list-file";
import type { FontKey } from "@networksinsights/tool-sdk/pdf-fonts";
import { fontsForText } from "@networksinsights/tool-sdk/pdf-marks";
import { createMeasuring, pagesToPdf, previewPage } from "@networksinsights/tool-sdk/print-worker";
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
import { type Job, type JobResult, type LabelJob, layOutLabels, MESSAGES } from "./logic";

// The Web Worker of "Address Label Maker" (ADR 0092): it opens the list, lays the addresses out with
// the Noto fonts this site serves, and writes the PDF. The preview is drawn from the same marks.
// Nothing leaves the device.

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

/** The fonts the addresses may need: the chosen one, its bold, and those for other scripts. */
function fontsFor({ template, rows, style }: LabelJob): Set<FontKey> {
  const bold: FontKey = `${style.font}-bold`;
  const keys = new Set<FontKey>([style.font, ...(style.bold ? [bold] : [])]);
  for (const text of [template, ...rows.flat()]) {
    for (const key of fontsForText(text, style.font)) keys.add(key);
    if (style.bold) for (const key of fontsForText(text, bold, true)) keys.add(key);
  }
  return keys;
}

defineWorker<Job, JobResult>(async (input, context) => {
  if (input.kind === "open") {
    try {
      const bytes = new Uint8Array(await input.file.arrayBuffer());
      return { kind: "open", sheets: openListFile(input.file.name, bytes, Inflate, "other") };
    } catch (caught) {
      throw new ToolError(caught instanceof ListFileError ? caught.message : MESSAGES.damaged);
    }
  }
  if (input.kind === "test") {
    const measurer = await measuring(["sans"]);
    const page = testPage(input.sheet, input.nudge, { measurer, tally: { missing: {} } });
    const bytes = await pagesToPdf(PDF_TOOLS, newPdf, [page], "Label test page", context);
    return { kind: "test", bytes };
  }
  const { job } = input;
  const measurer = await measuring(fontsFor(job));
  context.signal.throwIfAborted();
  const { pages, labels, smaller, problems } = layOutLabels(job, measurer);
  const facts = { labels, sheets: pages.length, smaller, problems };
  if (input.kind === "preview") {
    // Every address is checked, but only the first sheet is drawn.
    const picture = pages[0]
      ? await previewPage<Blob>(pages[0], 900, new Map(), (w, h) => new OffscreenCanvas(w, h))
      : null;
    return { kind: "preview", picture, ...facts };
  }
  if (pages.length === 0) throw new ToolError(problems[0]?.error ?? MESSAGES.nothing);
  const bytes = await pagesToPdf(PDF_TOOLS, newPdf, pages, "Address labels", context);
  return { kind: "labels", bytes, ...facts };
});
