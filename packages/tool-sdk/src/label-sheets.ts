// Sheets of self-adhesive labels (ADR 0092): where each label lies on the sheet, for the tools that
// print on them (Address Label Maker, Barcode Generator). Every sheet named here has a published
// layout; the source of each is in ADR 0092. Pure: no DOM, no Node, no network.

import {
  cutPieces,
  drawPieces,
  lookOf,
  type Mark,
  type PdfPage,
  type TextEnv,
  widthOf,
} from "./pdf-marks";

export const POINTS_PER_MM = 72 / 25.4;

/** The papers label sheets are cut from, in millimetres. */
export const SHEET_PAPERS = {
  a4: { label: "A4", width: 210, height: 297 },
  letter: { label: "US Letter", width: 215.9, height: 279.4 },
} as const;

export type SheetPaper = keyof typeof SHEET_PAPERS;

/** One layout, in millimetres. The pitch is from the start of one label to the start of the next. */
export interface SheetLayout {
  paper: SheetPaper;
  columns: number;
  rows: number;
  width: number;
  height: number;
  left: number;
  top: number;
  pitchX: number;
  pitchY: number;
}

export interface LabelSheet extends SheetLayout {
  id: string;
  /** What the pack says: the count, the size and the product numbers it fits. */
  label: string;
}

const inches = (value: number) => value * 25.4;

const us = (
  id: string,
  label: string,
  [columns, rows]: [number, number],
  [width, height]: [number, number],
  [left, top]: [number, number],
  [pitchX, pitchY]: [number, number],
): LabelSheet => ({
  id,
  label,
  paper: "letter",
  columns,
  rows,
  width: inches(width),
  height: inches(height),
  left: inches(left),
  top: inches(top),
  pitchX: inches(pitchX),
  pitchY: inches(pitchY),
});

const a4 = (
  id: string,
  label: string,
  [columns, rows]: [number, number],
  [width, height]: [number, number],
  [left, top]: [number, number],
  pitchX: number,
): LabelSheet => ({
  id,
  label,
  paper: "a4",
  columns,
  rows,
  width,
  height,
  left,
  top,
  pitchX,
  pitchY: height,
});

/** The sheets offered, A4 first. */
export function labelSheets(): LabelSheet[] {
  return [
    a4("a4-65", "65 labels, 38.1 × 21.2 mm (L7651)", [5, 13], [38.1, 21.2], [4.7, 10.9], 40.6),
    a4("a4-24", "24 labels, 64 × 34 mm (ST-24, L7159)", [3, 8], [64, 34], [6.5, 12.5], 66.5),
    a4("a4-24-36", "24 labels, 70 × 36 mm (3475)", [3, 8], [70, 36], [0, 4.5], 70),
    a4("a4-24-37", "24 labels, 70 × 37 mm (3474)", [3, 8], [70, 37], [0, 0.5], 70),
    a4("a4-21", "21 labels, 63.5 × 38.1 mm (L7160)", [3, 7], [63.5, 38.1], [7.25, 15.15], 66),
    a4("a4-18", "18 labels, 63.5 × 46.6 mm (L7161)", [3, 6], [63.5, 46.6], [7.25, 8.7], 66),
    a4("a4-16", "16 labels, 99.1 × 34 mm (L7162)", [2, 8], [99.1, 34], [4.65, 12.5], 101.6),
    a4("a4-14", "14 labels, 99.1 × 38.1 mm (L7163)", [2, 7], [99.1, 38.1], [4.65, 15.15], 101.6),
    a4("a4-8", "8 labels, 99.1 × 67.7 mm (L7165)", [2, 4], [99.1, 67.7], [4.7, 13.1], 101.5),
    us("us-30", "30 labels, 2⅝ × 1 in (5160, 8160)", [3, 10], [2.625, 1], [0.1875, 0.5], [2.75, 1]),
    us("us-20", "20 labels, 4 × 1 in (5161)", [2, 10], [4, 1], [0.15625, 0.5], [4.1875, 1]),
    us(
      "us-14",
      "14 labels, 4 × 1⅓ in (5162)",
      [2, 7],
      [4, 4 / 3],
      [0.15625, 5 / 6],
      [4.1875, 4 / 3],
    ),
    us("us-10", "10 labels, 4 × 2 in (5163)", [2, 5], [4, 2], [0.15625, 0.5], [4.1875, 2]),
    us("us-6", "6 labels, 4 × 3⅓ in (5164)", [2, 3], [4, 10 / 3], [0.15625, 0.5], [4.1875, 10 / 3]),
    us(
      "us-80",
      "80 labels, 1¾ × ½ in (5167, 8167)",
      [4, 20],
      [1.75, 0.5],
      [0.28125, 0.5],
      [2.0625, 0.5],
    ),
  ];
}

