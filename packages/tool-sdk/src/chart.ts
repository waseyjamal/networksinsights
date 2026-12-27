// What the tools that draw a chart share (ADR 0096): the papers, a drawing of any size fitted on one
// sheet, boxes with round corners, text cut to the room it has, and the colours. A chart is a page of
// marks (pdf-marks.ts) as large as it needs to be; print-worker.ts draws it. Pure.

import {
  clusters,
  cutPieces,
  drawPieces,
  type Look,
  lookOf,
  type Mark,
  type PdfPage,
  type Piece,
  type TextEnv,
  widthOf,
  wrapPieces,
} from "./pdf-marks";

/** The papers a chart can be printed on, in millimetres, upright. */
export const CHART_PAPERS = {
  a4: { name: "A4", width: 210, height: 297 },
  a3: { name: "A3", width: 297, height: 420 },
  a2: { name: "A2", width: 420, height: 594 },
  a1: { name: "A1", width: 594, height: 841 },
  a0: { name: "A0", width: 841, height: 1189 },
  letter: { name: "US Letter", width: 215.9, height: 279.4 },
  legal: { name: "US Legal", width: 215.9, height: 355.6 },
  tabloid: { name: "US Tabloid (11 × 17 in)", width: 279.4, height: 431.8 },
} as const;
export type ChartPaper = keyof typeof CHART_PAPERS;
export const CHART_TURNS = ["auto", "landscape", "portrait"] as const;
export type ChartTurn = (typeof CHART_TURNS)[number];

const POINTS = 72 / 25.4;
/** The edge most printers cannot print on, with a little more, in millimetres. */
const MARGIN = 10;
/** A small chart grows to fill the sheet, but no more than this. */
const MOST_GROWTH = 2;
/** Letters under this many points are hard to read on paper. */
export const SMALLEST_READABLE = 5;

export const INK = "111827";
export const MUTED = "4B5563";
export const LINE = "6B7280";
export const PALE = "E5E7EB";

/** Colours for groups: a pale one to write on and a strong one of the same hue for lines. */
export const CHART_COLORS = [
  { fill: "DBEAFE", edge: "2563EB" },
  { fill: "DCFCE7", edge: "15803D" },
  { fill: "FEF3C7", edge: "B45309" },
  { fill: "FCE7F3", edge: "BE185D" },
  { fill: "EDE9FE", edge: "6D28D9" },
  { fill: "CFFAFE", edge: "0E7490" },
  { fill: "FFEDD5", edge: "C2410C" },
  { fill: "ECFCCB", edge: "4D7C0F" },
  { fill: "FEE2E2", edge: "B91C1C" },
  { fill: "E2E8F0", edge: "475569" },
] as const;
export const chartColor = (index: number) =>
  CHART_COLORS[((index % CHART_COLORS.length) + CHART_COLORS.length) % CHART_COLORS.length] ??
  CHART_COLORS[0];

function moveMark(mark: Mark, scale: number, dx: number, dy: number): Mark {
  switch (mark.kind) {
    case "unclip":
      return mark;
    case "rect":
    case "clip":
    case "image":
      return {
        ...mark,
        x: mark.x * scale + dx,
        y: mark.y * scale + dy,
        width: mark.width * scale,
        height: mark.height * scale,
      };
    case "line":
      return {
        ...mark,
        x1: mark.x1 * scale + dx,
        y1: mark.y1 * scale + dy,
        x2: mark.x2 * scale + dx,
        y2: mark.y2 * scale + dy,
        width: mark.width * scale,
      };
    case "text":
      return { ...mark, x: mark.x * scale + dx, y: mark.y * scale + dy, size: mark.size * scale };
    case "path": {
      const moved = {
        ...mark,
        x: mark.x * scale + dx,
        y: mark.y * scale + dy,
        scale: mark.scale * scale,
      };
      const { stroke } = mark;
      if (!stroke) return moved;
      const wide = { ...stroke, width: stroke.width * scale };
      if (!stroke.dash) return { ...moved, stroke: wide };
      const [on, off] = stroke.dash;
      return { ...moved, stroke: { ...wide, dash: [on * scale, off * scale] } };
    }
  }
}

/** The same marks somewhere else, larger or smaller. */
export const moveMarks = (marks: readonly Mark[], scale: number, dx: number, dy: number): Mark[] =>
  marks.map((mark) => moveMark(mark, scale, dx, dy));

