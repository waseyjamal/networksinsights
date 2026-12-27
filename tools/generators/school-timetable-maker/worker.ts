// fontkit's Indic shaper uses regenerator-runtime's generators: it must load first (ADR 0087).
import "regenerator-runtime/runtime.js";
import { fitToPaper, smallestText } from "@networksinsights/tool-sdk/chart";
import { chartWorker } from "@networksinsights/tool-sdk/chart-worker";
import { defineWorker, ToolError } from "@networksinsights/tool-sdk/worker";
import { workbookFiles } from "@networksinsights/tool-sdk/xlsx-write";
import fontkit from "@pdf-lib/fontkit";
import { strToU8, zipSync } from "fflate";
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
  drawTimetable,
  type Job,
  type JobResult,
  NOTHING,
  schoolDays,
  timetableSheets,
} from "./logic";

// The Web Worker of "School Timetable Maker" (ADR 0096): it draws timetables as a picture or as the
// pages of a PDF, from the same marks, and writes the workbook. Nothing leaves the device.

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
  const { table } = input;
  if (schoolDays(table).length === 0 || table.periods.length === 0) throw new ToolError(NOTHING);
  if (input.kind === "xlsx") {
    const files = Object.fromEntries(
      Object.entries(workbookFiles(timetableSheets(table))).map(([path, text]) => [
        path,
        strToU8(text),
      ]),
    );
    return { kind: "xlsx", bytes: zipSync(files) as Uint8Array<ArrayBuffer> };
  }
  const env = await charts.textEnv([
    table.school,
    table.term,
    ...table.periods.map((period) => period.name),
    ...table.classes.map((one) => one.name),
    ...table.lessons.flatMap((lesson) => [lesson.subject, lesson.teacher, lesson.room]),
  ]);
  switch (input.kind) {
    case "preview": {
      const page = drawTimetable(table, input.view, env);
      return {
        kind: "preview",
        picture: await charts.preview(page),
        width: page.width,
        height: page.height,
        smallest: smallestText(page),
        missing: env.tally.missing,
      };
    }
    case "png":
      return { kind: "png", picture: await charts.picture(drawTimetable(table, input.view, env)) };
    case "pdf": {
      const pages = input.views.map(
        (view) => fitToPaper(drawTimetable(table, view, env), table.paper, table.turn).page,
      );
      const title = [table.school.trim(), "Timetable"].filter((part) => part !== "").join(" - ");
      return { kind: "pdf", bytes: await charts.pdf(pages, title, context) };
    }
  }
});
