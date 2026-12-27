// fontkit's Indic shaper uses regenerator-runtime's generators: it must load first (ADR 0087).
import "regenerator-runtime/runtime.js";
import { fitToPaper } from "@networksinsights/tool-sdk/chart";
import { chartWorker, listFrom } from "@networksinsights/tool-sdk/chart-worker";
import { defineWorker } from "@networksinsights/tool-sdk/worker";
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
import { drawChart, type Job, type JobResult } from "./logic";

// The Web Worker of "Org Chart Maker" (ADR 0096): it opens the list and draws the chart, as a picture
// or as a PDF, from the same marks. Nothing leaves the device.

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

defineWorker<Job, JobResult>(async (input, context) => {
  if (input.kind === "open") return { kind: "open", sheets: await listFrom(input.file, Inflate) };
  const { chart } = input;
  const env = await charts.textEnv([
    chart.heading,
    ...chart.people.flatMap(({ name, title, group }) => [name, title, group]),
  ]);
  const { page, boxes, smallest } = drawChart(chart, env);
  switch (input.kind) {
    case "preview":
      return {
        kind: "preview",
        picture: await charts.preview(page),
        width: page.width,
        height: page.height,
        smallest,
        boxes,
        missing: env.tally.missing,
      };
    case "png":
      return { kind: "png", picture: await charts.picture(page) };
    case "pdf": {
      const sheet = fitToPaper(page, chart.paper, chart.turn).page;
      const title = chart.heading.trim() || "Organization chart";
      return { kind: "pdf", bytes: await charts.pdf([sheet], title, context) };
    }
  }
});