/** A drawing in the middle of one sheet, as large as fits. "auto" turns the sheet the better way. */
export function fitToPaper(
  drawing: PdfPage,
  paper: ChartPaper,
  turn: ChartTurn,
): { page: PdfPage; scale: number } {
  const sheet = CHART_PAPERS[paper];
  const upright = { width: sheet.width * POINTS, height: sheet.height * POINTS };
  const flat = { width: upright.height, height: upright.width };
  const margin = MARGIN * POINTS;
  const scaleOn = (size: { width: number; height: number }) =>
    Math.min(
      MOST_GROWTH,
      (size.width - 2 * margin) / drawing.width,
      (size.height - 2 * margin) / drawing.height,
    );
  const size =
    turn === "portrait"
      ? upright
      : turn === "landscape"
        ? flat
        : scaleOn(flat) > scaleOn(upright) ||
            (scaleOn(flat) === scaleOn(upright) && drawing.width > drawing.height)
          ? flat
          : upright;
  const scale = scaleOn(size);
  return {
    page: {
      ...size,
      marks: moveMarks(
        drawing.marks,
        scale,
        (size.width - drawing.width * scale) / 2,
        (size.height - drawing.height * scale) / 2,
      ),
    },
    scale,
  };
}

/** The smallest letters of a page, in points; null when it has none. */
export function smallestText(page: PdfPage): number | null {
  const sizes = page.marks.flatMap((mark) => (mark.kind === "text" ? [mark.size] : []));
  return sizes.length === 0 ? null : sizes.reduce((least, size) => Math.min(least, size));
}

const round = (value: number) => Math.round(value * 100) / 100;

/** A box with round corners. */
export function roundBox(
  box: { x: number; y: number; width: number; height: number },
  radius: number,
  fill: string | null,
  stroke?: { color: string; width: number; dash?: readonly [number, number] },
): Mark {
  const { width: w, height: h } = box;
  const r = Math.min(radius, w / 2, h / 2);
  // A quarter of a circle as a curve: 0.5523 of the radius to each handle.
  const k = r * 0.4477;
  const n = (...values: number[]) => values.map(round).join(" ");
  const d = `M${n(r, 0)}L${n(w - r, 0)}C${n(w - k, 0, w, k, w, r)}L${n(w, h - r)}C${n(w, h - k, w - k, h, w - r, h)}L${n(r, h)}C${n(k, h, 0, h - k, 0, h - r)}L${n(0, r)}C${n(0, k, k, 0, r, 0)}Z`;
  return {
    kind: "path",
    d,
    x: box.x,
    y: box.y,
    scale: 1,
    ...(fill ? { fill } : {}),
    ...(stroke ? { stroke } : {}),
  };
}

/** A straight line. */
export const rule = (
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  color: string = LINE,
  width = 1,
  dash: "solid" | "dashed" | "dotted" = "solid",
): Mark => ({ kind: "line", x1, y1, x2, y2, width, color, dash });

/**
 * The lines of a tree (tree-layout.ts), each stretch drawn once: children share the start of their
 * lines, and the same line drawn twice looks thicker than the rest.
 */
export function treeLines(
  links: readonly { points: readonly (readonly [number, number])[] }[],
  color: string = LINE,
  width = 1.2,
): Mark[] {
  const flat = new Map<number, [number, number][]>();
  const upright = new Map<number, [number, number][]>();
  for (const { points } of links)
    for (const [index, [x2, y2]] of points.slice(1).entries()) {
      const [x1, y1] = points[index] ?? [x2, y2];
      if (y1 === y2 && x1 !== x2)
        flat.set(y1, [...(flat.get(y1) ?? []), [Math.min(x1, x2), Math.max(x1, x2)]]);
      else if (y1 !== y2)
        upright.set(x1, [...(upright.get(x1) ?? []), [Math.min(y1, y2), Math.max(y1, y2)]]);
    }
  const joined = (parts: [number, number][]) => {
    const out: [number, number][] = [];
    for (const [from, to] of parts.sort((a, b) => a[0] - b[0])) {
      const last = out.at(-1);
      if (last && from <= last[1] + 0.01) last[1] = Math.max(last[1], to);
      else out.push([from, to]);
    }
    return out;
  };
  // Half the width more at each end, so corners are square and not notched.
  const half = width / 2;
  return [
    ...[...flat].flatMap(([y, parts]) =>
      joined(parts).map(([from, to]) => rule(from - half, y, to + half, y, color, width)),
    ),
    ...[...upright].flatMap(([x, parts]) =>
      joined(parts).map(([from, to]) => rule(x, from, x, to, color, width)),
    ),
  ];
}

