// Pure logic of "PDF to PowerPoint" (ADR 0094). A page becomes a slide in two layers: a picture of
// everything but the text, and the text in boxes that can be edited. This file decides which pieces of
// text become boxes, reads their colour from the page, joins lines into boxes and keeps the rest of the
// page in the picture; pptx.ts writes the file. No DOM, no network, no top-level statements.

import { allPages, parsePageList } from "@networksinsights/tool-sdk/page-list";
import {
  type FontInfo,
  familyOf,
  groupLines,
  isBold,
  isItalic,
  segments,
  type TextPiece,
} from "@networksinsights/tool-sdk/pdf-lines";

export type { FontInfo, TextPiece } from "@networksinsights/tool-sdk/pdf-lines";

export const LIMITS = {
  maxInputBytes: 100 * 1024 * 1024,
  maxFiles: 1,
  maxPages: 200,
  /** The longest side of a page picture, in pixels. */
  maxSide: 2400,
} as const;

export type Mode = "editable" | "pictures";
export type Which = "all" | "chosen";

export interface Stats {
  slides: number;
  boxes: number;
  /** Pages with no text to edit, only a picture. */
  pictureOnly: number;
  /** Slides where words stay in the picture because the PDF does not hold their letters in order. */
  unsure: number;
}

export type Job =
  | { kind: "count"; file: Blob }
  | { kind: "convert"; file: Blob; pages: number[]; mode: Mode; title: string };
export type JobResult =
  | { kind: "count"; pages: number }
  | { kind: "convert"; bytes: Uint8Array<ArrayBuffer>; stats: Stats };

export const MESSAGES = {
  notAPdf: "This file is not a PDF.",
  tooLarge: (limit: string) => `This file is larger than ${limit}.`,
  encrypted: "This PDF is locked with a password. Remove it first with Unlock PDF.",
  unreadable: "This PDF could not be read. It may be damaged or not a real PDF.",
  noPages: "This PDF has no pages.",
  noCanvas:
    "This browser cannot draw pages in the background, which this tool needs. Use a current version of Chrome, Edge, Firefox or Safari.",
  failed: "This PDF could not be converted.",
  tooBig: "There is not enough memory in this browser tab for so many slides. Choose fewer pages.",
  pictureOnly: (pages: number, total: number) =>
    pages === total
      ? "These pages have no text to edit: they were probably scanned. Each slide is a picture of its page."
      : `${pages} of the ${total} slides ${pages === 1 ? "has" : "have"} no text to edit, only a picture of the page.`,
  unsure: (slides: number) =>
    `On ${slides === 1 ? "one slide" : `${slides} slides`} some words cannot be edited: the PDF does not hold their letters in the right order, as is common with Hindi. They look as they did, but stay in the picture.`,
} as const;

export function checkFile(file: { name: string; type: string; size: number }): string | null {
  const isPdf = file.type === "application/pdf" || (file.type === "" && /\.pdf$/i.test(file.name));
  if (!isPdf) return MESSAGES.notAPdf;
  if (file.size > LIMITS.maxInputBytes) return MESSAGES.tooLarge(formatSize(LIMITS.maxInputBytes));
  return null;
}

export const pagesForRun = (which: Which, text: string, pages: number) =>
  which === "chosen"
    ? parsePageList(text, pages, LIMITS.maxPages)
    : allPages(pages, LIMITS.maxPages);

// ---------------------------------------------------------------------------------------------
// The pieces of text of a page

export type Matrix = [number, number, number, number, number, number];

/** A piece of text where the page shows it, turned by `angle` degrees clockwise around its start. */
export interface Piece extends TextPiece {
  angle: number;
  /** Written from right to left, as Arabic and Hebrew are. */
  rtl: boolean;
  /** RRGGBB, once it has been read from the page. */
  color: string;
}

/**
 * A piece PDF.js found, from its matrix on the page as shown (y going down). Null when it cannot be a
 * text box: mirrored, slanted or squeezed far, too small to read, or signs only its own font can draw.
 */
