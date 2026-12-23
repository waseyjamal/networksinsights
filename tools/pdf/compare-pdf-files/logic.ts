// Pure logic of "Compare Two PDFs": the file rules, how a comparison is put together from the words
// (words.ts) and the looks (looks.ts) of the pages, and what the page says about it. worker.ts reads
// and draws the PDFs with PDF.js and writes the marked copies with pdf-lib (ADR 0057). No DOM, no
// network, no top-level statements.

import type { Box, Change, PageText, PlacedBox, WordChanges } from "./words";
import { compareWords, withoutRepeats, wordsOf } from "./words";

export { compareLooks, type Grey, type LookChanges } from "./looks";
export {
  type Box,
  type Change,
  type ChangeKind,
  compareWords,
  joinBoxes,
  type PageText,
  type PlacedBox,
  type TextPiece,
  type Word,
  withoutRepeats,
  wordsOf,
} from "./words";

export const LIMITS = {
  /** 50 MB a PDF. */
  maxInputBytes: 50 * 1024 * 1024,
  maxFiles: 2,
  /** Pages of one PDF. */
  maxPages: 1000,
  /** Pages compared by their looks: each is drawn twice. */
  maxLooks: 100,
} as const;

/** PDF.js's data files, served from this site (ADR 0057). Keep the version in step with pdfjs-dist. */
export const PDFJS_ASSETS = "/vendor/pdfjs/6.3.289/";

/** The longer side of a page picture on the page, and of the grey pages compared by looks. */
export const PREVIEW_SIDE = 1400;
export const LOOKS_SIDE = 1100;

/** How many changes the page steps through, and how many its table lists. */
export const MAX_CHANGES = 2000;
export const LISTED = 100;

/** How the pages are compared: by their words where they have any, or all by their looks. */
export type Method = "auto" | "looks";

/** Kept for the manifest's input schema. */
export interface Input {
  method: Method;
  skipRepeats: boolean;
}

export type Side = "left" | "right";

/** A chosen file, with a number of its own so the worker can keep it open. */
export interface Source {
  id: number;
  file: File;
}

export interface Pair {
  left: Source;
  right: Source;
}

export type Job =
  | { kind: "open"; source: Source }
  | ({ kind: "compare"; options: Input } & Pair)
  | { kind: "page"; source: Source; page: number }
  | { kind: "mark"; source: Source; marks: Mark[] };

export type JobResult =
  | { kind: "open"; pages: number; words: number }
  | { kind: "compare"; comparison: Comparison }
  | { kind: "page"; picture: Blob; aspectRatio: number }
  | { kind: "mark"; bytes: Uint8Array<ArrayBuffer> };

export interface Mark extends PlacedBox {
  tone: Change["kind"];
}

export interface Comparison {
  changes: Change[];
  /** How many changes there are, when there are more than are kept. */
  total: number;
  counts: Record<Change["kind"], number>;
  /** Words in both files. */
  same: number;
  approximate: boolean;
  /** Pages compared by their looks, by their number. */
  looked: number[];
  /** Pages with no words that were not compared, because there are too many. */
  unlooked: number;
}

export const MESSAGES = {
  notAPdf: "This file is not a PDF.",
  tooLarge: (limit: string) => `This file is larger than ${limit}.`,
  unreadable: "This PDF could not be read. It may be damaged or not a real PDF.",
  locked:
    "This PDF asks for a password. Remove it with the Unlock PDF tool first, then compare the copy.",
  tooManyPages: `This PDF has more than ${LIMITS.maxPages.toLocaleString("en")} pages.`,
  noCopy:
    "A marked copy cannot be made of this PDF, because it is protected against changes. Unlock PDF can remove that with the owner's password.",
  renderFailed: "A page could not be drawn.",
  failed: "The PDFs could not be compared.",
} as const;

export function isPdf(file: { name: string; type: string }): boolean {
  if (file.type === "application/pdf") return true;
  return file.type === "" && /\.pdf$/i.test(file.name);
}