/** The look of a chart's words: Noto Sans, bold or not. */
export const chartLook = (size: number, color: string = INK, bold = false): Look =>
  lookOf(bold ? "sans-bold" : "sans", size, color, bold);

/** The height of a line of this size; Hindi stands higher and hangs lower than Latin letters. */
export const leadingOf = (size: number, lines: readonly (readonly Piece[])[] = []) =>
  size * (lines.some((line) => line.some((piece) => piece.shaped)) ? 1.45 : 1.25);

/** A text as lines no wider than `width`, at most `most` of them; what is cut ends in "…". */
export function textLines(
  text: string,
  look: Look,
  width: number,
  most: number,
  env: TextEnv,
): Piece[][] {
  const clean = text.replace(/\s+/g, " ").trim();
  if (clean === "") return [];
  const lines = wrapPieces(cutPieces(clean, look, env), width, env);
  if (lines.length <= most) return lines;
  const kept = lines.slice(0, most);
  // The next line gives the letters that still fit after the last whole word.
  const words = lines
    .slice(most - 1, most + 1)
    .map((line) => line.map((piece) => piece.text).join(""));
  const letters = clusters(clean.includes(words.join(" ")) ? words.join(" ") : words.join(""));
  // What is cut is counted already, so the shorter tries are not counted again.
  const quiet: TextEnv = { measurer: env.measurer, tally: { missing: {} } };
  while (letters.length > 0) {
    const cut = cutPieces(`${letters.join("").trimEnd()}…`, look, quiet);
    if (widthOf(cut) <= width) {
      kept[most - 1] = cut;
      break;
    }
    letters.pop();
  }
  return kept;
}

/** Draws lines from a top edge, and gives the height they took. */
export function drawLines(
  lines: readonly (readonly Piece[])[],
  box: { x: number; y: number; width: number },
  align: "left" | "center" | "right",
  marks: Mark[],
): number {
  const size = lines[0]?.[0]?.size ?? 0;
  const leading = leadingOf(size, lines);
  lines.forEach((line, index) => {
    const room = box.width - widthOf(line);
    const x = box.x + (align === "center" ? room / 2 : align === "right" ? room : 0);
    // The letters stand in the middle of their line.
    drawPieces(line, x, box.y + index * leading + leading / 2 + size * 0.35, 1, 0, marks);
  });
  return lines.length * leading;
}

/** One line of text in a box, in the middle of its height, cut to its width. */
export function drawInside(
  text: string,
  look: Look,
  box: { x: number; y: number; width: number; height: number },
  align: "left" | "center" | "right",
  env: TextEnv,
  marks: Mark[],
): void {
  const lines = textLines(text, look, box.width, 1, env);
  const leading = leadingOf(look.size, lines);
  drawLines(lines, { ...box, y: box.y + (box.height - leading) / 2 }, align, marks);
}

/** A drawing with a title over it and an edge around it. */
export function framed(
  drawing: { width: number; height: number; marks: Mark[] },
  title: string,
  env: TextEnv,
  note = "",
): { page: PdfPage; dx: number; dy: number } {
  const edge = 16;
  const marks: Mark[] = [];
  const least = Math.max(drawing.width, title.trim() === "" ? 0 : 240);
  const at = { x: edge, y: edge, width: least };
  let top = edge;
  const titles = textLines(title, chartLook(18, INK, true), least, 2, env);
  if (titles.length > 0) top += drawLines(titles, { ...at, y: top }, "center", marks) + 4;
  const notes = textLines(note, chartLook(10, MUTED), least, 2, env);
  if (notes.length > 0) top += drawLines(notes, { ...at, y: top }, "center", marks);
  if (titles.length + notes.length > 0) top += 10;
  const dx = edge + (least - drawing.width) / 2;
  marks.push(...moveMarks(drawing.marks, 1, dx, top));
  return {
    page: { width: least + 2 * edge, height: top + drawing.height + edge, marks },
    dx,
    dy: top,
  };
}

/** What to say about letters the fonts lack, or null. */
export function missingWords(missing: Readonly<Record<string, number>>): string | null {
  const scripts = Object.keys(missing);
  if (scripts.length === 0) return null;
  const list = new Intl.ListFormat("en").format(scripts);
  return `Letters of these kinds cannot be drawn and stay empty: ${list}. Latin, Greek, Cyrillic and Hindi letters can.`;
}