export function pieceOf(
  item: { text: string; width: number; matrix: Matrix; rtl: boolean; vertical: boolean },
  font: FontInfo,
): Piece | null {
  const { text, width, matrix, rtl, vertical } = item;
  const [a, b, c, d, x, y] = matrix;
  const along = Math.hypot(a, b);
  const size = Math.hypot(c, d);
  if (vertical || !(size >= 2) || !(along > 0) || size > 2000) return null;
  // On a page whose y goes down, upright letters turn this way round.
  if (a * d - b * c >= 0) return null;
  const slant = Math.abs((a * c + b * d) / (along * size));
  const stretch = along / size;
  if (slant > 0.4 || stretch < 0.4 || stretch > 2.5) return null;
  // Private characters, dingbats and icons: another font would show boxes or wrong letters.
  if (
    /[\p{Co}\p{Cc}\ufffd]/u.test(text) ||
    /wingding|webding|dingbat|icons|awesome/i.test(font.name)
  )
    return null;
  const angle = (Math.round(((Math.atan2(b, a) * 180) / Math.PI) * 10) / 10 + 360) % 360;
  return {
    text,
    x,
    y,
    width,
    size,
    font: slant > 0.12 ? { ...font, italic: true } : font,
    angle,
    rtl,
    color: "000000",
  };
}

/** What PDF.js found, and the piece it can be, if any. */
export interface Found {
  text: string;
  x: number;
  y: number;
  width: number;
  size: number;
  angle: number;
  piece: Piece | null;
}

/** Scripts whose letters change shape and place: Hindi and its neighbours, Burmese and Khmer. */
const SHAPED = /[\u0900-\u0dff\u1000-\u109f\u1780-\u17ff]/;

/**
 * True when the words of these scripts cannot be trusted: a letter has no name in the PDF, or a word
 * begins with a sign that belongs to the letter after it, so the PDF holds them in the order they are
 * drawn, not the order they are typed.
 */
export function outOfOrder(found: readonly Found[]): boolean {
  if (!found.some((one) => SHAPED.test(one.text))) return false;
  const words: Found[][] = [];
  let last: Found | null = null;
  for (const one of found) {
    if (one.text === "") continue;
    const joined =
      last !== null &&
      last.angle === one.angle &&
      Math.abs(one.y - last.y) < 0.1 * one.size &&
      Math.abs(one.x - last.x - last.width) < 0.1 * one.size;
    if (joined) words.at(-1)?.push(one);
    else words.push([one]);
    last = one;
  }
  return words.some((word) => {
    const text = word.map((one) => one.text).join("");
    return (
      SHAPED.test(text) &&
      (word.some((one) => !one.piece) || /(?:^|[^\p{L}\p{M}])\p{M}/u.test(text))
    );
  });
}

/** The pieces that can become boxes, and the places that stay as they are in the picture. */
export function settle(found: readonly Found[]): {
  pieces: Piece[];
  kept: Found[];
  unsure: boolean;
} {
  const unsure = outOfOrder(found);
  const pieces: Piece[] = [];
  const kept: Found[] = [];
  for (const one of found) {
    if (one.piece && !(unsure && SHAPED.test(one.text))) pieces.push(one.piece);
    else if (one.text.trim() !== "") kept.push(one);
  }
  return { pieces, kept, unsure };
}

/** Text drawn twice at almost one place, for a bold look or a shadow, is kept once. */
export function dropDoubles(pieces: readonly Piece[]): Piece[] {
  const kept: Piece[] = [];
  const byText = new Map<string, Piece[]>();
  for (const piece of pieces) {
    const same = byText.get(piece.text) ?? [];
    const twin = same.some(
      (one) =>
        one.angle === piece.angle &&
        Math.abs(one.x - piece.x) < 0.15 * piece.size &&
        Math.abs(one.y - piece.y) < 0.15 * piece.size,
    );
    if (twin) continue;
    same.push(piece);
    byText.set(piece.text, same);
    kept.push(piece);
  }
  return kept;
}

// ---------------------------------------------------------------------------------------------
// The page drawn twice: with its text and without

export interface Pixels {
  width: number;
  height: number;
  /** RGBA. */
  data: Uint8ClampedArray;
}

