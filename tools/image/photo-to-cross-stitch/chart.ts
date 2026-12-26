// The printed chart of "Photo to Cross-Stitch Pattern" (ADR 0099) as pages of marks: a first page with
// the pattern and its facts, the list of colours with their symbols, then the pattern itself over as
// many sheets as it takes, with a heavy line every ten stitches. Pure; worker.ts makes the PDF.

import {
  cutPieces,
  drawPieces,
  lookOf,
  type Mark,
  type PdfPage,
  type TextEnv,
  widthOf,
} from "@networksinsights/tool-sdk/pdf-marks";
import { finishedSize, hexOf, type Pattern, type PatternColor, type Rgb } from "./logic";

/** One for each colour, the ones easiest to tell apart first. Noto Sans Mono Bold has them all. */
export const SYMBOLS = [..."●■▲◆▼○□△◇▽✶+×=#%&?@◐◧◢◎▣⊕⊗ABCEFHKLMNPRSTUVWXYZ23456789↑→↔∞√♯"] as const;

/** The box around a symbol's ink, in parts of the letter size, with y going up. */
export interface Ink {
  left: number;
  bottom: number;
  right: number;
  top: number;
}

export const PAPERS = {
  a4: { label: "A4", width: 595.28, height: 841.89 },
  letter: { label: "US Letter", width: 612, height: 792 },
} as const;
export type PaperId = keyof typeof PAPERS;

export const LOOKS = {
  both: "Colours and symbols",
  symbols: "Symbols only, in black",
  colors: "Colours only",
} as const;
export type LookId = keyof typeof LOOKS;

/** The side of one square, in points. */
export const SQUARES = {
  small: { label: "Small, 2.3 mm", side: 6.5 },
  normal: { label: "Normal, 3 mm", side: 8.5 },
  large: { label: "Large, 4 mm", side: 11.34 },
} as const;
export type SquareId = keyof typeof SQUARES;

export interface ChartOptions {
  paper: PaperId;
  look: LookId;
  square: SquareId;
  /** Stitches to the inch. */
  fabric: number;
  /** What the visitor wrote beside each colour, such as a thread's number. */
  labels: readonly string[];
}

const MARGIN = 30;
const HEAD = 24;
const RULER = { left: 20, top: 12 };
const FOOT = 14;
const DARK = "111827";
const GREY = "9CA3AF";
const SOFT = "4B5563";

const plain = (rgb: Rgb) => hexOf(rgb).slice(1);
const tidy = (value: number) => Math.round(value * 100) / 100;

/** Black or white, whichever is easier to read on a colour. */
export function inkOn([red, green, blue]: Rgb): string {
  const channel = (value: number) => {
    const part = value / 255;
    return part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4;
  };
  const light = 0.2126 * channel(red) + 0.7152 * channel(green) + 0.0722 * channel(blue);
  return (light + 0.05) / 0.05 > 1.05 / (light + 0.05) ? "000000" : "FFFFFF";
}

/** How the pattern is cut into sheets; both counts are whole tens, so the heavy lines meet. */
export function sheetsFor(
  pattern: Pick<Pattern, "width" | "height">,
  options: Pick<ChartOptions, "paper" | "square">,
) {
  const { width, height } = PAPERS[options.paper];
  const { side } = SQUARES[options.square];
  const across = Math.floor((width - 2 * MARGIN - RULER.left) / side / 10) * 10;
  const down = Math.floor((height - 2 * MARGIN - HEAD - RULER.top - FOOT) / side / 10) * 10;
  return {
    across,
    down,
    columns: Math.ceil(pattern.width / across),
    rows: Math.ceil(pattern.height / down),
  };
}

/** The squares of one colour in part of the pattern, runs side by side joined, as one outline. */
function squaresOf(
  pattern: Pattern,
  color: number,
  part: { x: number; y: number; width: number; height: number },
  side: number,
): string {
  let d = "";
  for (let row = 0; row < part.height; row++) {
    let from = -1;
    for (let column = 0; column <= part.width; column++) {
      const same =
        column < part.width &&
        pattern.cells[(part.y + row) * pattern.width + part.x + column] === color;
      if (same && from < 0) from = column;
      if (same || from < 0) continue;
      const [x, y, wide] = [tidy(from * side), tidy(row * side), tidy((column - from) * side)];
      d += `M${x} ${y}h${wide}v${tidy(side)}h${-wide}z`;
      from = -1;
    }
  }
  return d;
}