export function checkFile(file: { name: string; type: string; size: number }): string | null {
  if (!isPdf(file)) return MESSAGES.notAPdf;
  if (file.size > LIMITS.maxInputBytes) return MESSAGES.tooLarge(formatSize(LIMITS.maxInputBytes));
  return null;
}

/** Bytes as the page shows them: "12.5 MB", "980 KB". */
export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} ${bytes === 1 ? "byte" : "bytes"}`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb < 10 ? kb.toFixed(1) : Math.round(kb)} KB`;
  const mb = kb / 1024;
  return `${mb < 10 ? mb.toFixed(1) : Math.round(mb)} MB`;
}

const hasWords = (page: PageText | undefined) =>
  !!page && page.pieces.some((piece) => piece.text.trim() !== "");

/**
 * Which pages to compare by their looks: those that have no words in either file, one with the
 * other of the same number; every page when the visitor asks for looks.
 */
export function pagesToLook(
  left: readonly PageText[],
  right: readonly PageText[],
  method: Method,
): number[] {
  const pages: number[] = [];
  for (let page = 1; page <= Math.min(left.length, right.length); page++)
    if (method === "looks" || (!hasWords(left[page - 1]) && !hasWords(right[page - 1])))
      pages.push(page);
  return pages;
}

/** The changes in the words of two PDFs. */
export function compareTexts(
  left: readonly PageText[],
  right: readonly PageText[],
  options: Input,
): WordChanges {
  const words = (pages: readonly PageText[]) => {
    const all = wordsOf(pages);
    return options.skipRepeats ? withoutRepeats(all, pages.length) : all;
  };
  return compareWords(words(left), words(right));
}

/** A change that has no words: a place on a page that looks different. */
export function lookChange(page: number, left: readonly Box[], right: readonly Box[]): Change {
  const placed = (box: Box): PlacedBox => ({ page, ...box });
  return {
    kind: "changed",
    before: "",
    after: "",
    left: left.map(placed),
    right: right.map(placed),
    leftPage: page,
    rightPage: page,
  };
}

/** A page one file has and the other has not, when pages are compared by their looks. */
export function extraPages(left: number, right: number): Change[] {
  const changes: Change[] = [];
  for (let page = Math.min(left, right) + 1; page <= Math.max(left, right); page++) {
    const added = page > left;
    const whole = [{ page, x: 0, y: 0, width: 1, height: 1 }];
    changes.push({
      kind: added ? "added" : "removed",
      before: added ? "" : `Page ${page}`,
      after: added ? `Page ${page}` : "",
      left: added ? [] : whole,
      right: added ? whole : [],
      leftPage: Math.min(page, left),
      rightPage: Math.min(page, right),
    });
  }
  return changes;
}

/** All changes in the order of the pages, counted. */
export function gather(
  words: WordChanges,
  looks: readonly Change[],
  looked: number[],
  unlooked: number,
): Comparison {
  const changes = [...words.changes, ...looks].sort(
    (a, b) => a.rightPage - b.rightPage || a.leftPage - b.leftPage,
  );
  const counts = { added: 0, removed: 0, changed: 0 };
  for (const change of changes) counts[change.kind]++;
  return {
    changes: changes.slice(0, MAX_CHANGES),
    total: changes.length,
    counts,
    same: words.same,
    approximate: words.approximate,
    looked,
    unlooked,
  };
}

/** Everything to mark in one file. */
export function marksOf(changes: readonly Change[], side: Side): Mark[] {
  return changes.flatMap((change) => change[side].map((box) => ({ ...box, tone: change.kind })));
}

export const KIND_NAMES: Record<Change["kind"], string> = {
  added: "Added",
  removed: "Removed",
  changed: "Changed",
};

/** What a side of a change says when it has no words of its own. */
export function describe(change: Change, side: Side): string {
  const text = side === "left" ? change.before : change.after;
  if (text !== "") return text;
  if (change.kind === "changed") return "Looks different here";
  return "Nothing";
}

/** `contract-v2.pdf` becomes `contract-v2-marked.pdf`. */
export function outputName(name: string): string {
  return `${name.replace(/\.pdf$/i, "").trim() || "document"}-marked.pdf`;
}
