import {
  type Nudge,
  POINTS_PER_MM,
  perSheet,
  placeOf,
  type SheetLayout,
  sheetSize,
} from "@networksinsights/tool-sdk/label-sheets";
import type { ListSheet } from "@networksinsights/tool-sdk/lists";
import {
  cutPieces,
  drawPieces,
  lookOf,
  type PdfPage,
  type Piece,
  type TextEnv,
  widthOf,
  wrapPieces,
} from "@networksinsights/tool-sdk/pdf-marks";
import { type Barcode, type BarcodeType, encode } from "./codes";
import { barsPath, drawCode, extraHeight, type Look, widthOfCode } from "./drawing";

// The rules of "Barcode Generator" (ADR 0092): the list, the series of numbers, the sizes and the
// label sheet. codes.ts turns a text into bars, drawing.ts places them, raster.ts makes the PNG, and
// worker.ts writes the files. Pure: no DOM, no network, no top-level statements.

export * from "./codes";
export * from "./drawing";

export const LIMITS = {
  /** Barcodes at a time. */
  maxCodes: 2000,
  /** Labels at a time, copies counted. */
  maxLabels: 5000,
  maxCaption: 80,
  /** The narrowest and widest bars offered, in millimetres, and the heights. */
  module: { min: 0.19, max: 2 },
  height: { min: 5, max: 150 },
} as const;

export const MESSAGES = {
  failed: "The barcodes could not be made. Try again, or make fewer at a time.",
  nothing: "There is nothing to make yet.",
  damaged: "This file could not be read. Try another one.",
} as const;

export const RESOLUTIONS = [300, 600, 1200] as const;
export type Resolution = (typeof RESOLUTIONS)[number];
export type Format = "png" | "svg";

/** One barcode to make: what it holds, and a line of text above it, or "". */
export interface Item {
  value: string;
  caption: string;
}

// ---- Sizes --------------------------------------------------------------------------------------

/** What is wrong with a size typed by the visitor, or null. */
export function checkLook(look: Pick<Look, "module" | "height">): string | null {
  const { module, height } = LIMITS;
  if (!(look.module >= module.min && look.module <= module.max))
    return `The narrowest bar is ${module.min} to ${module.max} mm wide.`;
  if (!(look.height >= height.min && look.height <= height.max))
    return `The bars are ${height.min} to ${height.max} mm high.`;
  return null;
}

export const isRetail = (type: BarcodeType) =>
  type === "ean13" || type === "ean8" || type === "upca" || type === "upce";

/** True when a shop code is smaller or larger than GS1 allows: 80% to 200% of 0.33 mm. */
export const outsideRetail = (type: BarcodeType, module: number) =>
  isRetail(type) && (module < 0.264 || module > 0.66);

/** Bars land on whole pixels: how many one takes, and how wide that makes it, in millimetres. */
export function pixelModule(module: number, dpi: number): { pixels: number; module: number } {
  const pixels = Math.max(1, Math.round((module / 25.4) * dpi));
  return { pixels, module: (pixels / dpi) * 25.4 };
}

// ---- Lists --------------------------------------------------------------------------------------

export interface Problem {
  /** The place in the list, from 1. */
  row: number;
  value: string;
  error: string;
}

export interface CheckedList {
  items: Item[];
  problems: Problem[];
  /** Codes that stand in the list more than once. */
  repeated: number;
  /** Codes that got their check digit. */
  added: number;
}

/** The digits a type has in full, its check digit included; null for types of open length. */
function fullLength(type: BarcodeType): number | null {
  switch (type) {
    case "ean13":
      return 13;
    case "upca":
      return 12;
    case "ean8":
    case "upce":
      return 8;
    case "itf14":
      return 14;
    default:
      return null;
  }
}

/** More zeros than this were never there: an EAN-8 written as a GTIN of 14 digits has six. */
const MOST_ZEROS = 6;