export const perSheet = (sheet: SheetLayout) => sheet.columns * sheet.rows;

/** What is wrong with a layout typed by hand, or null. */
export function checkLayout(sheet: SheetLayout): string | null {
  const paper = SHEET_PAPERS[sheet.paper];
  const { columns, rows, width, height, left, top, pitchX, pitchY } = sheet;
  if ([columns, rows, width, height, left, top, pitchX, pitchY].some((n) => !Number.isFinite(n)))
    return "Fill in every measurement of the sheet with a number.";
  if (!Number.isInteger(columns) || !Number.isInteger(rows) || columns < 1 || rows < 1)
    return "The columns and rows of the sheet are whole numbers from 1.";
  if (columns > 20 || rows > 50) return "A sheet holds at most 20 columns and 50 rows.";
  if (width < 10 || height < 5) return "A label is at least 10 mm wide and 5 mm high.";
  if (left < 0 || top < 0) return "The margins of the sheet cannot be less than 0.";
  if (columns > 1 && pitchX < width)
    return "The step from column to column is smaller than a label, so labels would overlap.";
  if (rows > 1 && pitchY < height)
    return "The step from row to row is smaller than a label, so labels would overlap.";
  // Half a millimetre of slack: packs round their measurements.
  if (left + (columns - 1) * pitchX + width > paper.width + 0.5)
    return `These labels are wider together than ${paper.label} paper.`;
  if (top + (rows - 1) * pitchY + height > paper.height + 0.5)
    return `These labels are higher together than ${paper.label} paper.`;
  return null;
}

/** A place on the sheets: the page from 0, and the label's box in points from the top left. */
export interface LabelPlace {
  page: number;
  x: number;
  y: number;
  width: number;
  height: number;
}

/** How far the printer is off, in millimetres: the marks are moved by this. */
export interface Nudge {
  x: number;
  y: number;
}

/** The place of label `index` (from 0) when printing starts at label `start` (from 1). */
export function placeOf(
  sheet: SheetLayout,
  index: number,
  start = 1,
  nudge: Nudge = { x: 0, y: 0 },
): LabelPlace {
  const at = index + start - 1;
  const each = perSheet(sheet);
  const onPage = at % each;
  return {
    page: Math.floor(at / each),
    x: (sheet.left + (onPage % sheet.columns) * sheet.pitchX + nudge.x) * POINTS_PER_MM,
    y: (sheet.top + Math.floor(onPage / sheet.columns) * sheet.pitchY + nudge.y) * POINTS_PER_MM,
    width: sheet.width * POINTS_PER_MM,
    height: sheet.height * POINTS_PER_MM,
  };
}

/** The size of the paper in points. */
export function sheetSize(sheet: SheetLayout): { width: number; height: number } {
  const paper = SHEET_PAPERS[sheet.paper];
  return { width: paper.width * POINTS_PER_MM, height: paper.height * POINTS_PER_MM };
}

/** How many sheets a number of labels takes. */
export const sheetsFor = (sheet: SheetLayout, count: number, start = 1) =>
  count === 0 ? 0 : Math.ceil((count + start - 1) / perSheet(sheet));

// ---- The form: what a visitor chose ---------------------------------------------------------------

/** The measurements of a sheet the visitor types, as typed. */
export const LAYOUT_FIELDS = [
  "columns",
  "rows",
  "width",
  "height",
  "left",
  "top",
  "pitchX",
  "pitchY",
] as const;
export type LayoutField = (typeof LAYOUT_FIELDS)[number];

