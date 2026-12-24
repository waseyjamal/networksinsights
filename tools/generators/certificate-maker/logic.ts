import { safeFilename } from "@networksinsights/tool-sdk/download";
import { fillIn, type ListSheet } from "@networksinsights/tool-sdk/lists";
import type { FontKey } from "@networksinsights/tool-sdk/pdf-fonts";
import {
  type Box,
  cutPieces,
  drawPieces,
  lookOf,
  type Mark,
  type PdfPage,
  type Piece,
  type TextEnv,
  widthOf,
  wrapPieces,
} from "@networksinsights/tool-sdk/pdf-marks";
import { type Design, designMarks } from "./designs";

// The rules of "Bulk Certificate Maker" (ADR 0092): a certificate is a background with texts and
// pictures at places given as fractions of the page, and every row of the list fills in its own
// words. designs.ts draws the backgrounds. Pure: no DOM, no network, no top-level statements.

export * from "./designs";

export const LIMITS = {
  /** Certificates at a time. */
  maxPeople: 500,
  /** 25 MB a picture. */
  maxPictureBytes: 25 * 1024 * 1024,
  /** All files together: more would risk the browser tab. */
  maxOutputBytes: 400 * 1024 * 1024,
  maxTexts: 20,
} as const;

export const MESSAGES = {
  failed: "The certificates could not be made. Try again, or make fewer at a time.",
  nothing: "Add at least one name.",
  damaged: "This file could not be read. Try another one.",
  notAPicture: "Choose a JPG, PNG or WebP picture.",
  pictureTooLarge: "This picture is larger than 25 MB.",
  badPicture: "This picture could not be read. Save it again as JPG or PNG and try once more.",
  tooMuch:
    "These certificates would be more than 400 MB together. Use a smaller picture or make fewer at a time.",
} as const;

export const PAGES = {
  "a4-landscape": { label: "A4, wide", width: 841.89, height: 595.28 },
  "a4-portrait": { label: "A4, tall", width: 595.28, height: 841.89 },
  "letter-landscape": { label: "US Letter, wide", width: 792, height: 612 },
  "letter-portrait": { label: "US Letter, tall", width: 612, height: 792 },
} as const;
export type PageId = keyof typeof PAGES;

export const FACES = {
  serif: "With serifs",
  sans: "Plain",
  script: "Flowing hand",
} as const;
export type Face = keyof typeof FACES;

export const ALIGNS = { left: "Left", center: "Middle", right: "Right" } as const;
export type Align = keyof typeof ALIGNS;

export interface TextItem {
  id: string;
  kind: "text";
  text: string;
  /** Fractions of the page, from its top left corner. */
  x: number;
  y: number;
  width: number;
  /** Points. */
  size: number;
  face: Face;
  bold: boolean;
  color: string;
  align: Align;
  /** Kept on one line: a long name gets smaller letters instead of a second line. */
  oneLine: boolean;
  /** A line above the text, to sign or write on. */
  rule: boolean;
}

export type PictureId = "background" | "logo" | "signature";

export interface PictureItem {
  id: string;
  kind: "picture";
  picture: Exclude<PictureId, "background">;
  x: number;
  y: number;
  width: number;
  /** Width divided by height. */
  aspect: number;
}

export type Item = TextItem | PictureItem;

export interface Certificate {
  page: PageId;
  design: Design | "own";
  color: string;
  /** The shape of the visitor's own background, when it is used. */
  background: { width: number; height: number } | null;
  items: Item[];
}