/**
 * A number that is too short but right once zeros are put in front, or null. A spreadsheet drops
 * the zeros at the start of a number: 036000291452 becomes 36000291452.
 */
export function restoredZeros(type: BarcodeType, value: string): string | null {
  const length = fullLength(type);
  if (length === null || !/^\d+$/.test(value)) return null;
  const lost = length - value.length;
  if (lost < 1 || lost > MOST_ZEROS) return null;
  const padded = value.padStart(length, "0");
  const result = encode(type, padded);
  return result.ok && !result.code.added ? padded : null;
}

/** How many numbers of a list look as if they had lost their zeros, and whether all short ones do. */
export function lostZeros(type: BarcodeType, values: readonly string[]) {
  const length = fullLength(type);
  if (length === null) return { count: 0, likely: false };
  const short = values.filter((value) => /^\d+$/.test(value) && value.length < length);
  const count = short.filter((value) => restoredZeros(type, value) !== null).length;
  return { count, likely: count > 0 && count === short.length };
}

/** The good barcodes of a list, and what is wrong with the others. Empty cells are passed over. */
export function checkList(
  type: BarcodeType,
  entries: readonly Item[],
  restore: boolean,
): CheckedList {
  const items: Item[] = [];
  const problems: Problem[] = [];
  const seen = new Set<string>();
  let repeated = 0;
  let added = 0;
  entries.forEach((entry, index) => {
    const value = entry.value.trim();
    if (value === "") return;
    const caption = entry.caption.trim();
    const result = encode(type, (restore && restoredZeros(type, value)) || value);
    const error = result.ok
      ? caption.length > LIMITS.maxCaption
        ? `The line above is longer than ${LIMITS.maxCaption} characters.`
        : null
      : result.error;
    if (!result.ok || error !== null) {
      problems.push({ row: index + 1, value, error: error ?? "" });
      return;
    }
    if (seen.has(result.code.value)) repeated++;
    seen.add(result.code.value);
    if (result.code.added) added++;
    items.push({ value: result.code.value, caption });
  });
  return { items, problems, repeated, added };
}

export type Series = { ok: true; values: string[] } | { ok: false; error: string };

/**
 * Numbers that follow each other: the last run of digits in `first` goes up by `step`, and keeps its
 * zeros in front. A type with a check digit counts without it, and gets a new one each time.
 */
export function makeSeries(type: BarcodeType, first: string, count: number, step: number): Series {
  const start = first.trim();
  const { maxCodes } = LIMITS;
  if (!Number.isInteger(count) || count < 1 || count > maxCodes)
    return { ok: false, error: `Make 1 to ${maxCodes.toLocaleString("en")} barcodes at a time.` };
  if (!Number.isInteger(step) || step < 1 || step > 1_000_000)
    return { ok: false, error: "The step is a whole number from 1." };
  const whole = encode(type, start);
  if (!whole.ok) return { ok: false, error: whole.error };
  const length = fullLength(type);
  const body = length === null ? start : whole.code.value.slice(0, -1);
  const match = /^(.*?)(\d+)(\D*)$/s.exec(body);
  if (!match) return { ok: false, error: "The first one needs a number in it to count from." };
  const [, before = "", digits = "", after = ""] = match;
  const last = BigInt(digits) + BigInt(count - 1) * BigInt(step);
  if (length !== null && String(last).length > digits.length)
    return { ok: false, error: "The numbers run out before the last one. Make fewer." };
  const values = Array.from({ length: count }, (_, index) => {
    const number = String(BigInt(digits) + BigInt(index) * BigInt(step));
    return `${before}${number.padStart(digits.length, "0")}${after}`;
  });
  // Every value goes through the encoder again, which adds the check digits.
  const end = encode(type, values.at(-1) ?? "");
  return end.ok ? { ok: true, values } : { ok: false, error: end.error };
}

// ---- Files --------------------------------------------------------------------------------------