/** The choices of the form: a listed sheet or "custom", and texts as typed. */
export interface SheetChoice {
  id: string;
  paper: SheetPaper;
  custom: Record<LayoutField, string>;
  start: string;
  nudgeX: string;
  nudgeY: string;
}

export const CUSTOM_SHEET = "custom";

export function firstChoice(): SheetChoice {
  return {
    id: "a4-21",
    paper: "a4",
    custom: {
      columns: "3",
      rows: "8",
      width: "64",
      height: "34",
      left: "6.5",
      top: "12.5",
      pitchX: "66.5",
      pitchY: "34",
    },
    start: "1",
    nudgeX: "0",
    nudgeY: "0",
  };
}

export type ResolvedSheet =
  | { ok: true; sheet: SheetLayout; start: number; nudge: Nudge }
  | { ok: false; error: string };

/** A number as typed, with a comma or a point. */
const numberIn = (text: string) =>
  text.trim() === "" ? Number.NaN : Number(text.trim().replace(",", "."));

/** How far a printer can be corrected, in millimetres: more is a wrong sheet, not a crooked one. */
export const MAX_NUDGE = 10;

/** The sheet, the first label and the nudge of the form, or what is wrong with them. */
export function resolveSheet(choice: SheetChoice): ResolvedSheet {
  const listed = labelSheets().find((sheet) => sheet.id === choice.id);
  const typed = Object.fromEntries(
    LAYOUT_FIELDS.map((field) => [field, numberIn(choice.custom[field])]),
  ) as Record<LayoutField, number>;
  // One column or row has no step to the next, so an empty box is no mistake.
  if (typed.columns === 1 && Number.isNaN(typed.pitchX)) typed.pitchX = typed.width;
  if (typed.rows === 1 && Number.isNaN(typed.pitchY)) typed.pitchY = typed.height;
  const sheet: SheetLayout = listed ?? { paper: choice.paper, ...typed };
  const error = checkLayout(sheet);
  if (error) return { ok: false, error };
  const start = numberIn(choice.start);
  if (!Number.isInteger(start) || start < 1 || start > perSheet(sheet))
    return { ok: false, error: `This sheet has labels 1 to ${perSheet(sheet)} to start at.` };
  const nudge = { x: numberIn(choice.nudgeX), y: numberIn(choice.nudgeY) };
  if (!(Math.abs(nudge.x) <= MAX_NUDGE && Math.abs(nudge.y) <= MAX_NUDGE))
    return {
      ok: false,
      error: `The shift is a number of millimetres from -${MAX_NUDGE} to ${MAX_NUDGE}.`,
    };
  return { ok: true, sheet, start, nudge };
}

/** A page to print on plain paper and hold against the labels: every label's edge and number. */
export function testPage(sheet: SheetLayout, nudge: Nudge, env: TextEnv): PdfPage {
  const { width, height } = sheetSize(sheet);
  const marks: Mark[] = [];
  const text = (words: string, size: number, x: number, y: number) => {
    const pieces = cutPieces(words, lookOf("sans", size, "444444"), env);
    drawPieces(pieces, x - widthOf(pieces) / 2, y, 1, 0, marks);
  };
  for (let index = 0; index < perSheet(sheet); index++) {
    const box = placeOf(sheet, index, 1, nudge);
    marks.push({
      kind: "path",
      d: `M0 0H${box.width}V${box.height}H0Z`,
      x: box.x,
      y: box.y,
      scale: 1,
      stroke: { color: "777777", width: 0.5 },
    });
    const size = Math.min(14, box.height / 2.5);
    text(String(index + 1), size, box.x + box.width / 2, box.y + box.height / 2 + size * 0.35);
  }
  // On the first label, where there is always room: how to print it.
  const first = placeOf(sheet, 0, 1, nudge);
  const words = "Print at 100%";
  const look = lookOf("sans", 6, "444444");
  if (widthOf(cutPieces(words, look, env)) < first.width - 4)
    text(words, 6, first.x + first.width / 2, first.y + first.height - 3);
  return { width, height, marks };
}
