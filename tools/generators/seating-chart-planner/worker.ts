// fontkit's Indic shaper uses regenerator-runtime's generators: it must load first (ADR 0087).
import "regenerator-runtime/runtime.js";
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
import { allPages, drawRoom, fillSeats, type Job, type JobResult } from "./logic";

// The Web Worker of "Seating Chart Planner" (ADR 0096): it opens the guest list, seats everyone, and
// draws the room and the lists. Nothing leaves the device.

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
  if (input.kind === "fill") {
    const filled = fillSeats(plan, input.seed);
    return { kind: "fill", plan: filled.plan, left: filled.left.map((guest) => guest.id) };
  }
  const env = await charts.textEnv([
    plan.heading,
    plan.front,
    ...plan.tables.map((table) => table.name),
    ...plan.guests.flatMap((guest) => [guest.name, guest.note]),
  ]);
  switch (input.kind) {
    case "preview": {
      const { page, smallest, left, top } = drawRoom(plan, env);
      return {
        kind: "preview",
        picture: await charts.preview(page),
        width: page.width,
        height: page.height,
        smallest,
        left,
        top,
        missing: env.tally.missing,
      };
    }
    case "png":
      return { kind: "png", picture: await charts.picture(drawRoom(plan, env).page) };
    case "pdf": {
      const pages = allPages(plan, env);
      const title = plan.heading.trim() || "Seating plan";
      return { kind: "pdf", bytes: await charts.pdf(pages, title, context), pages: pages.length };
    }
  }
});
