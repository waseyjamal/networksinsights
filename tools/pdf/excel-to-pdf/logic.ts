// Pure logic of "Excel to PDF Converter": the file rules, the options, and the notes that say what
// was left out. The SDK reads the workbook (ADR 0090) and layout.ts makes the pages; worker.ts
// unpacks the file, loads the Noto fonts and draws the pages with pdf-lib (ADR 0087). No DOM, no
// network, no top-level statements.

import type { Region } from "@networksinsights/tool-sdk/number-format";
import type { OfficeProblem } from "@networksinsights/tool-sdk/office";
import type { Fit, Orientation, PaperName, Tally } from "./layout";

export { alignGlyphs, FONT_FILES, type FontKey } from "@networksinsights/tool-sdk/pdf-fonts";
export {
  drawPage,
  type Fit,
  fontsNeeded,
  type LayoutOptions,
  type Mark,
  type Orientation,
  type PagePlan,
  type PaperName,
  type PdfPage,
  placeGrid,
  planPages,
  type Tally,
  usedRange,
} from "./layout";

export const LIMITS = {
  /** 25 MB, one workbook at a time. */
  maxInputBytes: 25 * 1024 * 1024,
  maxFiles: 1,
  /** Pages in one PDF. */
  maxPages: 1000,
} as const;

/** What an .xlsx may unpack to, checked from its index before anything is unpacked. */
export const ARCHIVE_LIMITS = {
  maxEntries: 10_000,
  maxUnpackedBytes: 300 * 1024 * 1024,
} as const;

/** Kept for the manifest's input schema, and what the page lets the visitor choose. */
export interface Input {
  fit: Fit;
  paper: PaperName;
  orientation: Orientation;
  gridLines: boolean;
  region: Region;
}

export interface SheetName {
  name: string;
  hidden: boolean;
}

export type Job =
  | { kind: "open"; file: File }
  | { kind: "convert"; file: File; sheets: number[]; options: Input; date: string; time: string };

export type JobResult =
  | { kind: "open"; sheets: SheetName[] }
  | { kind: "convert"; bytes: Uint8Array<ArrayBuffer>; pages: number; notes: string[] };

export const MESSAGES = {
  notExcel: "This file is not an Excel workbook (.xlsx or .xlsm).",
  oldExcel:
    "This is an old .xls file or a workbook with a password. Open it in Excel and save it as .xlsx without a password, then try again.",
  binary: "This is an .xlsb workbook. Open it in Excel and save it as .xlsx, then try again.",
  damaged: "This workbook is damaged and could not be read.",
  bomb: "This file unpacks to more than it says it holds, so it was not opened.",
  tooBig: "This workbook unpacks to more than 300 MB, too much for one browser tab.",
  tooManyCells:
    "A sheet in this workbook has more than 600,000 filled cells, too many to draw here.",
  tooLarge: (limit: string) => `This file is larger than ${limit}.`,
  noFonts: "The fonts could not be loaded. Check the connection and try again.",
  noSheets: "Tick at least one sheet.",
  empty: "The sheets you chose have nothing in them to print.",
  failed: "This workbook could not be converted.",
} as const;

export function checkFile(file: { name: string; size: number }): string | null {
  const type = /\.([a-z0-9]+)$/i.exec(file.name)?.[1]?.toLowerCase();
  if (type === "xls") return MESSAGES.oldExcel;
  if (type === "xlsb") return MESSAGES.binary;
  if (type !== "xlsx" && type !== "xlsm") return MESSAGES.notExcel;
  if (file.size > LIMITS.maxInputBytes) return MESSAGES.tooLarge(formatSize(LIMITS.maxInputBytes));
  return null;
}

/** Why a workbook could not be opened, in words. */
export function officeMessage(problem: OfficeProblem): string {
  switch (problem) {
    case "notZip":
      return MESSAGES.notExcel;
    case "protected":
    case "encrypted":
      return MESSAGES.oldExcel;
    case "bomb":
      return MESSAGES.bomb;
    case "tooBig":
    case "tooMany":
    case "zip64":
      return MESSAGES.tooBig;
    default:
      return MESSAGES.damaged;
  }
}

/** Bytes as the page shows them: "12.5 MB", "980 KB". */
export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} ${bytes === 1 ? "byte" : "bytes"}`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb < 10 ? kb.toFixed(1) : Math.round(kb)} KB`;
  const mb = kb / 1024;
  return `${mb < 10 ? mb.toFixed(1) : Math.round(mb)} MB`;
}

/** Where the visitor's browser says it is, for dates and digits a workbook leaves to the computer. */
export function regionOf(language: string): Region {
  if (/^en-US\b/i.test(language)) return "us";
  return /-IN\b/i.test(language) || /^hi\b/i.test(language) ? "in" : "other";
}

export interface Leftover extends Tally {
  charts: number;
  shapes: number;
  /** Names of sheets with rules that colour cells by their value. */
  conditional: string[];
  empty: string[];
  /** Pictures the browser could not read. */
  pictures: number;
  cut: boolean;
  /** The smallest size a sheet was printed at to fit, from 0 to 1. */
  scale: number;
}

const plural = (count: number, one: string, many: string) =>
  `${count.toLocaleString("en")} ${count === 1 ? one : many}`;

/** What the PDF does not show, in plain sentences. */
export function notesFor(left: Leftover): string[] {
  const notes: string[] = [];
  if (left.charts > 0) notes.push(`${plural(left.charts, "chart was", "charts were")} left out.`);
  if (left.shapes > 0)
    notes.push(
      `${plural(left.shapes, "shape or text box was", "shapes or text boxes were")} left out.`,
    );
  if (left.conditional.length > 0)
    notes.push(
      `Colours that depend on a cell's value (conditional formatting) are not drawn. They are used on: ${left.conditional.join(", ")}.`,
    );
  if (left.unsaved > 0)
    notes.push(
      `${plural(left.unsaved, "formula has", "formulas have")} no saved result, so the cell is blank. Open the workbook in Excel, save it, and convert it again.`,
    );
  if (left.pictures > 0)
    notes.push(
      `${plural(left.pictures, "picture is", "pictures are")} in a format the browser cannot draw (such as EMF or WMF), shown as a grey box.`,
    );
  const missing = Object.entries(left.missing).sort((a, b) => b[1] - a[1]);
  if (missing.length > 0) {
    const list = missing
      .map(([script, count]) => `${script} (${plural(count, "character", "characters")})`)
      .join(", ");
    notes.push(
      `This tool has no font for some of the text, so it shows as empty boxes: ${list}. It draws Latin, Greek, Cyrillic and Devanagari text.`,
    );
  }
  if (left.empty.length > 0) notes.push(`Empty, so not in the PDF: ${left.empty.join(", ")}.`);
  if (left.scale < 0.5)
    notes.push(
      `The widest sheet was shrunk to ${Math.round(left.scale * 100)}% to fit, so its text is small. A larger paper size or landscape helps.`,
    );
  if (left.cut)
    notes.push(
      `The PDF stops at ${LIMITS.maxPages.toLocaleString("en")} pages, the most this tool makes in one go.`,
    );
  return notes;
}

/** "budget.xlsx" → "budget.pdf". */
export function outputName(inputName: string): string {
  return `${titleOf(inputName)}.pdf`;
}

/** The PDF's title: the file name without its ending. */
export function titleOf(inputName: string): string {
  return inputName.replace(/\.xls[xm]$/i, "").trim() || "workbook";
}