/** "0007-SHELF-A1.png": the number keeps the order of the list, and makes each name different. */
export function imageName(index: number, count: number, value: string, format: Format): string {
  const plain = value
    .replace(/[^A-Za-z0-9._-]+/g, "-")
    .replace(/^[-.]+|[-.]+$/g, "")
    .slice(0, 60);
  const number = String(index + 1).padStart(String(count).length, "0");
  return `${number}${plain ? `-${plain}` : ""}.${format}`;
}

export const singleName = (type: BarcodeType, value: string, format: Format) =>
  `${type}-${
    value
      .replace(/[^A-Za-z0-9._-]+/g, "-")
      .replace(/^[-.]+|[-.]+$/g, "")
      .slice(0, 60) || "barcode"
  }.${format}`;

/** An SVG in millimetres: white behind black, so it scans on any page. */
export function svgFile(
  width: number,
  height: number,
  bars: string,
  letters: string,
  title: string,
): string {
  const size = (value: number) => Math.round(value * 1000) / 1000;
  const words = title.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size(width)}mm" height="${size(height)}mm" viewBox="0 0 ${size(width)} ${size(height)}">`,
    `<title>${words}</title>`,
    `<path fill="#fff" d="M0 0h${size(width)}v${size(height)}H0z"/>`,
    `<path shape-rendering="crispEdges" d="${bars}"/>`,
    letters === "" ? "" : `<path d="${letters}"/>`,
    "</svg>",
    "",
  ].join("\n");
}

// ---- Label sheets -------------------------------------------------------------------------------

export interface LabelOptions {
  type: BarcodeType;
  look: Look;
  sheet: SheetLayout;
  start: number;
  nudge: Nudge;
  copies: number;
}

export interface LabelProblem {
  value: string;
  error: string;
}

export interface LabelPages {
  pages: PdfPage[];
  /** Labels printed, copies counted. */
  labels: number;
  problems: LabelProblem[];
  /** The narrowest bar drawn, in millimetres: bars are made narrower to fit the label. */
  narrowest: number;
}

/** Room between a label's edge and what is printed on it, in millimetres. */
const PAD = 1.5;
/** The sizes tried for the line above, in points, largest first. */
const CAPTION_SIZES = [8, 7.5, 7, 6.5, 6, 5.5, 5] as const;

/** One label, or why this barcode does not fit it. */
interface LabelPlan {
  code: Barcode;
  module: number;
  height: number;
  caption: Piece[][];
  captionSize: number;
}

const mm = (value: number) => String(Math.round(value * 10) / 10);

/** The room a barcode needs on a label, and the size of its line above. */
export function planLabel(
  item: Item,
  options: Pick<LabelOptions, "type" | "look" | "sheet">,
  env: TextEnv,
): LabelPlan | string {
  const result = encode(options.type, item.value);
  if (!result.ok) return result.error;
  const { code } = result;
  const { look, sheet } = options;
  const pad = Math.min(PAD, sheet.height / 14);
  const room = { width: sheet.width - 2 * pad, height: sheet.height - 2 * pad };
  const module = Math.min(look.module, room.width / widthOfCode(code, 1));
  if (module < LIMITS.module.min)
    return `It needs a label at least ${mm(Math.ceil((widthOfCode(code, LIMITS.module.min) + 2 * pad) * 10) / 10)} mm wide.`;
  let caption: Piece[][] = [];
  let captionSize = 0;
  if (item.caption !== "") {
    const width = room.width * POINTS_PER_MM;
    const lines = sheet.height > 20 ? 2 : 1;
    const size = CAPTION_SIZES.find((one) => {
      caption = wrapPieces(cutPieces(item.caption, lookOf("sans", one, "000000"), env), width, env);
      return caption.length <= lines;
    });
    if (typeof size === "undefined") return "The line above is too long for this label.";
    captionSize = size;
  }
  const above = (caption.length * captionSize * 1.25) / POINTS_PER_MM;
  const height = Math.min(
    look.height,
    room.height - above - extraHeight(code, { module, text: look.text }),
  );
  if (height < LIMITS.height.min) return "There is no height left for the bars on this label.";
  return { code, module, height, caption, captionSize };
}

