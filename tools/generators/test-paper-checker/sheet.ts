// The answer sheet: where everything on it is, in points from the centre of its top left corner mark,
// and how it is drawn for the printer. The reader (reader.ts) uses the same places, so what is printed
// is what is looked for. A change of any place here makes printed sheets unreadable: it needs a new
// layout number (ADR 0104). Pure.

import {
  cutPieces,
  drawPieces,
  lookOf,
  type Mark,
  type PdfPage,
  type TextEnv,
  widthOf,
} from "@networksinsights/tool-sdk/pdf-marks";

export const QUESTIONS = [20, 50, 100] as const;
export const CHOICES = [4, 5] as const;
export const DIGITS = [0, 2, 3, 4, 5, 6] as const;
export const LETTERS = "ABCDE";
export const SETS = "ABCD";

export interface Spec {
  questions: (typeof QUESTIONS)[number];
  choices: (typeof CHOICES)[number];
  /** How many digits the roll number has; 0 for a sheet without one. */
  digits: (typeof DIGITS)[number];
  /** Question papers in four sets, A to D. */
  sets: boolean;
}

export const PAPERS = {
  a4: { name: "A4", width: 595.28, height: 841.89 },
  letter: { name: "US Letter", width: 612, height: 792 },
} as const;
export type Paper = keyof typeof PAPERS;

/** Between the centres of the corner marks. */
export const FRAME = { width: 530, height: 726 } as const;
export const CORNER = { size: 20, hole: 7.5 } as const;
/** Smaller marks in the middle of each edge show how the paper is bent. */
export const MIDDLE = 12;

export interface Spot {
  x: number;
  y: number;
}

export interface Bubble extends Spot {
  radius: number;
}

export const CORNERS: readonly [Spot, Spot, Spot, Spot] = [
  { x: 0, y: 0 },
  { x: FRAME.width, y: 0 },
  { x: FRAME.width, y: FRAME.height },
  { x: 0, y: FRAME.height },
];

/** Top, right, bottom, left. */
export const MIDDLES: readonly Spot[] = [
  { x: FRAME.width / 2, y: 0 },
  { x: FRAME.width, y: FRAME.height / 2 },
  { x: FRAME.width / 2, y: FRAME.height },
  { x: 0, y: FRAME.height / 2 },
];

const LAYOUT = 1;
const CODE = { cells: 14, x: 40, step: 14, size: 9 } as const;

/** Where the cells of the code are, along the lower edge. */
export const codeSpots = (): Spot[] =>
  Array.from({ length: CODE.cells }, (_, index) => ({
    x: CODE.x + index * CODE.step,
    y: FRAME.height,
  }));

/** Five bits that change when any one of the nine before them does. */
function checkBits(value: number): number {
  let rest = value << 5;
  for (let bit = 13; bit >= 5; bit -= 1) if (rest & (1 << bit)) rest ^= 0b100101 << (bit - 5);
  return (rest & 31) ^ 0b10110;
}

/** How a sheet is laid out, as the 14 cells of its code. */
export function encodeSpec(spec: Spec): boolean[] {
  const value =
    (LAYOUT << 7) |
    (QUESTIONS.indexOf(spec.questions) << 5) |
    (CHOICES.indexOf(spec.choices) << 4) |
    (DIGITS.indexOf(spec.digits) << 1) |
    (spec.sets ? 1 : 0);
  const whole = (value << 5) | checkBits(value);
  return Array.from({ length: CODE.cells }, (_, index) => ((whole >> (13 - index)) & 1) === 1);
}

/** The layout a code stands for, or null when it is not one of ours or was read wrong. */
export function decodeSpec(cells: readonly boolean[]): Spec | null {
  const whole = cells.reduce((sum, cell) => (sum << 1) | (cell ? 1 : 0), 0);
  const value = whole >> 5;
  if (cells.length !== CODE.cells || checkBits(value) !== (whole & 31)) return null;
  if (value >> 7 !== LAYOUT) return null;
  const questions = QUESTIONS[(value >> 5) & 3];
  const choices = CHOICES[(value >> 4) & 1];
  const digits = DIGITS[(value >> 1) & 7];
  if (!questions || !choices || typeof digits === "undefined") return null;
  return { questions, choices, digits, sets: (value & 1) === 1 };
}

