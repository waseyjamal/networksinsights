// fontkit's Indic shaper uses regenerator-runtime's generators: it must load first (ADR 0087).
import "regenerator-runtime/runtime.js";
import { fitToPaper } from "@networksinsights/tool-sdk/chart";
import { chartWorker, listFrom } from "@networksinsights/tool-sdk/chart-worker";
import { defineWorker, ToolError } from "@networksinsights/tool-sdk/worker";
import { workbookFiles } from "@networksinsights/tool-sdk/xlsx-write";
import fontkit from "@pdf-lib/fontkit";
import { Inflate, strToU8, zipSync } from "fflate";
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
import { drawPlan, type Job, type JobResult, planSheets, schedule, toDay } from "./logic";

// The Web Worker of "Gantt Chart Maker" (ADR 0096): it opens the list, draws the plan as a picture or
// a PDF from the same marks, and writes the workbook. Nothing leaves the device.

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
  const { plan } = input;
  const made = schedule(plan);
  if ("error" in made) throw new ToolError(made.error);
  if (input.kind === "xlsx") {
    const files = Object.fromEntries(
      Object.entries(workbookFiles(planSheets(plan, made))).map(([path, text]) => [
        path,
        strToU8(text),
      ]),
    );
    return { kind: "xlsx", bytes: zipSync(files) as Uint8Array<ArrayBuffer> };
  }
  const env = await charts.textEnv([
    plan.heading,
    ...plan.tasks.flatMap((task) => [task.name, task.owner]),
  ]);
  const { page, rows, smallest } = drawPlan(plan, made, toDay(input.today) ?? 0, env);
  switch (input.kind) {
    case "preview":
      return {
        kind: "preview",
        picture: await charts.preview(page),
        width: page.width,
        height: page.height,
        smallest,
        rows,
        missing: env.tally.missing,
      };
    case "png":
      return { kind: "png", picture: await charts.picture(page) };
    case "pdf": {
      const sheet = fitToPaper(page, plan.paper, plan.turn).page;
      const title = plan.heading.trim() || "Project plan";
      return { kind: "pdf", bytes: await charts.pdf([sheet], title, context) };
    }
  }
});