/** Lays barcodes out on label sheets, `copies` of each. */
export function layOutLabels(
  items: readonly Item[],
  options: LabelOptions,
  env: TextEnv,
): LabelPages {
  const { look, sheet, start, nudge, copies } = options;
  const { width, height } = sheetSize(sheet);
  const pages: PdfPage[] = [];
  const problems: LabelProblem[] = [];
  let labels = 0;
  let narrowest = look.module;
  for (const item of items) {
    const plan = planLabel(item, options, env);
    if (typeof plan === "string") {
      problems.push({ value: item.value, error: plan });
      continue;
    }
    narrowest = Math.min(narrowest, plan.module);
    const drawing = drawCode(plan.code, {
      module: plan.module,
      height: plan.height,
      text: look.text,
    });
    const bars = barsPath(drawing.bars);
    const line = plan.captionSize * 1.25;
    const tall = plan.caption.length * line + drawing.height * POINTS_PER_MM;
    for (let copy = 0; copy < copies; copy++) {
      const place = placeOf(sheet, labels, start, nudge);
      labels++;
      while (pages.length <= place.page) pages.push({ width, height, marks: [] });
      const marks = pages[place.page]?.marks ?? [];
      const top = place.y + (place.height - tall) / 2;
      plan.caption.forEach((pieces, index) => {
        const x = place.x + (place.width - widthOf(pieces)) / 2;
        drawPieces(pieces, x, top + (index + 0.8) * line, 1, 0, marks);
      });
      const x = place.x + (place.width - drawing.width * POINTS_PER_MM) / 2;
      const y = top + plan.caption.length * line;
      marks.push({ kind: "path", d: bars, x, y, scale: POINTS_PER_MM, fill: "000000" });
      for (const { text, x: middle, y: baseline, size, room } of drawing.texts) {
        let pieces = cutPieces(text, lookOf("sans", size * POINTS_PER_MM, "000000"), env);
        const wide = widthOf(pieces) / POINTS_PER_MM;
        if (wide > room)
          pieces = cutPieces(
            text,
            lookOf("sans", ((size * room) / wide) * POINTS_PER_MM, "000000"),
            env,
          );
        drawPieces(
          pieces,
          x + middle * POINTS_PER_MM - widthOf(pieces) / 2,
          y + baseline * POINTS_PER_MM,
          1,
          0,
          marks,
        );
      }
    }
  }
  return { pages, labels, problems, narrowest };
}

/** How many labels of one barcode fill the sheet from the first free label. */
export const restOfSheet = (sheet: SheetLayout, start: number) => perSheet(sheet) - start + 1;

// ---- Jobs ---------------------------------------------------------------------------------------

export type Job =
  | { kind: "open"; file: File }
  | {
      kind: "images";
      type: BarcodeType;
      items: Item[];
      look: Look;
      format: Format;
      dpi: Resolution;
    }
  | { kind: "labels" | "preview"; items: Item[]; options: LabelOptions }
  | { kind: "test"; sheet: SheetLayout; nudge: Nudge };

export type JobResult =
  | { kind: "open"; sheets: ListSheet[] }
  /** One image, or a ZIP of several. */
  | { kind: "images"; bytes: Uint8Array<ArrayBuffer>; name: string }
  | {
      kind: "labels";
      bytes: Uint8Array<ArrayBuffer>;
      sheets: number;
      labels: number;
      problems: LabelProblem[];
      narrowest: number;
    }
  | { kind: "preview"; picture: Blob | null; problems: LabelProblem[]; narrowest: number }
  | { kind: "test"; bytes: Uint8Array<ArrayBuffer> };