export const sameSpec = (a: Spec, b: Spec): boolean =>
  a.questions === b.questions &&
  a.choices === b.choices &&
  a.digits === b.digits &&
  a.sets === b.sets;

export interface Layout {
  /** By question, then by choice. */
  answers: Bubble[][];
  /** By digit from the left, then 0 to 9. */
  roll: Bubble[][];
  /** Sets A to D, or none. */
  sets: Bubble[];
  /** The box the name is written in. */
  name: { x: number; y: number; width: number; height: number };
}

const ROLL = { step: 15, top: 53, row: 14, radius: 5.5 } as const;
const ANSWERS = { top: 208, row: 20, left: 14, right: 516, radius: 6.8, rows: 25 } as const;

/** The places of everything the reader looks at. */
export function layoutOf(spec: Spec): Layout {
  const columns = spec.questions === 100 ? 4 : 2;
  const rows = spec.questions / columns;
  const wide = (ANSWERS.right - ANSWERS.left) / columns;
  const [first, step] = columns === 4 ? [30, 19.5] : [70, 26];
  const rollLeft = FRAME.width - 20 - ROLL.step * Math.max(0, spec.digits - 1);
  return {
    answers: Array.from({ length: spec.questions }, (_, question) => {
      const column = Math.floor(question / rows);
      const y = ANSWERS.top + (question % rows) * ANSWERS.row;
      return Array.from({ length: spec.choices }, (_, choice) => ({
        x: ANSWERS.left + column * wide + first + choice * step,
        y,
        radius: ANSWERS.radius,
      }));
    }),
    roll: Array.from({ length: spec.digits }, (_, digit) =>
      Array.from({ length: 10 }, (_, value) => ({
        x: rollLeft + digit * ROLL.step,
        y: ROLL.top + value * ROLL.row,
        radius: ROLL.radius,
      })),
    ),
    sets: spec.sets
      ? [0, 1, 2, 3].map((set) => ({ x: 60 + set * 26, y: 168, radius: ANSWERS.radius }))
      : [],
    name: {
      x: 18,
      y: 48,
      width: (spec.digits > 0 ? rollLeft - ROLL.step / 2 : FRAME.width - 4) - 36,
      height: 32,
    },
  };
}

// ---- Drawing ------------------------------------------------------------------------------------

const BLACK = "000000";
const GREY = "595959";
/** The letter in a circle is pale, so that it is not taken for a pencil mark. */
const PALE = "A6A6A6";

/** A circle as SVG path data. */
const circle = ({ x, y, radius: r }: Bubble) => {
  const f = (value: number) => value.toFixed(2);
  const k = r * 0.5523;
  return `M${f(x + r)} ${f(y)}C${f(x + r)} ${f(y + k)} ${f(x + k)} ${f(y + r)} ${f(x)} ${f(y + r)}C${f(x - k)} ${f(y + r)} ${f(x - r)} ${f(y + k)} ${f(x - r)} ${f(y)}C${f(x - r)} ${f(y - k)} ${f(x - k)} ${f(y - r)} ${f(x)} ${f(y - r)}C${f(x + k)} ${f(y - r)} ${f(x + r)} ${f(y - k)} ${f(x + r)} ${f(y)}Z`;
};

export interface Student {
  roll: string;
  name: string;
}

