// A list a visitor brings (ADR 0092): addresses, names or codes, pasted or read from a file, as rows
// of texts. Address Label Maker, Bulk Certificate Maker and Barcode Generator share it. Opening an
// Excel file is in list-file.ts, which only a worker loads. Pure: no DOM, no Node, no network.

import { csvRows, findDelimiter } from "./csv";
import { columnName } from "./xlsx-write";

/** The most rows of a list kept, and the most characters of one cell. Our own choice. */
export const MAX_LIST_ROWS = 20_000;
export const MAX_CELL = 2_000;

export const LIST_LIMITS = {
  /** 25 MB, one file at a time. */
  maxInputBytes: 25 * 1024 * 1024,
  /** What an .xlsx may unpack to, checked from its index. */
  maxEntries: 10_000,
  maxUnpackedBytes: 300 * 1024 * 1024,
} as const;

export const LIST_MESSAGES = {
  notAList: "Choose an Excel workbook (.xlsx or .xlsm) or a CSV or text file.",
  oldExcel:
    "This is an old .xls file or a workbook with a password. Open it in Excel and save it as .xlsx without a password, then try again.",
  tooLarge: "This file is larger than 25 MB.",
  tooBig: "This workbook unpacks to more than 300 MB, too much for one browser tab.",
  damaged: "This file is damaged and could not be read.",
  empty: "There is nothing in this file to use.",
} as const;

/** One sheet of a file, or the whole of a text file. */
export interface ListSheet {
  name: string;
  rows: string[][];
}

export const isTextFile = (name: string) => /\.(?:csv|tsv|txt)$/i.test(name);

/** What is wrong with a file before it is read, or null. */
export function checkListFile(file: { name: string; size: number }): string | null {
  if (/\.xls$/i.test(file.name)) return LIST_MESSAGES.oldExcel;
  if (!isTextFile(file.name) && !/\.xls[xm]$/i.test(file.name)) return LIST_MESSAGES.notAList;
  return file.size > LIST_LIMITS.maxInputBytes ? LIST_MESSAGES.tooLarge : null;
}

/** Rows of trimmed texts, all of one width, with the empty rows and empty columns at the end gone. */
export function tidyRows(rows: Iterable<readonly string[]>): string[][] {
  const kept: string[][] = [];
  let width = 0;
  for (const row of rows) {
    const cells = row.map((cell) => cell.trim().slice(0, MAX_CELL));
    while (cells.length > 0 && cells.at(-1) === "") cells.pop();
    if (cells.length === 0) continue;
    width = Math.max(width, cells.length);
    kept.push(cells);
    if (kept.length > MAX_LIST_ROWS) break;
  }
  for (const row of kept) while (row.length < width) row.push("");
  return kept;
}

/** The rows of a CSV file's text. */
export function csvList(text: string): string[][] {
  const clean = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  return tidyRows(csvRows(clean, findDelimiter(clean)));
}

/**
 * The rows of pasted text. Cells copied from a spreadsheet come with tabs between them, so tabs mean
 * columns. Anything else is one cell a line: a comma may be part of a name, an address or a code.
 */
export function pastedList(text: string): string[][] {
  if (text.includes("\t")) return tidyRows(csvRows(text, "\t"));
  return tidyRows(text.split(/\r\n|\r|\n/).map((line) => [line]));
}

/** Pasted text as blocks with an empty line between them, such as addresses, each a list of lines. */
export function pastedBlocks(text: string): string[][] {
  const blocks: string[][] = [];
  let block: string[] = [];
  for (const line of [...text.split(/\r\n|\r|\n/), ""]) {
    const clean = line.trim().slice(0, MAX_CELL);
    if (clean !== "") block.push(clean);
    else if (block.length > 0) {
      blocks.push(block);
      block = [];
    }
  }
  return blocks;
}

/** Words that name a column, in English and Hindi. */
const HEADINGS =
  /^(?:(?:first|last|full|student|company|customer|product|item)?[ _]?names?|address(?:es)?(?:[ _]?(?:line)?[ _]?\d)?|street|area|city|town|district|state|county|country|pin(?:[ _-]?code)?|zip(?:[ _-]?code)?|post(?:al)?[ _-]?code|phone|mobile|e-?mail|course|class|grade|date|rank|position|roll[ _]?(?:no\.?|number)?|s\.?[ _]?no\.?|no\.?|#|codes?|barcodes?|bar[ _]codes?|ean(?:-?13|-?8)?|upc(?:-?a|-?e)?|isbn|gtin|sku|price|mrp|title|text|label|quantity|qty|नाम|पता|शहर|राज्य|जिला|पिन(?: ?कोड)?|कक्षा|तारीख|दिनांक)$/i;

/**
 * True when the first row looks like the names of the columns rather than a line of the list. A tool
 * adds the names of its own columns with `isHeading`, such as "Manager" for an organization chart.
 */
export function looksLikeHeadings(
  rows: readonly (readonly string[])[],
  isHeading: (cell: string) => boolean = () => false,
): boolean {
  const first = rows[0]?.filter((cell) => cell !== "") ?? [];
  if (rows.length < 2 || first.length === 0) return false;
  const known = first.filter((cell) => HEADINGS.test(cell) || isHeading(cell)).length;
  return known > 0 && known >= first.length / 3 && first.every((cell) => cell.length <= 40);
}

/**
 * A name for every column, each different: its heading, or "Column B". Braces are dropped, because
 * a name is written in braces where its text should go.
 */
export function columnNames(rows: readonly (readonly string[])[], headings: boolean): string[] {
  const taken = new Set<string>();
  return (rows[0] ?? []).map((cell, index) => {
    const plain = (headings ? cell : "").replace(/[{}]/g, "").replace(/\s+/g, " ").trim();
    const base = plain || `Column ${columnName(index)}`;
    let name = base;
    for (let count = 2; taken.has(name.toLowerCase()); count++) name = `${base} ${count}`;
    taken.add(name.toLowerCase());
    return name;
  });
}

/** The names in braces in a text that no column has. */
export function unknownNames(template: string, names: readonly string[]): string[] {
  const known = new Set(names.map((name) => name.toLowerCase()));
  const found = [...template.matchAll(/\{([^{}\n]+)\}/g)].map((match) => (match[1] ?? "").trim());
  return [...new Set(found)].filter((name) => !known.has(name.toLowerCase()));
}

/** A text with every {Column name} replaced by the row's cell; case does not matter. */
export function fillIn(template: string, names: readonly string[], row: readonly string[]): string {
  const byName = new Map(names.map((name, index) => [name.toLowerCase(), row[index] ?? ""]));
  return template.replace(
    /\{([^{}\n]+)\}/g,
    (whole, name: string) => byName.get(name.trim().toLowerCase()) ?? whole,
  );
}
