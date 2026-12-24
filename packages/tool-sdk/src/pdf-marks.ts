// Pages as lists of marks (ADR 0090, ADR 0092): filled boxes, lines, outlines, pictures and text, each
// at its place in points, and the cutting of a text into pieces of one font. Excel to PDF Converter,
// Address Label Maker, Bulk Certificate Maker, Handwriting Worksheet Maker and Barcode Generator make
// them; print-worker.ts draws them into a PDF or a preview, so both come from the same marks. Pure: it
// measures text through a `Measurer`, so tests need no fonts.

import {
  type FontKey,
  isDevanagari,
  joins,
  type Measurer,
  monoSymbol,
  scriptName,
} from "./pdf-fonts";

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** One thing to draw. Points from the top left corner of the page; text by its baseline. */
export type Mark =
  | ({ kind: "rect"; color: string } & Box)
  | {
      kind: "line";
      x1: number;
      y1: number;
      x2: number;
      y2: number;
      width: number;
      color: string;
      dash: "solid" | "dashed" | "dotted";
    }
  /** `actualText` is what a picture of a character says, such as an emoji, for copying (ADR 0093). */
  | ({ kind: "image"; path: string; actualText?: string } & Box)
  | {
      kind: "text";
      x: number;
      y: number;
      text: string;
      font: FontKey;
      size: number;
      color: string;
      /** Slanted by the drawer: the font has no italic of its own. */
      skew: boolean;
      /** Shaped text whose typed order is worth keeping for copying. */
      actualText: boolean;
      /** Degrees counter-clockwise around the start of the baseline. */
      angle: number;
    }
  | {
      /** An outline as SVG path data with y going down, in points around (x, y) before scaling. */
      kind: "path";
      d: string;
      x: number;
      y: number;
      scale: number;
      fill?: string;
      /** The width and the dashes are in points of the page. A dash of 0 with round ends is a dot. */
      stroke?: { color: string; width: number; dash?: readonly [number, number]; round?: boolean };
    }
  | ({ kind: "clip" } & Box)
  | { kind: "unclip" };

/** One page of marks. */
export interface PdfPage {
  width: number;
  height: number;
  marks: Mark[];
}

/** The look of a text: the font for its own script, and those that stand in for other characters. */
export interface Look {
  key: FontKey;
  /** The drawer slants the text: the font has no italic of its own. */
  skew: boolean;
  bold: boolean;
  /** Devanagari is slanted: its font has no italic. */
  slantDevanagari: boolean;
  size: number;
  color: string;
  underline: boolean;
  strike: boolean;
}

export interface Piece {
  text: string;
  key: FontKey;
  skew: boolean;
  size: number;
  color: string;
  underline: boolean;
  strike: boolean;
  shaped: boolean;
  width: number;
}

/** What cutting a text needs, and where characters no font has are counted, by script. */
export interface TextEnv {
  measurer: Pick<Measurer, "has" | "width">;
  tally: { missing: Record<string, number> };
}

/** A plain look. The script font and the Devanagari one have no italic. */
export function lookOf(key: FontKey, size: number, color: string, bold = false): Look {
  return {
    key,
    skew: false,
    bold,
    slantDevanagari: false,
    size,
    color,
    underline: false,
    strike: false,
  };
}

/** A text of one look, cut where the font has to change. */
export function cutPieces(text: string, look: Look, env: TextEnv): Piece[] {
  const deva: FontKey = look.bold ? "deva-bold" : "deva";
  const { size, color, underline, strike } = look;
  const pieces: Piece[] = [];
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0;
    if (code < 32) continue;
    const last = pieces.at(-1);
    let key = look.key;
    let skew = look.skew;
    if (last && joins(code)) {
      key = last.key;
      skew = last.skew;
    } else if (isDevanagari(code)) {
      key = deva;
      skew = look.slantDevanagari;
    } else if (!env.measurer.has(code, look.key)) {
      const spare: FontKey = look.bold ? "mono-bold" : "mono";
      if (monoSymbol(code) && env.measurer.has(code, spare)) key = spare;
      else if (env.measurer.has(code, "sans")) key = "sans";
      else {
        const script = scriptName(code);
        env.tally.missing[script] = (env.tally.missing[script] ?? 0) + 1;
      }
    }
    if (last && last.key === key && last.skew === skew) last.text += char;
    else
      pieces.push({
        text: char,
        key,
        skew,
        size,
        color,
        underline,
        strike,
        shaped: key === "deva" || key === "deva-bold",
        width: 0,
      });
  }
  for (const piece of pieces) piece.width = env.measurer.width(piece.text, piece.key, size);
  return pieces;
}