/** A box around some text in pixels, turned around (x, y): from `left` to `right`, `top` to `bottom`. */
interface Turned {
  x: number;
  y: number;
  left: number;
  right: number;
  top: number;
  bottom: number;
  angle: number;
}

function aroundPiece(piece: Piece, scale: number, pad: number): Turned {
  const size = piece.size * scale;
  return {
    x: piece.x * scale,
    y: piece.y * scale,
    left: -pad * size,
    right: piece.width * scale + pad * size,
    top: -(1 + pad) * size,
    bottom: (0.3 + pad) * size,
    angle: piece.angle,
  };
}

/** Calls `visit` with the index of each pixel whose middle is inside the box. */
function eachPixel(box: Turned, width: number, height: number, visit: (index: number) => void) {
  const turn = (box.angle * Math.PI) / 180;
  const cos = Math.cos(turn);
  const sin = Math.sin(turn);
  const xs: number[] = [];
  const ys: number[] = [];
  for (const [u, v] of [
    [box.left, box.top],
    [box.right, box.top],
    [box.left, box.bottom],
    [box.right, box.bottom],
  ] as const) {
    xs.push(box.x + u * cos - v * sin);
    ys.push(box.y + u * sin + v * cos);
  }
  const x0 = Math.max(0, Math.floor(Math.min(...xs)));
  const x1 = Math.min(width, Math.ceil(Math.max(...xs)));
  const y0 = Math.max(0, Math.floor(Math.min(...ys)));
  const y1 = Math.min(height, Math.ceil(Math.max(...ys)));
  for (let py = y0; py < y1; py++) {
    for (let px = x0; px < x1; px++) {
      const dx = px + 0.5 - box.x;
      const dy = py + 0.5 - box.y;
      const u = dx * cos + dy * sin;
      const v = dy * cos - dx * sin;
      if (u >= box.left && u <= box.right && v >= box.top && v <= box.bottom)
        visit(py * width + px);
    }
  }
}

/** How much one pixel differs between two pictures, 0 to 255. */
const differs = (a: Uint8ClampedArray, b: Uint8ClampedArray, index: number) => {
  const at = index * 4;
  return Math.max(
    Math.abs((a[at] ?? 0) - (b[at] ?? 0)),
    Math.abs((a[at + 1] ?? 0) - (b[at + 1] ?? 0)),
    Math.abs((a[at + 2] ?? 0) - (b[at + 2] ?? 0)),
  );
};

/**
 * The colour of a piece of text, read where the page changes most when its text is left out; null when
 * nothing changes: the text is invisible, as in a scan with a text layer, or something covers it.
 */
export function colorOfPiece(
  piece: Piece,
  full: Pixels,
  bare: Pixels,
  scale: number,
): string | null {
  const changed: { index: number; by: number }[] = [];
  let most = 0;
  eachPixel(aroundPiece(piece, scale, 0), full.width, full.height, (index) => {
    const by = differs(full.data, bare.data, index);
    if (by < 24) return;
    changed.push({ index, by });
    most = Math.max(most, by);
  });
  if (changed.length < 3) return null;
  // The middle of a stroke, not its soft edge.
  const core = changed.filter(({ by }) => by >= most * 0.85);
  const middle = (offset: number) => {
    const values = core
      .map(({ index }) => full.data[index * 4 + offset] ?? 0)
      .sort((a, b) => a - b);
    return values[values.length >> 1] ?? 0;
  };
  return [0, 1, 2]
    .map((offset) => middle(offset).toString(16).padStart(2, "0"))
    .join("")
    .toUpperCase();
}

/**
 * The picture behind the boxes: the page without its text where a box stands, and as it is everywhere
 * else, so signs that stay in the picture and anything else the text drew are still there. Changes and
 * returns `full`.
 */