/** One page to print, for one student when one is given. */
export function drawSheet(
  spec: Spec,
  paper: Paper,
  title: string,
  student: Student | null,
  env: TextEnv,
): PdfPage {
  const { width, height } = PAPERS[paper];
  const left = (width - FRAME.width) / 2;
  const top = (height - FRAME.height) / 2;
  const layout = layoutOf(spec);
  const marks: Mark[] = [];
  const square = (spot: Spot, size: number, color: string) =>
    marks.push({
      kind: "rect",
      x: left + spot.x - size / 2,
      y: top + spot.y - size / 2,
      width: size,
      height: size,
      color,
    });
  /** One line of text, made smaller when it is wider than `room`. */
  const write = (
    text: string,
    x: number,
    y: number,
    size: number,
    { color = BLACK, bold = false, room = 1000, align = 0 } = {},
  ) => {
    const pieces = cutPieces(text, lookOf(bold ? "sans-bold" : "sans", size, color, bold), env);
    const scale = Math.min(1, room / Math.max(1, widthOf(pieces)));
    drawPieces(pieces, left + x - widthOf(pieces) * scale * align, top + y, scale, 0, marks);
  };
  const outline = (d: string, stroke: string, lineWidth: number) =>
    marks.push({
      kind: "path",
      d,
      x: left,
      y: top,
      scale: 1,
      stroke: { color: stroke, width: lineWidth },
    });
  const box = (x: number, y: number, w: number, h: number) => `M${x} ${y}h${w}v${h}h${-w}Z`;

  for (const [index, corner] of CORNERS.entries()) {
    square(corner, CORNER.size, BLACK);
    if (index === 0) square(corner, CORNER.hole, "FFFFFF");
  }
  for (const middle of MIDDLES) square(middle, MIDDLE, BLACK);
  const cells = encodeSpec(spec);
  codeSpots().forEach((spot, index) => {
    if (cells[index]) square(spot, CODE.size, BLACK);
  });

  const { name } = layout;
  write(title.trim() || "Answer sheet", name.x, 30, 14, { bold: true, room: name.width });
  outline(box(name.x, name.y, name.width, name.height), GREY, 0.8);
  write("Name", name.x + 4, name.y + 9, 7, { color: GREY });
  if (student) write(student.name, name.x + 6, name.y + 26, 13, { room: name.width - 12 });
  const half = (name.width - 10) / 2;
  for (const [index, label] of ["Class", "Date"].entries()) {
    const x = name.x + index * (half + 10);
    outline(box(x, name.y + 40, half, 26), GREY, 0.8);
    write(label, x + 4, name.y + 49, 7, { color: GREY });
  }
  write("Fill the whole circle with a dark pencil or pen:", name.x, 134, 8, { color: GREY });
  marks.push({
    kind: "path",
    d: circle({ x: name.x + 190, y: 131, radius: 5 }),
    x: left,
    y: top,
    scale: 1,
    fill: BLACK,
  });
  write("Mark one answer for each question.", name.x, 146, 8, { color: GREY });

  const bubbles: Bubble[] = [];
  const letter = (bubble: Bubble, text: string) => {
    bubbles.push(bubble);
    write(text, bubble.x, bubble.y + 2.4, 6.5, { color: PALE, align: 0.5 });
  };
  if (spec.sets) {
    write("Set", name.x, 171, 10, { bold: true });
    layout.sets.forEach((bubble, set) => {
      letter(bubble, SETS[set] ?? "");
    });
  }
  const filled: Bubble[] = [];
  if (spec.digits > 0) {
    const first = layout.roll[0]?.[0]?.x ?? 0;
    const last = layout.roll.at(-1)?.[0]?.x ?? 0;
    write("Roll number", (first + last) / 2, 24, 8, { bold: true, align: 0.5 });
    const cellsOfRoll = layout.roll.map((column) =>
      box((column[0]?.x ?? 0) - ROLL.step / 2, 29, ROLL.step, 15),
    );
    outline(cellsOfRoll.join(""), GREY, 0.8);
    layout.roll.forEach((column, index) => {
      const digit = student?.roll[index] ?? "";
      if (digit !== "") write(digit, column[0]?.x ?? 0, 40.5, 11, { align: 0.5 });
      column.forEach((bubble, value) => {
        if (digit === String(value)) filled.push(bubble);
        letter(bubble, String(value));
      });
    });
  }
  layout.answers.forEach((row, question) => {
    const start = row[0] ?? { x: 0, y: 0 };
    write(String(question + 1), start.x - 11.5, start.y + 3.2, 9, { bold: true, align: 1 });
    row.forEach((bubble, choice) => {
      letter(bubble, LETTERS[choice] ?? "");
    });
  });
  outline(bubbles.map(circle).join(""), GREY, 0.8);
  if (filled.length > 0)
    marks.push({
      kind: "path",
      d: filled.map(circle).join(""),
      x: left,
      y: top,
      scale: 1,
      fill: BLACK,
    });
  return { width, height, marks };
}