/** The fonts a text in this look calls for: its own, and those for characters it surely lacks. */
export function fontsForText(text: string, key: FontKey, bold = false): FontKey[] {
  const keys = new Set<FontKey>([key]);
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0;
    if (code < 0x180) continue;
    if (isDevanagari(code)) keys.add(bold ? "deva-bold" : "deva");
    else if (monoSymbol(code)) keys.add(bold ? "mono-bold" : "mono");
    else keys.add("sans");
  }
  return [...keys];
}

export const widthOf = (pieces: readonly Piece[]) =>
  pieces.reduce((sum, piece) => sum + piece.width, 0);

/** The lines of a wrapped text: broken at spaces, and inside a word only when it is too long. */
export function wrapPieces(pieces: readonly Piece[], width: number, env: TextEnv): Piece[][] {
  const lines: Piece[][] = [];
  let line: Piece[] = [];
  let used = 0;
  const flush = () => {
    const last = line.at(-1);
    if (last) {
      const trimmed = last.text.trimEnd();
      if (trimmed === "" && line.length > 1) line.pop();
      else if (trimmed !== last.text)
        line[line.length - 1] = {
          ...last,
          text: trimmed,
          width: env.measurer.width(trimmed, last.key, last.size),
        };
    }
    lines.push(line);
    line = [];
    used = 0;
  };
  const put = (piece: Piece, text: string, wide: number) => {
    const last = line.at(-1);
    // Pieces of one look go on in one mark, so words stay together when the text is copied.
    if (
      last &&
      last.key === piece.key &&
      last.color === piece.color &&
      last.size === piece.size &&
      last.underline === piece.underline &&
      last.strike === piece.strike &&
      last.skew === piece.skew
    ) {
      last.text += text;
      last.width += wide;
    } else line.push({ ...piece, text, width: wide });
    used += wide;
  };
  for (const piece of pieces) {
    for (const word of piece.text.match(/\S+\s*|\s+/g) ?? []) {
      const bare = env.measurer.width(word.trimEnd(), piece.key, piece.size);
      const full = env.measurer.width(word, piece.key, piece.size);
      if (used > 0 && used + bare > width) flush();
      if (bare <= width) {
        put(piece, word, full);
        continue;
      }
      // Longer than a whole line: cut it between letters, never before a joined mark.
      let part = "";
      let wide = 0;
      for (const cluster of clusters(word)) {
        const next = env.measurer.width(cluster, piece.key, piece.size);
        if (part !== "" && used + wide + next > width) {
          put(piece, part, wide);
          flush();
          part = "";
          wide = 0;
        }
        part += cluster;
        wide += next;
      }
      put(piece, part, wide);
    }
  }
  if (line.length > 0 || lines.length === 0) flush();
  return lines;
}

/** Letters with the marks that belong to them, so a break never lands inside one. */
export function clusters(word: string): string[] {
  const out: string[] = [];
  for (const char of word) {
    const last = out.at(-1);
    const before = last?.codePointAt(last.length - 1);
    if (last && (/\p{M}/u.test(char) || joins(char.codePointAt(0) ?? 0) || before === 0x94d))
      out[out.length - 1] = last + char;
    else out.push(char);
  }
  return out;
}

/** One line of pieces from (x, y) of the page, along a baseline turned by `angle`. */
export function drawPieces(
  line: readonly Piece[],
  x: number,
  y: number,
  scale: number,
  angle: number,
  marks: Mark[],
): void {
  const [cos, sin] = [Math.cos((angle * Math.PI) / 180), Math.sin((angle * Math.PI) / 180)];
  let along = 0;
  /** The page point `along` the baseline and `up` from it. */
  const point = (forward: number, up: number) => ({
    x: x + forward * cos - up * sin,
    y: y - forward * sin - up * cos,
  });
  for (const piece of line) {
    const size = piece.size * scale;
    const wide = piece.width * scale;
    if (piece.text.trim() !== "")
      marks.push({
        kind: "text",
        ...point(along, 0),
        text: piece.text,
        font: piece.key,
        size,
        color: piece.color,
        skew: piece.skew,
        actualText: piece.shaped,
        angle,
      });
    for (const up of [
      ...(piece.underline ? [-0.12 * size] : []),
      ...(piece.strike ? [0.28 * size] : []),
    ]) {
      const from = point(along, up);
      const to = point(along + wide, up);
      marks.push({
        kind: "line",
        x1: from.x,
        y1: from.y,
        x2: to.x,
        y2: to.y,
        width: Math.max(0.3, size * 0.055),
        color: piece.color,
        dash: "solid",
      });
    }
    along += wide;
  }
}