export function pictureBehind(
  full: Pixels,
  bare: Pixels,
  boxed: readonly Piece[],
  kept: readonly Omit<Found, "text" | "piece">[],
  scale: number,
): Pixels {
  const mask = new Uint8Array(full.width * full.height);
  for (const piece of boxed)
    eachPixel(aroundPiece(piece, scale, 0.3), full.width, full.height, (index) => {
      mask[index] = 1;
    });
  for (const piece of kept)
    eachPixel(aroundPiece(piece as Piece, scale, 0), full.width, full.height, (index) => {
      mask[index] = 0;
    });
  for (let index = 0; index < mask.length; index++) {
    if (mask[index] === 0) continue;
    const at = index * 4;
    full.data[at] = bare.data[at] ?? 0;
    full.data[at + 1] = bare.data[at + 1] ?? 0;
    full.data[at + 2] = bare.data[at + 2] ?? 0;
  }
  return full;
}

/** RRGGBB when the whole picture is one colour, so the slide needs no picture. */
export function plainColor({ data }: Pixels): string | null {
  const [r = 0, g = 0, b = 0] = data;
  for (let at = 0; at < data.length; at += 4) {
    if (
      Math.abs((data[at] ?? 0) - r) > 1 ||
      Math.abs((data[at + 1] ?? 0) - g) > 1 ||
      Math.abs((data[at + 2] ?? 0) - b) > 1
    )
      return null;
  }
  return [r, g, b]
    .map((value) => value.toString(16).padStart(2, "0"))
    .join("")
    .toUpperCase();
}

// ---------------------------------------------------------------------------------------------
// From pieces to text boxes

export interface Run {
  text: string;
  family: string;
  size: number;
  bold: boolean;
  italic: boolean;
  color: string;
}

export interface TextLine {
  runs: Run[];
  /** A list's sign before the line, written as a real bullet. */
  bullet: string | null;
  /** From the box's left edge to the words. */
  indent: number;
  /** From the line above, baseline to baseline; 0 for the first. */
  step: number;
}

export interface TextBox {
  /** The top left corner before it is turned around its middle, in points of the page. */
  x: number;
  y: number;
  width: number;
  height: number;
  angle: number;
  align: "left" | "center" | "right";
  rtl: boolean;
  lines: TextLine[];
}

/** Ascent and height of a line in sizes, as PowerPoint sets common fonts. */
const METRICS: Record<string, [ascent: number, height: number]> = {
  arial: [0.905, 1.149],
  "times new roman": [0.891, 1.149],
  "courier new": [0.833, 1.133],
  calibri: [0.952, 1.221],
  "calibri light": [0.952, 1.221],
  cambria: [0.95, 1.172],
  candara: [0.952, 1.221],
  consolas: [0.916, 1.171],
  georgia: [0.917, 1.136],
  verdana: [1.005, 1.215],
  tahoma: [1, 1.207],
  "trebuchet ms": [0.939, 1.161],
  "segoe ui": [1.079, 1.33],
};
export const metricsOf = (family: string): [ascent: number, height: number] =>
  METRICS[family.toLowerCase()] ?? [0.92, 1.17];

const BULLETS =
  /^[\u2022\u25cf\u25cb\u25aa\u25ab\u25a0\u25a1\u25e6\u2023\u2043\u27a2\u2713\u2714\u2013\u2014-]$/;

function runsOf(pieces: readonly Piece[], rtl: boolean): Run[] {
  const runs: Run[] = [];
  let end: number | null = null;
  for (const piece of pieces) {
    const start = rtl ? piece.x + piece.width : piece.x;
    const gap = end === null ? 0 : rtl ? end - start : start - end;
    end = rtl ? piece.x : piece.x + piece.width;
    const run: Run = {
      text: piece.text,
      family: familyOf(piece.font),
      // Half points, as PowerPoint offers them.
      size: Math.max(1, Math.round(piece.size * 2) / 2),
      bold: isBold(piece.font),
      italic: isItalic(piece.font),
      color: piece.color,
    };
    const last = runs.at(-1);
    if (last && gap > 0.18 * piece.size && !/\s$/.test(last.text) && !/^\s/.test(run.text))
      last.text += " ";
    const same =
      last &&
      (piece.text.trim() === "" ||
        (last.family === run.family &&
          last.size === run.size &&
          last.bold === run.bold &&
          last.italic === run.italic &&
          last.color === run.color));
    if (last && same) last.text += run.text;
    else runs.push(run);
  }
  return runs;
}