function drawSymbol(
  marks: Mark[],
  index: number,
  ink: (symbol: string) => Ink,
  box: { x: number; y: number; side: number },
  color: string,
) {
  const symbol = SYMBOLS[index];
  if (!symbol) return;
  const { left, bottom, right, top } = ink(symbol);
  const size = Math.min(box.side, (0.68 * box.side) / Math.max(right - left, top - bottom));
  marks.push({
    kind: "text",
    x: box.x + box.side / 2 - ((left + right) / 2) * size,
    y: box.y + box.side / 2 + ((bottom + top) / 2) * size,
    text: symbol,
    font: "mono-bold",
    size,
    color,
    skew: false,
    actualText: false,
    angle: 0,
  });
}

/** What stands beside a colour in the list: the visitor's words, or its thread, or nothing. */
export function labelOf(color: PatternColor, typed: string | undefined): string {
  const words = typed?.trim();
  if (words) return words;
  if (!color.thread) return "";
  return [color.thread.number, color.thread.name].filter((part) => part !== "").join("  ");
}

export function chartPages(
  pattern: Pattern,
  options: ChartOptions,
  env: TextEnv,
  ink: (symbol: string) => Ink,
): PdfPage[] {
  const { width, height } = PAPERS[options.paper];
  const pages: PdfPage[] = [];
  const write = (
    marks: Mark[],
    text: string,
    x: number,
    y: number,
    look: { size: number; bold?: boolean; color?: string; end?: boolean; most?: number },
  ) => {
    const { size, bold = false, color = DARK, end = false, most } = look;
    const cut = (letters: string) =>
      cutPieces(letters, lookOf(bold ? "sans-bold" : "sans", size, color, bold), env);
    let pieces = cut(text);
    if (most !== undefined && widthOf(pieces) > most) {
      const letters = [...text];
      while (letters.length > 0 && widthOf(pieces) > most) {
        letters.pop();
        pieces = cut(`${letters.join("").trimEnd()}…`);
      }
    }
    drawPieces(pieces, end ? x - widthOf(pieces) : x, y, 1, 0, marks);
  };

  // The first page.
  const sheets = sheetsFor(pattern, options);
  const total = sheets.columns * sheets.rows;
  const first: Mark[] = [];
  const size = finishedSize(pattern.width, pattern.height, options.fabric);
  write(first, "Cross-stitch pattern", MARGIN, MARGIN + 18, { size: 20, bold: true });
  const facts = [
    `${pattern.width} × ${pattern.height} stitches, ${pattern.stitches.toLocaleString("en")} of them sewn, in ${pattern.colors.length} colours`,
    `Finished size ${size.cm} (${size.inches}) on fabric with ${options.fabric} stitches to the inch`,
    `${total} ${total === 1 ? "sheet" : "sheets"} of the pattern, after the list of colours`,
  ];
  facts.forEach((fact, index) => {
    write(first, fact, MARGIN, MARGIN + 40 + index * 15, { size: 10.5, color: SOFT });
  });
  const room = { width: width - 2 * MARGIN, height: height - 2 * MARGIN - 90 };
  const small = Math.min(room.width / pattern.width, room.height / pattern.height);
  const left = (width - small * pattern.width) / 2;
  const whole = { x: 0, y: 0, width: pattern.width, height: pattern.height };
  pattern.colors.forEach(({ rgb }, index) => {
    const d = squaresOf(pattern, index, whole, small);
    if (d) first.push({ kind: "path", d, x: left, y: MARGIN + 90, scale: 1, fill: plain(rgb) });
  });
  pages.push({ width, height, marks: first });

  // The colours.
  const row = 19;
  const lines = Math.floor((height - 2 * MARGIN - 50) / row);
  for (let from = 0; from < pattern.colors.length; from += lines) {
    const marks: Mark[] = [];
    write(marks, "Colours", MARGIN, MARGIN + 14, { size: 15, bold: true });
    const top = MARGIN + 34;
    const right = width - MARGIN;
    write(marks, "Symbol", MARGIN, top, { size: 8.5, color: SOFT });
    write(marks, "Colour", MARGIN + 45, top, { size: 8.5, color: SOFT });
    write(marks, "Thread", MARGIN + 100, top, { size: 8.5, color: SOFT });
    write(marks, "Screen colour", right - 80, top, { size: 8.5, color: SOFT, end: true });
    write(marks, "Stitches", right, top, { size: 8.5, color: SOFT, end: true });
    pattern.colors.slice(from, from + lines).forEach((color, at) => {
      const index = from + at;
      const y = top + 8 + at * row;
      const box = { x: MARGIN + 6, y: y + 1, side: 15 };
      drawSymbol(marks, index, ink, box, DARK);
      marks.push({
        kind: "path",
        d: "M0 0h30v14h-30z",
        x: MARGIN + 45,
        y: y + 1.5,
        scale: 1,
        fill: plain(color.rgb),
        stroke: { color: GREY, width: 0.5 },
      });
      const [begin, end] = [MARGIN + 100, right - 160];
      const label = labelOf(color, options.labels[index]);
      if (label) write(marks, label, begin, y + 12, { size: 10, most: end - begin });
      // A line to write the number on by hand.
      else
        marks.push({
          kind: "line",
          x1: begin,
          y1: y + 14,
          x2: end,
          y2: y + 14,
          width: 0.5,
          color: GREY,
          dash: "solid",
        });
      write(marks, hexOf(color.rgb), right - 80, y + 12, { size: 9, color: SOFT, end: true });
      write(marks, color.count.toLocaleString("en"), right, y + 12, { size: 10, end: true });
    });
    pages.push({ width, height, marks });
  }

  // The pattern, sheet by sheet.
  const { side } = SQUARES[options.square];
  for (let down = 0; down < sheets.rows; down++)
    for (let over = 0; over < sheets.columns; over++) {
      const part = {
        x: over * sheets.across,
        y: down * sheets.down,
        width: Math.min(sheets.across, pattern.width - over * sheets.across),
        height: Math.min(sheets.down, pattern.height - down * sheets.down),
      };
      const marks: Mark[] = [];
      const x0 = MARGIN + RULER.left;
      const y0 = MARGIN + HEAD + RULER.top;
      write(marks, `Sheet ${down * sheets.columns + over + 1} of ${total}`, MARGIN, MARGIN + 11, {
        size: 11,
        bold: true,
      });
      write(
        marks,
        `Stitches ${part.x + 1} to ${part.x + part.width} across, ${part.y + 1} to ${part.y + part.height} down`,
        width - MARGIN,
        MARGIN + 11,
        { size: 9, color: SOFT, end: true },
      );
      pattern.colors.forEach(({ rgb }, index) => {
        if (options.look === "symbols") return;
        const d = squaresOf(pattern, index, part, side);
        if (d) marks.push({ kind: "path", d, x: x0, y: y0, scale: 1, fill: plain(rgb) });
      });
      if (options.look !== "colors")
        for (let y = 0; y < part.height; y++)
          for (let x = 0; x < part.width; x++) {
            const cell = pattern.cells[(part.y + y) * pattern.width + part.x + x] ?? -1;
            const color = pattern.colors[cell];
            if (!color) continue;
            const box = { x: x0 + x * side, y: y0 + y * side, side };
            const shade = options.look === "symbols" ? "000000" : inkOn(color.rgb);
            drawSymbol(marks, cell, ink, box, shade);
          }
      const [wide, high] = [part.width * side, part.height * side];
      const rule = (x1: number, y1: number, x2: number, y2: number, heavy: boolean) =>
        marks.push({
          kind: "line",
          x1,
          y1,
          x2,
          y2,
          width: heavy ? 0.9 : 0.25,
          color: heavy ? DARK : GREY,
          dash: "solid",
        });
      // The light lines first, so that no heavy one is crossed out by them.
      for (const heavy of [false, true]) {
        for (let x = 0; x <= part.width; x++)
          if ((x % 10 === 0 || x === part.width) === heavy)
            rule(x0 + x * side, y0, x0 + x * side, y0 + high, heavy);
        for (let y = 0; y <= part.height; y++)
          if ((y % 10 === 0 || y === part.height) === heavy)
            rule(x0, y0 + y * side, x0 + wide, y0 + y * side, heavy);
      }
      for (let x = 10; x <= part.width; x += 10)
        write(marks, String(part.x + x), x0 + x * side, y0 - 3.5, {
          size: 7,
          color: SOFT,
          end: true,
        });
      for (let y = 10; y <= part.height; y += 10)
        write(marks, String(part.y + y), x0 - 3.5, y0 + y * side - 1, {
          size: 7,
          color: SOFT,
          end: true,
        });
      // Small arrows at the middle of the whole pattern, beyond the numbers.
      const middle = { x: pattern.width / 2 - part.x, y: pattern.height / 2 - part.y };
      if (middle.x >= 0 && middle.x < part.width)
        marks.push({
          kind: "path",
          d: "M-4 -7h8l-4 6z",
          x: x0 + middle.x * side,
          y: y0 - 10,
          scale: 1,
          fill: "B91C1C",
        });
      if (middle.y >= 0 && middle.y < part.height)
        marks.push({
          kind: "path",
          d: "M-7 -4v8l6 -4z",
          x: x0 - 18,
          y: y0 + middle.y * side,
          scale: 1,
          fill: "B91C1C",
        });
      write(marks, "The red arrows point at the middle of the pattern.", MARGIN, height - MARGIN, {
        size: 7.5,
        color: SOFT,
      });
      pages.push({ width, height, marks });
    }
  return pages;
}
