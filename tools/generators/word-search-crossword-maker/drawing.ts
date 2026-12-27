// Draws a puzzle, or its answers, as a page of marks (ADR 0096): the grid, then the words to find or
// the clues. The PDF, the PNG and the picture on the page all come from these marks. Pure.

import {
  chartColor,
  chartLook,
  drawInside,
  drawLines,
  framed,
  INK,
  LINE,
  leadingOf,
  MUTED,
  roundBox,
  rule,
  smallestText,
  textLines,
} from "@networksinsights/tool-sdk/chart";
import {
  cutPieces,
  drawPieces,
  type Mark,
  type PdfPage,
  type TextEnv,
  widthOf,
} from "@networksinsights/tool-sdk/pdf-marks";
import type { Crossword, Slot } from "./crossword";
import type { Made, Puzzle } from "./puzzle";
import type { Entry } from "./words";
import type { Search } from "./wordsearch";

/** The width of a page's drawing, in points: an A4 sheet with its edges, at life size. */
const WIDTH = 506;
const GAP = 18;
const TEXT = 11;
const BLANK = "_".repeat(24);

function drawSearch(
  search: Search,
  entries: readonly Entry[],
  answers: boolean,
  env: TextEnv,
  marks: Mark[],
  top: number,
): number {
  const side = Math.min(34, WIDTH / search.size);
  const left = (WIDTH - side * search.size) / 2;
  const own = new Set<number>();
  search.placed.forEach((found, index) => {
    for (let step = 0; step < found.length; step += 1)
      own.add(found.x + found.dx * step + (found.y + found.dy * step) * search.size);
    if (!answers) return;
    const reach = (found.length - 1) * side;
    marks.push({
      kind: "path",
      d: `M0 0L${found.dx * reach} ${found.dy * reach}`,
      x: left + (found.x + 0.5) * side,
      y: top + (found.y + 0.5) * side,
      scale: 1,
      stroke: { color: chartColor(index).fill, width: side * 0.78, round: true },
    });
  });
  if (entries.length > 0 && search.cells.every((cell) => cell !== null))
    marks.push(
      roundBox(
        { x: left, y: top, width: side * search.size, height: side * search.size },
        4,
        null,
        { color: LINE, width: 1 },
      ),
    );
  search.cells.forEach((cell, at) => {
    if (cell === null) return;
    const box = {
      x: left + (at % search.size) * side,
      y: top + Math.floor(at / search.size) * side,
      width: side,
      height: side,
    };
    const faint = answers && !own.has(at);
    drawInside(
      cell,
      chartLook(side * 0.6, faint ? "9CA3AF" : INK, !faint),
      box,
      "center",
      env,
      marks,
    );
  });
  return side * search.size;
}

/** Short texts in as many columns as they leave room for, read down each column. */
function drawColumns(
  texts: readonly string[],
  most: number,
  env: TextEnv,
  marks: Mark[],
  top: number,
): number {
  const look = chartLook(TEXT);
  const widest = texts.reduce(
    (wide, text) => Math.max(wide, widthOf(cutPieces(text, look, env))),
    0,
  );
  const columns = Math.min(most, texts.length, Math.max(1, Math.floor(WIDTH / (widest + GAP))));
  const width = (WIDTH - GAP * (columns - 1)) / columns;
  const rows = Math.ceil(texts.length / columns);
  let tallest = 0;
  for (let column = 0; column < columns; column += 1) {
    let height = 0;
    for (const text of texts.slice(column * rows, (column + 1) * rows)) {
      const lines = textLines(text, look, width, 4, env);
      height +=
        drawLines(lines, { x: column * (width + GAP), y: top + height, width }, "left", marks) + 3;
    }
    tallest = Math.max(tallest, height);
  }
  return tallest;
}

