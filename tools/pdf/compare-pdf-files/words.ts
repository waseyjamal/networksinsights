// The words of a PDF and what changed between two lists of them, for "Compare Two PDFs". PDF.js gives
// text in pieces with places; this file turns them into words with boxes, joins what a PDF splits
// (a word in two pieces, a word cut at the end of a line), leaves out headers and page numbers that
// repeat, and matches the two lists in order, so text that only moved to another page or line is
// not a change. Pure: no DOM, no network.

import { matchAll } from "@networksinsights/tool-sdk/diff";

/** A box as fractions of its page, from the top left. */
export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** One piece of text as PDF.js gives it, placed on a page of `width` by `height` points. */
export interface TextPiece {
  text: string;
  /** Where its baseline starts, in points from the top left. */
  x: number;
  y: number;
  /** The direction it runs in, a unit vector: (1, 0) is left to right. */
  dx: number;
  dy: number;
  length: number;
  size: number;
}

export interface PageText {
  width: number;
  height: number;
  pieces: TextPiece[];
}

export interface PlacedBox extends Box {
  page: number;
}

export interface Word {
  text: string;
  /** One box, or two for a word cut at the end of a line. */
  boxes: PlacedBox[];
  /** The word with its hyphen, when it was cut there. */
  cut?: string;
}

// ---- Words ------------------------------------------------------------------------------------

