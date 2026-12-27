// fontkit's Indic shaper uses regenerator-runtime's generators: it must load first (ADR 0087).
import "regenerator-runtime/runtime.js";
import { fitToPaper } from "@networksinsights/tool-sdk/chart";
import { chartWorker } from "@networksinsights/tool-sdk/chart-worker";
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
import { drawTournament, type Job, type JobResult, teamProblem } from "./logic";

// The Web Worker of "Tournament Bracket Maker" (ADR 0096): it draws the bracket or the league as a
// picture or a PDF, from the same marks. Nothing leaves the device.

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

defineWorker<Job, JobResult>(async ({ kind, tournament }, context) => {
  const problem = teamProblem(tournament);
  if (problem) throw new ToolError(problem);
  const env = await charts.textEnv([
    tournament.heading,
    ...tournament.teams.map((team) => team.name),
  ]);
  const { page, matches, smallest } = drawTournament(tournament, env);
  switch (kind) {
    case "preview":
      return {
        kind,
        picture: await charts.preview(page),
        width: page.width,
        height: page.height,
        smallest,
        matches,
        missing: env.tally.missing,
      };
    case "png":
      return { kind, picture: await charts.picture(page) };
    case "pdf": {
      const sheet = fitToPaper(page, tournament.paper, tournament.turn).page;
      const title = tournament.heading.trim() || "Tournament";
      return { kind, bytes: await charts.pdf([sheet], title, context) };
    }
  }
});