/** The texts a new certificate starts with. */
export function firstItems(color: string): TextItem[] {
  const text = (id: string, words: string, change: Partial<TextItem>): TextItem => ({
    id,
    kind: "text",
    text: words,
    x: 0.15,
    y: 0.2,
    width: 0.7,
    size: 14,
    face: "serif",
    bold: false,
    color: "333333",
    align: "center",
    oneLine: false,
    rule: false,
    ...change,
  });
  return [
    text("title", "Certificate of Achievement", { y: 0.17, size: 36, bold: true, color }),
    text("intro", "This certificate is presented to", { y: 0.325 }),
    text("name", "{Name}", { y: 0.385, size: 46, face: "script", color, oneLine: true }),
    text("reason", "for good work and steady effort throughout the year.", {
      x: 0.2,
      y: 0.56,
      width: 0.6,
    }),
    text("date", "Date", { x: 0.13, y: 0.79, width: 0.22, size: 11, rule: true }),
    text("signature-line", "Signature", { x: 0.65, y: 0.79, width: 0.22, size: 11, rule: true }),
  ];
}

// ---- The list -----------------------------------------------------------------------------------

/** The column that most likely holds the names of the people. */
export function nameColumn(names: readonly string[]): number {
  const best = names.findIndex((name) => /^(?:full |student )?name$|^नाम$/i.test(name));
  const any = names.findIndex((name) => /name|नाम/i.test(name));
  return Math.max(0, best >= 0 ? best : any);
}

/** The columns a text can use: those of the list, and {Name} for the column of the names. */
export function withName(
  names: readonly string[],
  column: number,
): { names: string[]; row: (row: readonly string[]) => string[] } {
  const has = names.some((name) => name.toLowerCase() === "name");
  return has
    ? { names: [...names], row: (row) => [...row] }
    : { names: [...names, "Name"], row: (row) => [...row, row[column] ?? ""] };
}

/** "007 Asha Rao.pdf": the number keeps the order of the list and makes every name different. */
export function fileName(index: number, count: number, name: string): string {
  const number = String(index + 1).padStart(String(count).length, "0");
  const text = `${number} ${name.slice(0, 80)}`.trim();
  // The extension is part of the text: safeFilename would read the end of "Dr. Rao" as one.
  return safeFilename(`${text}.pdf`);
}

// ---- Layout -------------------------------------------------------------------------------------

/** A name is never set smaller than this part of its size. */
const SMALLEST = 0.4;
const LINE = 1.25;
const LINE_DEVANAGARI = 1.45;

const fontOf = (item: TextItem): FontKey =>
  item.face === "script" ? "script" : item.bold ? `${item.face}-bold` : item.face;

export interface Laid {
  page: PdfPage;
  /** The box of every item, as fractions of the page. */
  boxes: Record<string, Box>;
  /** What is wrong with this person's certificate, or null. */
  problem: string | null;
  /** True when a text kept on one line has smaller letters than chosen. */
  smaller: boolean;
}

/** Lines of a text at its size, or on one line at the size that fits; null when it is too long. */
function setText(item: TextItem, words: string, room: number, env: TextEnv) {
  const plain = words.replace(/\s*\n\s*/g, "\n").trim();
  let key = fontOf(item);
  // A flowing hand with one plain letter in the middle looks broken: then all of it is set in italics.
  if (
    key === "script" &&
    [...plain].some((char) => {
      const code = char.codePointAt(0) ?? 0;
      return code > 32 && !(code >= 0x900 && code < 0x980) && !env.measurer.has(code, "script");
    })
  )
    key = "serif-italic";
  const bold = item.bold && item.face !== "script";
  const cut = (text: string, size: number) =>
    cutPieces(text, lookOf(key, size, item.color, bold), env);
  if (item.oneLine) {
    const flat = plain.replace(/\n/g, " ");
    const natural = widthOf(cut(flat, item.size));
    const size = natural > room ? Math.floor(((item.size * room) / natural) * 20) / 20 : item.size;
    if (size < item.size * SMALLEST) return null;
    return { lines: [cut(flat, size)], size };
  }
  const lines = plain.split("\n").flatMap((line) => wrapPieces(cut(line, item.size), room, env));
  return { lines, size: item.size };
}

