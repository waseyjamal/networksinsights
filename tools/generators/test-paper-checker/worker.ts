// fontkit's Indic shaper uses regenerator-runtime's generators: it must load first (ADR 0087).
import "regenerator-runtime/runtime.js";
import { chartWorker, listFrom } from "@networksinsights/tool-sdk/chart-worker";
import { defineWorker } from "@networksinsights/tool-sdk/worker";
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
import {
  drawSheet,
  flatten,
  type Job,
  type JobResult,
  look,
  readSheet,
  resultsCsv,
  startLive,
  studentsFrom,
  toGray,
  workbookOf,
} from "./logic";

// The Web Worker of "Test Paper Checker" (ADR 0104): it reads answer sheets from the pictures of the
// camera, prints the sheets, and writes and opens Excel files. Nothing leaves the device.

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

/** What the camera has seen so far of the sheet in front of it. */
let live = startLive();

defineWorker<Job, JobResult>(async (input, context) => {
  switch (input.kind) {
    case "read": {
      const gray = toGray(input.image);
      const found = readSheet(gray);
      let ready = found?.reading ?? null;
      if (input.from === "camera") {
        const next = look(input.fresh ? startLive() : live, ready);
        live = next.live;
        ready = next.ready;
      }
      return {
        kind: "read",
        corners: found?.reading.corners ?? null,
        sheet: found && ready && { reading: ready, flat: flatten(gray, found.place) },
      };
    }
    case "print": {
      const { spec, paper, title, students } = input;
      const env = await charts.textEnv([title, ...students.map((student) => student.name)]);
      const pages = (students.length > 0 ? students : [null]).map((student) =>
        drawSheet(spec, paper, title, student, env),
      );
      return {
        kind: "print",
        bytes: await charts.pdf(pages, title.trim() || "Answer sheet", context),
      };
    }
    case "results": {
      if (input.as === "csv")
        return {
          kind: "results",
          bytes: strToU8(resultsCsv(input.test)) as Uint8Array<ArrayBuffer>,
        };
      const files = Object.fromEntries(
        Object.entries(workbookFiles(workbookOf(input.test))).map(([path, text]) => [
          path,
          strToU8(text),
        ]),
      );
      return { kind: "results", bytes: zipSync(files) as Uint8Array<ArrayBuffer> };
    }
    case "class":
      return { kind: "class", ...studentsFrom(input.rows, input.names, input.digits) };
    case "list":
      return { kind: "list", sheets: await listFrom(input.file, Inflate) };
  }
});