function drawGrid(
  crossword: Crossword,
  answers: boolean,
  env: TextEnv,
  marks: Mark[],
  top: number,
): number {
  const { width, height, cells, slots } = crossword;
  const side = Math.min(30, WIDTH / width, 440 / height);
  const left = (WIDTH - side * width) / 2;
  cells.forEach((cell, at) => {
    if (cell === null) return;
    const box = {
      x: left + (at % width) * side,
      y: top + Math.floor(at / width) * side,
      width: side,
      height: side,
    };
    marks.push(roundBox(box, 0, "FFFFFF", { color: INK, width: 0.8 }));
    if (answers)
      drawInside(
        cell,
        chartLook(side * 0.55, INK, true),
        { ...box, y: box.y + side * 0.1, height: side * 0.9 },
        "center",
        env,
        marks,
      );
  });
  const size = side * 0.27;
  const numbered = new Map(slots.map((slot) => [slot.x + slot.y * width, slot]));
  for (const slot of numbered.values())
    drawPieces(
      cutPieces(String(slot.number), chartLook(size), env),
      left + slot.x * side + side * 0.07,
      top + slot.y * side + size,
      1,
      0,
      marks,
    );
  return side * height;
}

/** The clues of one way, under their heading, with the numbers in a column of their own. */
function drawClues(
  title: string,
  slots: readonly Slot[],
  entries: readonly Entry[],
  x: number,
  env: TextEnv,
  marks: Mark[],
  top: number,
): number {
  const width = (WIDTH - GAP) / 2;
  const indent = 24;
  let height =
    drawLines(
      textLines(title, chartLook(13, INK, true), width, 1, env),
      { x, y: top, width },
      "left",
      marks,
    ) + 4;
  for (const slot of slots) {
    const entry = entries.find((one) => one.id === slot.id);
    if (!entry) continue;
    const text = `${entry.clue || BLANK} (${entry.parts.join(",")})`;
    const number = textLines(String(slot.number), chartLook(TEXT, INK, true), indent, 1, env);
    drawLines(number, { x, y: top + height, width: indent }, "left", marks);
    const lines = textLines(text, chartLook(TEXT), width - indent, 6, env);
    height +=
      drawLines(lines, { x: x + indent, y: top + height, width: width - indent }, "left", marks) +
      3;
  }
  return height;
}

function drawNameLine(env: TextEnv, marks: Mark[]): number {
  const look = chartLook(TEXT, MUTED);
  const height = leadingOf(TEXT) + 6;
  const field = (word: string, x: number, width: number) => {
    const pieces = cutPieces(word, look, env);
    drawPieces(pieces, x, TEXT, 1, 0, marks);
    marks.push(rule(x + widthOf(pieces) + 4, TEXT + 2, x + width, TEXT + 2, LINE, 0.8));
  };
  field("Name", 0, 330);
  field("Date", 350, WIDTH - 350);
  return height + 6;
}

export interface Drawn {
  page: PdfPage;
  smallest: number | null;
}

export function drawPuzzle(puzzle: Puzzle, made: Made, answers: boolean, env: TextEnv): Drawn {
  const marks: Mark[] = [];
  let height = puzzle.named && !answers ? drawNameLine(env, marks) : 0;
  if (made.kind === "search") {
    const { search, entries } = made;
    height += drawSearch(search, entries, answers, env, marks, height) + GAP;
    const placed = entries.filter((entry) => !search.left.includes(entry.id));
    if (puzzle.list === "words" || (answers && puzzle.list !== "clues"))
      height += drawColumns(
        placed.map((entry) => entry.word),
        5,
        env,
        marks,
        height,
      );
    else if (puzzle.list === "clues")
      height += drawColumns(
        placed.map((entry) =>
          answers && entry.clue ? `${entry.word}: ${entry.clue}` : entry.clue || entry.word,
        ),
        2,
        env,
        marks,
        height,
      );
  } else {
    const { crossword, entries } = made;
    height += drawGrid(crossword, answers, env, marks, height) + GAP;
    const across = crossword.slots.filter((slot) => !slot.down);
    const down = crossword.slots.filter((slot) => slot.down);
    height += Math.max(
      across.length > 0 ? drawClues("Across", across, entries, 0, env, marks, height) : 0,
      down.length > 0 ? drawClues("Down", down, entries, (WIDTH + GAP) / 2, env, marks, height) : 0,
    );
  }
  const { page } = framed(
    { width: WIDTH, height, marks },
    puzzle.heading,
    env,
    answers ? "Answers" : "",
  );
  return { page, smallest: smallestText(page) };
}