/** One person's certificate. */
export function layCertificate(
  certificate: Certificate,
  names: readonly string[],
  row: readonly string[],
  measurer: TextEnv["measurer"],
): Laid {
  const { width, height } = PAGES[certificate.page];
  const marks: Mark[] = [];
  const boxes: Record<string, Box> = {};
  let problem: string | null = null;
  let smaller = false;
  if (certificate.design !== "own")
    marks.push(...designMarks(certificate.design, certificate.color, width, height));
  else if (certificate.background) {
    // The whole picture, as large as the page lets it be.
    const { width: w, height: h } = certificate.background;
    const scale = Math.min(width / w, height / h);
    marks.push({
      kind: "image",
      path: "background",
      x: (width - w * scale) / 2,
      y: (height - h * scale) / 2,
      width: w * scale,
      height: h * scale,
    });
  }
  for (const item of certificate.items) {
    const left = item.x * width;
    const top = item.y * height;
    const room = item.width * width;
    if (item.kind === "picture") {
      const high = room / item.aspect;
      boxes[item.id] = { x: item.x, y: item.y, width: item.width, height: high / height };
      marks.push({ kind: "image", path: item.picture, x: left, y: top, width: room, height: high });
      continue;
    }
    const env: TextEnv = { measurer, tally: { missing: {} } };
    const words = fillIn(item.text, names, row);
    const set = setText(item, words, room, env);
    const missing = Object.keys(env.tally.missing);
    if (missing.length > 0)
      problem ??= `It has ${missing.join(" and ")} letters, which this page cannot print.`;
    if (!set) {
      problem ??= `“${words.slice(0, 40)}…” is too long for its line.`;
      boxes[item.id] = { x: item.x, y: item.y, width: item.width, height: item.size / height };
      continue;
    }
    if (set.size < item.size) smaller = true;
    const hindi = set.lines.some((line) => line.some((piece: Piece) => piece.shaped));
    const leading = item.size * (hindi ? LINE_DEVANAGARI : LINE);
    const ruled = item.rule ? 4 : 0;
    const high = Math.max(1, set.lines.length) * leading + ruled;
    boxes[item.id] = { x: item.x, y: item.y, width: item.width, height: high / height };
    if (top + high > height + 1) problem ??= `“${words.slice(0, 40)}” runs off the page.`;
    if (item.rule)
      marks.push({
        kind: "line",
        x1: left,
        y1: top,
        x2: left + room,
        y2: top,
        width: 0.8,
        color: item.color,
        dash: "solid",
      });
    set.lines.forEach((line, index) => {
      const spare = room - widthOf(line);
      const x = left + (item.align === "left" ? 0 : item.align === "right" ? spare : spare / 2);
      const middle = top + ruled + (index + 0.5) * leading;
      drawPieces(line, x, middle + set.size * 0.33, 1, 0, marks);
    });
  }
  return { page: { width, height, marks }, boxes, problem, smaller };
}

// ---- Jobs ---------------------------------------------------------------------------------------

export interface CertificateJob {
  certificate: Certificate;
  /** The columns, {Name} included, and the rows to match. */
  names: string[];
  rows: string[][];
  /** The column with the names of the people. */
  column: number;
  pictures: Partial<Record<PictureId, File>>;
}

export interface Problem {
  row: number;
  name: string;
  error: string;
}

export type Job =
  | { kind: "open"; file: File }
  | { kind: "measure"; file: File }
  | { kind: "preview"; job: CertificateJob; index: number }
  | { kind: "make"; job: CertificateJob; output: "pdf" | "zip" };

export type JobResult =
  | { kind: "open"; sheets: ListSheet[] }
  | { kind: "measure"; width: number; height: number }
  | {
      kind: "preview";
      picture: Blob | null;
      boxes: Record<string, Box>;
      problems: Problem[];
      smaller: number;
    }
  | { kind: "make"; bytes: Uint8Array<ArrayBuffer>; name: string; count: number };

/** What is wrong with a picture before it is read, or null. */
export function checkPicture(file: { name: string; size: number; type: string }): string | null {
  if (!/^image\/(?:jpeg|png|webp)$/.test(file.type) && !/\.(?:jpe?g|png|webp)$/i.test(file.name))
    return MESSAGES.notAPicture;
  return file.size > LIMITS.maxPictureBytes ? MESSAGES.pictureTooLarge : null;
}