interface Row {
  runs: Run[];
  bullet: string | null;
  /** Where the bullet is, or else the words. */
  start: number;
  x0: number;
  x1: number;
  y: number;
  size: number;
  rtl: boolean;
}

/**
 * Cells of a table can stand closer together than two columns of text. Each gets a box, so another font
 * does not push the next one out of its place. The number of a list stays with its words.
 */
function cells(part: Piece[]): Piece[][] {
  if (part.some((piece) => piece.rtl)) return [part];
  const found: Piece[][] = [[]];
  let end = Number.POSITIVE_INFINITY;
  for (const piece of part) {
    const cell = found.at(-1) ?? [];
    const blank = piece.text.trim() === "";
    const words = cell
      .map((one) => one.text)
      .join("")
      .trim();
    const next =
      !blank && piece.x - end > 0.7 * piece.size && !/^\(?[\p{L}\p{N}]{1,3}[.)]$/u.test(words);
    if (next) found.push([piece]);
    else cell.push(piece);
    if (!blank) end = piece.x + piece.width;
  }
  return found;
}

/** The rows of text of one direction, in its own turned axes. */
function rowsOf(pieces: readonly Piece[]): Row[] {
  const rows: Row[] = [];
  for (const line of groupLines(pieces)) {
    const parts = (segments(line) as Piece[][]).flatMap(cells);
    for (let index = 0; index < parts.length; index++) {
      let part = parts[index] ?? [];
      const head = part[0];
      if (!head) continue;
      let bullet: string | null = null;
      const { x: start } = head;
      if (BULLETS.test(head.text.trim())) {
        // The sign alone, then its words: beside it, or a little further on.
        const rest = part.slice(1);
        const next = parts[index + 1];
        if (rest.some((piece) => piece.text.trim() !== "")) {
          bullet = head.text.trim();
          part = rest.slice(rest.findIndex((piece) => piece.text.trim() !== ""));
        } else if (next?.[0] && next[0].x - (head.x + head.width) < 4 * head.size) {
          bullet = head.text.trim();
          part = next;
          index++;
        }
      }
      const words = part.filter((piece) => piece.text.trim() !== "");
      const rtl = words.filter((piece) => piece.rtl).length * 2 > words.length;
      const ordered = rtl ? [...part].sort((a, b) => b.x - a.x) : part;
      rows.push({
        runs: runsOf(ordered, rtl),
        bullet,
        start,
        x0: Math.min(...words.map((piece) => piece.x)),
        x1: Math.max(...words.map((piece) => piece.x + piece.width)),
        y: words.reduce((sum, piece) => sum + piece.y, 0) / Math.max(1, words.length),
        size: Math.max(...words.map((piece) => piece.size)),
        rtl,
      });
    }
  }
  return rows;
}

interface Group {
  rows: Row[];
  /** What all its rows have in common so far. */
  aligns: Set<"left" | "center" | "right">;
  step: number;
}

/** Joins a row to the text above it when both belong to one block: same size, edge and spacing. */
function joinRows(rows: readonly Row[]): Group[] {
  const groups: Group[] = [];
  for (const row of rows) {
    let home: { group: Group; aligns: Group["aligns"]; step: number } | null = null;
    for (const group of groups) {
      const last = group.rows.at(-1);
      if (!last || last.rtl !== row.rtl) continue;
      const step = row.y - last.y;
      const size = Math.max(row.size, last.size);
      if (step < 0.85 * size || step > 1.8 * size) continue;
      if (Math.max(row.size, last.size) > 1.12 * Math.min(row.size, last.size)) continue;
      if (group.step > 0 && Math.abs(step - group.step) > 0.12 * size) continue;
      if (row.x0 > last.x1 || row.x1 < last.x0) continue;
      const near = (a: number, b: number, part: number) => Math.abs(a - b) < part * size;
      const aligns = new Set<"left" | "center" | "right">();
      // A row under a bullet's words, a new bullet, or simply the same edge.
      const left =
        near(row.x0, last.x0, 0.35) || (row.bullet !== null && near(row.start, last.start, 0.35));
      if (left) aligns.add("left");
      if (row.bullet === null && last.bullet === null) {
        if (near(row.x0 + row.x1, last.x0 + last.x1, 0.7)) aligns.add("center");
        if (near(row.x1, last.x1, 0.25)) aligns.add("right");
      }
      const common = new Set([...group.aligns].filter((align) => aligns.has(align)));
      if (common.size === 0) continue;
      if (!home || step < home.step) home = { group, aligns: common, step };
    }
    if (home) {
      home.group.rows.push(row);
      home.group.aligns = home.aligns;
      if (home.group.step === 0) home.group.step = home.step;
    } else {
      groups.push({ rows: [row], aligns: new Set(["left", "center", "right"]), step: 0 });
    }
  }
  return groups;
}