/** Rough widths of letters, to place a word inside a longer piece of text. */
function letterWidth(char: string): number {
  if (/[ijl.,:;'|!]/.test(char)) return 0.26;
  if (/[ftr()\s[\]-]/.test(char)) return 0.33;
  if (/[mwMW@%]/.test(char)) return 0.86;
  return /[A-Z&]/.test(char) ? 0.68 : 0.54;
}

function boxOf(piece: TextPiece, from: number, to: number, page: PageText): Box {
  const { x, y, dx, dy, size } = piece;
  // Up from the baseline is the direction turned a quarter; a line reaches 0.8 up and 0.22 down.
  const corners = [from, to].flatMap((along) =>
    [0.8, -0.22].map((up) => [x + dx * along + dy * size * up, y + dy * along - dx * size * up]),
  );
  const xs = corners.map(([cx = 0]) => cx);
  const ys = corners.map(([, cy = 0]) => cy);
  const clamp = (value: number) => Math.min(1, Math.max(0, value));
  const left = clamp(Math.min(...xs) / page.width);
  const top = clamp(Math.min(...ys) / page.height);
  return {
    x: left,
    y: top,
    width: clamp(Math.max(...xs) / page.width) - left,
    height: clamp(Math.max(...ys) / page.height) - top,
  };
}

/** The same letters however a font wrote them: ligatures taken apart, straight quotes. */
function plain(text: string): string {
  return text
    .normalize("NFKC")
    .replace(/[\u2018\u2019\u201b]/g, "'")
    .replace(/[\u201c\u201d\u201f]/g, '"')
    .replace(/[\u00ad\u200b-\u200d\ufeff]/g, "");
}

/** The words of every page, in the order the PDF holds them. */
export function wordsOf(pages: readonly PageText[]): Word[] {
  const words: Word[] = [];
  for (const [index, page] of pages.entries()) {
    /** The piece before, and whether a space ended it. */
    let last: TextPiece | null = null;
    let open = false;
    for (const piece of page.pieces) {
      const weights = [...piece.text].map(letterWidth);
      const total = weights.reduce((sum, weight) => sum + weight, 0) || 1;
      const scale = piece.length / total;
      const end = last && { x: last.x + last.dx * last.length, y: last.y + last.dy * last.length };
      // Close behind the last piece on the same line, with no space between: the same word goes on.
      const goesOn =
        open &&
        last !== null &&
        end !== null &&
        Math.hypot(piece.x - end.x, piece.y - end.y) < 0.17 * piece.size &&
        last.dx * piece.dx + last.dy * piece.dy > 0.99;
      let along = 0;
      let text = "";
      let from = 0;
      let first = true;
      const flush = () => {
        const shown = plain(text);
        if (shown !== "") {
          const box = { page: index + 1, ...boxOf(piece, from, along, page) };
          const before = words.at(-1);
          if (first && goesOn && before) {
            before.text += shown;
            if (before.cut) before.cut += shown;
            before.boxes = joinBoxes([...before.boxes, box]);
          } else words.push({ text: shown, boxes: [box] });
        }
        text = "";
        first = false;
      };
      for (const [at, char] of [...piece.text].entries()) {
        if (/\s/.test(char)) {
          if (text !== "") flush();
          first = false;
        } else {
          if (text === "") from = along;
          text += char;
        }
        along += (weights[at] ?? 0) * scale;
      }
      open = text !== "";
      if (open) flush();
      last = piece;
    }
  }
  return joinCutWords(words);
}

/** "agree-" at the end of a line and "ment" on the next one are one word. */
function joinCutWords(words: readonly Word[]): Word[] {
  const out: Word[] = [];
  for (const word of words) {
    const last = out.at(-1);
    const [a] = last?.boxes.slice(-1) ?? [];
    const [b] = word.boxes;
    if (
      last &&
      a &&
      b &&
      /\p{L}-$/u.test(last.text) &&
      /^\p{Ll}/u.test(word.text) &&
      (b.page > a.page || (b.y > a.y + a.height * 0.5 && b.x < a.x))
    ) {
      last.cut = last.text + word.text;
      last.text = last.text.slice(0, -1) + word.text;
      last.boxes.push(...word.boxes);
    } else out.push({ ...word, boxes: [...word.boxes] });
  }
  return out;
}

/** Boxes that follow each other on one line, as one box a line. */
export function joinBoxes(boxes: readonly PlacedBox[]): PlacedBox[] {
  const out: PlacedBox[] = [];
  for (const box of boxes) {
    const last = out.at(-1);
    const middle = box.y + box.height / 2;
    if (
      last &&
      last.page === box.page &&
      middle > last.y &&
      middle < last.y + last.height &&
      box.x >= last.x &&
      box.x - (last.x + last.width) < 0.04
    ) {
      const right = Math.max(last.x + last.width, box.x + box.width);
      const bottom = Math.max(last.y + last.height, box.y + box.height);
      last.y = Math.min(last.y, box.y);
      last.width = right - last.x;
      last.height = bottom - last.y;
    } else out.push({ ...box });
  }
  return out;
}

/** How far from the top and the bottom of a page a repeated line counts as a header or a footer. */
const EDGE = 0.13;

/** The words without the lines that stand in the same place of most pages, page numbers included. */
export function withoutRepeats(words: readonly Word[], pageCount: number): Word[] {
  if (pageCount < 2) return [...words];
  const lines = new Map<string, { page: number; key: string; words: Word[] }>();
  for (const word of words) {
    const [box] = word.boxes;
    if (!box) continue;
    const middle = box.y + box.height / 2;
    if (middle > EDGE && middle < 1 - EDGE) continue;
    const place = Math.round(middle * 100);
    const id = `${box.page}:${place}`;
    const line = lines.get(id) ?? { page: box.page, key: `${place}:`, words: [] };
    // Digits count as the same, so "Page 3 of 9" repeats "Page 2 of 9".
    line.key += ` ${word.text.replace(/\d+/g, "#")}`;
    line.words.push(word);
    lines.set(id, line);
  }
  const pages = new Map<string, number>();
  for (const { key } of lines.values()) pages.set(key, (pages.get(key) ?? 0) + 1);
  const needed = Math.max(2, Math.ceil(pageCount / 2));
  const dropped = new Set<Word>();
  for (const line of lines.values())
    if ((pages.get(line.key) ?? 0) >= needed) for (const word of line.words) dropped.add(word);
  return words.filter((word) => !dropped.has(word));
}

// ---- Changes ----------------------------------------------------------------------------------

export type ChangeKind = "added" | "removed" | "changed";

/** One change: some words in a row, with where they stand in each file. */
export interface Change {
  kind: ChangeKind;
  before: string;
  after: string;
  /** What to mark in the older and in the newer file. */
  left: PlacedBox[];
  right: PlacedBox[];
  /** The page to show in each file, also where there is nothing to mark. */
  leftPage: number;
  rightPage: number;
}

export interface WordChanges {
  changes: Change[];
  /** Words that are in both files. */
  same: number;
  /** The files differ so much that the search stopped early. */
  approximate: boolean;
}

/** Compares two lists of words. */
export function compareWords(left: readonly Word[], right: readonly Word[]): WordChanges {
  const known = (words: readonly Word[]) => new Set(words.map((word) => word.text));
  const inLeft = known(left);
  const inRight = known(right);
  const ids = new Map<string, number>();
  const idsOf = (words: readonly Word[], other: ReadonlySet<string>) =>
    words.map((word) => {
      // "well-" and "known": whether the hyphen belongs to the word, the other file knows best.
      const text = word.cut && other.has(word.cut) ? word.cut : word.text;
      const id = ids.get(text) ?? ids.size;
      ids.set(text, id);
      return id;
    });
  const matched = matchAll(idsOf(left, inRight), idsOf(right, inLeft));

  interface Run {
    a0: number;
    a1: number;
    b0: number;
    b1: number;
    /** Matched words in between, when two small changes were joined: they are not marked. */
    keptLeft: Set<number>;
    keptRight: Set<number>;
  }
  const runs: Run[] = [];
  let a = 0;
  let b = 0;
  for (let i = 0; i <= matched.a.length; i++) {
    const nextA = matched.a[i] ?? left.length;
    const nextB = matched.b[i] ?? right.length;
    if (nextA > a || nextB > b) {
      const last = runs.at(-1);
      const between = last ? left.slice(last.a1, a) : [];
      // "the 30 days" to "a 45 day": one small word kept between two changes reads as one change.
      const small = between.length === 1 && (between[0]?.text.length ?? 9) <= 3;
      if (last && small && last.a1 > last.a0 && last.b1 > last.b0 && nextA > a && nextB > b) {
        last.keptLeft.add(last.a1);
        last.keptRight.add(last.b1);
        last.a1 = nextA;
        last.b1 = nextB;
      } else
        runs.push({
          a0: a,
          a1: nextA,
          b0: b,
          b1: nextB,
          keptLeft: new Set(),
          keptRight: new Set(),
        });
    }
    a = nextA + 1;
    b = nextB + 1;
  }

  const textOf = (words: readonly Word[], from: number, to: number) =>
    words
      .slice(from, to)
      .map((word) => word.text)
      .join(" ");
  const marks = (words: readonly Word[], from: number, to: number, kept: ReadonlySet<number>) =>
    joinBoxes(words.slice(from, to).flatMap((word, at) => (kept.has(from + at) ? [] : word.boxes)));
  const pageAt = (words: readonly Word[], index: number) =>
    (words[index] ?? words.at(-1))?.boxes[0]?.page ?? 1;
  return {
    changes: runs.map((run) => ({
      kind: run.a1 === run.a0 ? "added" : run.b1 === run.b0 ? "removed" : "changed",
      before: textOf(left, run.a0, run.a1),
      after: textOf(right, run.b0, run.b1),
      left: marks(left, run.a0, run.a1, run.keptLeft),
      right: marks(right, run.b0, run.b1, run.keptRight),
      leftPage: pageAt(left, run.a1 > run.a0 ? run.a0 : Math.max(0, run.a0 - 1)),
      rightPage: pageAt(right, run.b1 > run.b0 ? run.b0 : Math.max(0, run.b0 - 1)),
    })),
    same: matched.a.length,
    approximate: matched.approximate,
  };
}
