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
import { drawPuzzle, type Job, type JobResult, make, NO_WORDS } from "./logic";

// The Web Worker of "Word Search and Crossword Maker" (ADR 0101): it makes the puzzle and draws it and
// its answers as a picture or a PDF, from the same marks. Nothing leaves the device.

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

defineWorker<Job, JobResult>(async ({ kind, puzzle, answers }, context) => {
  const made = make(puzzle);
  const words = made.kind === "search" ? made.search.placed.length : made.crossword.slots.length;
  if (made.entries.length < 2 || words === 0) throw new ToolError(NO_WORDS);
  // The squares hold capitals, which may need another font than the list.
  const env = await charts.textEnv([puzzle.heading, puzzle.text, puzzle.text.toUpperCase()]);
  const { page, smallest } = drawPuzzle(puzzle, made, answers, env);
  switch (kind) {
    case "preview":
      return {
        kind,
        picture: await charts.preview(page),
        width: page.width,
        height: page.height,
        smallest,
        words,
        notes: made.notes,
        missing: env.tally.missing,
      };
    case "png":
      return { kind, picture: await charts.picture(page) };
    case "pdf": {
      const sheets = [false, true].map(
        (solved) =>
          fitToPaper(drawPuzzle(puzzle, made, solved, env).page, puzzle.paper, puzzle.turn).page,
      );
      const usual = puzzle.kind === "search" ? "Word search" : "Crossword";
      return { kind, bytes: await charts.pdf(sheets, puzzle.heading.trim() || usual, context) };
    }
  }
});
