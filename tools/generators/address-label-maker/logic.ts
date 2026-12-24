import {
  type Nudge,
  POINTS_PER_MM,
  perSheet,
  placeOf,
  type SheetLayout,
  sheetSize,
} from "@networksinsights/tool-sdk/label-sheets";
import {
  type ListSheet,
  pastedBlocks,
  pastedList,
  tidyRows,
} from "@networksinsights/tool-sdk/lists";
import type { FontKey } from "@networksinsights/tool-sdk/pdf-fonts";
import {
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

// The rules of "Address Label Maker" (ADR 0092): pasted addresses, the lines of a label made from the
// columns of a list, and labels whose text always fits or is named as not fitting. Pure: no DOM, no
// network, no top-level statements.

export const LIMITS = {
  /** Addresses at a time. */
  maxAddresses: 5000,
  /** Labels at a time, copies counted. */
  maxLabels: 5000,
} as const;

export const MESSAGES = {
  failed: "The labels could not be made. Try again, or make fewer at a time.",
  nothing: "There is no address to print yet.",
  damaged: "This file could not be read. Try another one.",
} as const;

// ---- The list -----------------------------------------------------------------------------------

/**
 * Pasted addresses as rows. Tabs come from a spreadsheet and mean columns; an empty line parts one
 * address from the next; and lines that each hold two commas or more are one address a line.
 */
export function pastedAddresses(text: string): string[][] {
  if (text.includes("\t")) return pastedList(text);
  const blocks = pastedBlocks(text);
  const only = blocks[0];
  if (blocks.length === 1 && only && only.length > 1) {
    const parts = only.map((line) => line.split(/\s*,\s*/).filter((part) => part !== ""));
    if (parts.every((part) => part.length >= 3)) return tidyRows(parts);
  }
  return tidyRows(blocks);
}

type Kind = "place" | "code" | "skip" | "line";

/** What a column of a list is, by its name. */
function kindOf(name: string): Kind {
  const plain = name
    .toLowerCase()
    .replace(/[_.\s-]+/g, " ")
    .trim();
  if (/^(?:pin|zip|post(?:al)?)(?: ?code)?$|^पिन(?: ?कोड)?$/.test(plain)) return "code";
  if (/^(?:city|town|village|district|state|province|county|शहर|जिला|राज्य)$/.test(plain))
    return "place";
  if (
    /^(?:s ?no|sr ?no|sl ?no|no|id|#|serial.*|e ?mail.*|mail id|amount|total|price|qty|quantity|order.*|date|gst.*|notes?|remarks?)$/.test(
      plain,
    )
  )
    return "skip";
  return "line";
}

/**
 * The lines of a label for a list: a line for each column, but the city, the state and the code on
 * one, and columns that belong on no envelope left out.
 */
export function firstTemplate(names: readonly string[]): string {
  const lines: string[] = [];
  let last: Kind = "line";
  for (const name of names) {
    const kind = kindOf(name);
    if (kind === "skip") continue;
    const joined = last !== "line" && kind !== "line";
    if (joined) lines[lines.length - 1] += `${kind === "code" ? " " : ", "}{${name}}`;
    else lines.push(`{${name}}`);
    last = kind;
  }
  return lines.join("\n");
}

/**
 * One label's lines. An empty column takes the words and signs before it along, so a missing state
 * leaves "Pune 411001" and a missing phone number leaves no "Phone:"; a line with nothing in it goes.
 */
export function labelLines(
  template: string,
  names: readonly string[],
  row: readonly string[],
): string[] {
  const cells = new Map(names.map((name, index) => [name.toLowerCase(), row[index] ?? ""]));
  return template.split("\n").flatMap((line) => {
    // Words and column names take turns: "{City}, {State}" → "", City, ", ", State, "".
    const parts = line.split(/\{([^{}]+)\}/);
    let text = "";
    let filled = parts.length === 1;
    let afterGap = false;
    for (let at = 0; at < parts.length; at += 2) {
      const words = parts[at] ?? "";
      const name = parts[at + 1];
      const signs = /^[\s,;:.·|/–-]*$/.test(words);
      if (typeof name === "undefined") {
        if (!(afterGap && signs)) text += words;
        break;
      }
      const value = cells.get(name.trim().toLowerCase()) ?? `{${name}}`;
      if (value === "") {
        afterGap = true;
        continue;
      }
      // Nothing stands before the first filled column but words of the visitor's own.
      if (!(afterGap && signs && !filled)) text += words;
      text += value;
      filled = true;
      afterGap = false;
    }
    const clean = text.replace(/\s+/g, " ").trim();
    return filled && clean !== "" ? [clean] : [];
  });
}

// ---- Labels -------------------------------------------------------------------------------------

export const FONTS = ["sans", "serif"] as const;
export const ALIGNS = ["left", "center"] as const;

export interface Style {
  font: (typeof FONTS)[number];
  /** The size tried first, in points; an address that does not fit gets smaller letters. */
  size: number;
  align: (typeof ALIGNS)[number];
  /** The first line, mostly the name, in bold. */
  bold: boolean;
}

export const SIZES = [8, 9, 10, 11, 12, 14, 16, 18, 24] as const;
/** Nothing is printed smaller than this: a sorting machine and a postman have to read it. */
export const SMALLEST = 6;

export interface LabelJob {
  template: string;
  names: string[];
  rows: string[][];
  style: Style;
  sheet: SheetLayout;
  start: number;
  nudge: Nudge;
  copies: number;
}

export interface LabelProblem {
  /** The place in the list, from 1. */
  row: number;
  address: string;
  error: string;
}

export interface LabelPages {
  pages: PdfPage[];
  labels: number;
  /** Addresses set in smaller letters than chosen, so that they fit. */
  smaller: number;
  problems: LabelProblem[];
}

/** The room left free at the edges of a label, in millimetres: 3, or less on a small one. */
const padOf = (sheet: SheetLayout) => Math.min(3, sheet.width / 14, sheet.height / 10);

/** Lines of Hindi need more room than lines of Latin letters. */
const LINE = 1.22;
const LINE_DEVANAGARI = 1.4;

interface SetLabel {
  lines: Piece[][];
  size: number;
  leading: number;
}

/** The lines of an address at the largest size that fits its label, or what is wrong. */
export function setLabel(
  lines: readonly string[],
  style: Style,
  room: { width: number; height: number },
  measurer: TextEnv["measurer"],
): SetLabel | string {
  const base: FontKey = style.font;
  const bold: FontKey = `${style.font}-bold`;
  const missing: Record<string, number> = {};
  const env: TextEnv = { measurer, tally: { missing } };
  for (let size = style.size; size >= SMALLEST; size -= 0.5) {
    const set = lines.flatMap((line, index) => {
      const heavy = style.bold && index === 0;
      const look = lookOf(heavy ? bold : base, size, "000000", heavy);
      return wrapPieces(cutPieces(line, look, env), room.width, env);
    });
    const scripts = Object.keys(missing);
    if (scripts.length > 0)
      return `It has ${scripts.join(" and ")} letters, which this page cannot print.`;
    const hindi = set.some((line) => line.some((piece) => piece.shaped));
    const leading = size * (hindi ? LINE_DEVANAGARI : LINE);
    if (set.length * leading <= room.height) return { lines: set, size, leading };
  }
  return `It is too long for this label, even in letters of ${SMALLEST} points.`;
}

/** Lays the addresses of a list out on label sheets, `copies` of each. */
export function layOutLabels(job: LabelJob, measurer: TextEnv["measurer"]): LabelPages {
  const { template, names, rows, style, sheet, start, nudge, copies } = job;
  const { width, height } = sheetSize(sheet);
  const pad = padOf(sheet) * POINTS_PER_MM;
  const room = {
    width: sheet.width * POINTS_PER_MM - 2 * pad,
    height: sheet.height * POINTS_PER_MM - 2 * pad,
  };
  const pages: PdfPage[] = [];
  const problems: LabelProblem[] = [];
  let labels = 0;
  let smaller = 0;
  for (const [index, row] of rows.entries()) {
    const lines = labelLines(template, names, row);
    if (lines.length === 0) continue;
    const set = setLabel(lines, style, room, measurer);
    if (typeof set === "string") {
      problems.push({ row: index + 1, address: lines.join(", "), error: set });
      continue;
    }
    if (set.size < style.size) smaller++;
    for (let copy = 0; copy < copies; copy++) {
      const place = placeOf(sheet, labels, start, nudge);
      labels++;
      while (pages.length <= place.page) pages.push({ width, height, marks: [] });
      const marks: Mark[] = pages[place.page]?.marks ?? [];
      const top = place.y + (place.height - set.lines.length * set.leading) / 2;
      set.lines.forEach((line, at) => {
        const x =
          style.align === "center" ? place.x + (place.width - widthOf(line)) / 2 : place.x + pad;
        // The baseline: the letters stand in the middle of their line.
        drawPieces(
          line,
          x,
          top + at * set.leading + set.leading / 2 + set.size * 0.35,
          1,
          0,
          marks,
        );
      });
    }
  }
  return { pages, labels, smaller, problems };
}

/** How many labels of one address fill the sheet from the first free label. */
export const restOfSheet = (sheet: SheetLayout, start: number) => perSheet(sheet) - start + 1;

// ---- Jobs ---------------------------------------------------------------------------------------

export type Job =
  | { kind: "open"; file: File }
  | { kind: "labels" | "preview"; job: LabelJob }
  | { kind: "test"; sheet: SheetLayout; nudge: Nudge };

export type JobResult =
  | { kind: "open"; sheets: ListSheet[] }
  | {
      kind: "labels";
      bytes: Uint8Array<ArrayBuffer>;
      labels: number;
      sheets: number;
      smaller: number;
      problems: LabelProblem[];
    }
  | {
      kind: "preview";
      picture: Blob | null;
      labels: number;
      sheets: number;
      smaller: number;
      problems: LabelProblem[];
    }
  | { kind: "test"; bytes: Uint8Array<ArrayBuffer> };
