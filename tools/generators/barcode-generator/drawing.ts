// How a barcode is drawn: bars, digits and an optional line above, as boxes and texts in millimetres
// from the top left. The preview, the PNG, the SVG and the label sheets all come from this one
// drawing. Pure.

import type { Barcode } from "./codes";

export interface Look {
  /** The width of the narrowest bar, in millimetres. */
  module: number;
  /** The height of the bars, in millimetres. */
  height: number;
  /** Whether the number or text is written under the bars. */
  text: boolean;
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** A text centred on `x`, by its baseline. */
export interface DrawnText {
  text: string;
  x: number;
  y: number;
  size: number;
  /** The room it has; a text that is wider is made smaller. */
  room: number;
}

export interface Drawing {
  width: number;
  height: number;
  bars: Rect[];
  texts: DrawnText[];
}

/** The height of a digit in Noto Sans, as a part of its size. */
const DIGIT = 0.714;
/** The widest digit, letter or sign likely in a code, as a part of the size. */
const WIDEST = 0.62;

/** The line above, in millimetres. */
export const CAPTION_SIZE = 3.2;

const isRetail = (code: Barcode) => code.tall.size > 0;

/** The size of the text under the bars: eight modules high for EAN and UPC, as they are printed. */
function textSize(code: Barcode, module: number): number {
  if (isRetail(code)) return (8 * module) / DIGIT;
  const chosen = Math.min(5, Math.max(2.4, (3.2 * module) / 0.33));
  const longest = Math.max(1, ...code.texts.map(({ text }) => text.length));
  return Math.min(chosen, (code.modules * module) / (longest * WIDEST));
}

/** The width of a barcode with the clear space it needs on both sides. */
export const widthOfCode = (code: Barcode, module: number) =>
  (code.quiet.left + code.modules + code.quiet.right) * module;

/** Everything around the bars that takes height: the margins, the text and the bearer bars. */
export function extraHeight(code: Barcode, look: Pick<Look, "module" | "text">): number {
  const { module, text } = look;
  const margins = 4 * module;
  const bearers = code.bearer ? 4 * module : 0;
  if (!text) return margins + bearers;
  return margins + bearers + (isRetail(code) ? 1.5 * module : 0.8) + textSize(code, module) * DIGIT;
}

/** Draws a barcode. With `caption`, a line of that height is kept free above it. */
export function drawCode(code: Barcode, look: Look): Drawing {
  const { module, height, text } = look;
  const bars: Rect[] = [];
  const width = widthOfCode(code, module);
  const start = code.quiet.left * module;
  let top = 2 * module;
  if (code.bearer) {
    bars.push({ x: 0, y: top, width, height: 2 * module });
    top += 2 * module;
  }
  const size = textSize(code, module);
  const total = height + extraHeight(code, look);
  let at = 0;
  code.widths.forEach((wide, index) => {
    if (index % 2 === 0) {
      // The guards of EAN and UPC reach halfway down the digits.
      const longer = text && code.tall.has(index) ? 5 * module : 0;
      bars.push({
        x: start + at * module,
        y: top,
        width: wide * module,
        height: height + longer,
      });
    }
    at += wide;
  });
  let bottom = top + height;
  if (code.bearer) {
    bars.push({ x: 0, y: bottom, width, height: 2 * module });
    bottom += 2 * module;
  }
  const texts: DrawnText[] = [];
  if (text) {
    const baseline = bottom + (isRetail(code) ? 1.5 * module : 0.8) + size * DIGIT;
    for (const { text: words, from, to } of code.texts)
      texts.push({
        text: words,
        x: start + ((from + to) / 2) * module,
        y: baseline,
        size,
        room: (to - from) * module,
      });
  }
  return { width, height: total, bars, texts };
}

/** The bars as one outline: "M1 2h.33v22.85h-.33z…", in millimetres. */
export function barsPath(bars: readonly Rect[]): string {
  return bars
    .map(
      ({ x, y, width, height }) =>
        `M${round(x)} ${round(y)}h${round(width)}v${round(height)}h${round(-width)}z`,
    )
    .join("");
}

export const round = (value: number) => String(Math.round(value * 10_000) / 10_000);