function boxOf({ rows, aligns }: Group, angle: number): TextBox | null {
  const [first] = rows;
  const last = rows.at(-1);
  if (!first || !last) return null;
  const x0 = Math.min(...rows.map((row) => Math.min(row.x0, row.start)));
  const x1 = Math.max(...rows.map((row) => row.x1));
  const biggest = (row: Row) => {
    let best = { size: 0, family: "Arial" };
    for (const run of row.runs) if (run.size > best.size) best = run;
    return best;
  };
  const top = biggest(first);
  const end = biggest(last);
  const y = first.y - metricsOf(top.family)[0] * top.size;
  const [ascent, height] = metricsOf(end.family);
  const box: TextBox = {
    x: x0,
    y,
    width: x1 - x0,
    height: last.y + (height - ascent) * end.size - y,
    angle,
    align: first.rtl
      ? "right"
      : aligns.has("left")
        ? "left"
        : aligns.has("center")
          ? "center"
          : "right",
    rtl: first.rtl,
    lines: rows.map((row, index) => ({
      runs: row.runs,
      bullet: row.bullet,
      indent: row.x0 - x0,
      step: index === 0 ? 0 : row.y - (rows[index - 1]?.y ?? row.y),
    })),
  };
  if (angle === 0) return box;
  // The middle of the box, turned back onto the page.
  const turn = (angle * Math.PI) / 180;
  const u = box.x + box.width / 2;
  const v = box.y + box.height / 2;
  box.x = u * Math.cos(turn) - v * Math.sin(turn) - box.width / 2;
  box.y = u * Math.sin(turn) + v * Math.cos(turn) - box.height / 2;
  return box;
}

/** The text boxes of a page, top to bottom. */
export function textBoxes(pieces: readonly Piece[]): TextBox[] {
  const byAngle = new Map<number, Piece[]>();
  for (const piece of pieces) {
    const turn = (piece.angle * Math.PI) / 180;
    // In axes turned with the text, it runs from left to right.
    const flat: Piece =
      piece.angle === 0
        ? piece
        : {
            ...piece,
            x: piece.x * Math.cos(turn) + piece.y * Math.sin(turn),
            y: piece.y * Math.cos(turn) - piece.x * Math.sin(turn),
          };
    const list = byAngle.get(piece.angle);
    if (list) list.push(flat);
    else byAngle.set(piece.angle, [flat]);
  }
  const boxes: TextBox[] = [];
  for (const [angle, list] of byAngle)
    for (const group of joinRows(rowsOf(list))) {
      const box = boxOf(group, angle);
      if (box) boxes.push(box);
    }
  return boxes.sort((a, b) => a.y - b.y || a.x - b.x);
}

// ---------------------------------------------------------------------------------------------

/** The pixels a page is drawn at: twice its points, within the limit. */
export function pictureSize(width: number, height: number): { width: number; height: number } {
  const scale = Math.min(2, LIMITS.maxSide / Math.max(width, height));
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

export const outputName = (inputName: string) =>
  `${inputName.replace(/\.pdf$/i, "").trim() || "slides"}.pptx`;
export const titleOf = (inputName: string) => inputName.replace(/\.pdf$/i, "").trim();

export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} ${bytes === 1 ? "byte" : "bytes"}`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb < 10 ? kb.toFixed(1) : Math.round(kb)} KB`;
  const mb = kb / 1024;
  return `${mb < 10 ? mb.toFixed(1) : Math.round(mb)} MB`;
}
