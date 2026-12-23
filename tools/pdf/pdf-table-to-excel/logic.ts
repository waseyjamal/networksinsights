// Pure logic of "PDF Table to Excel": the file and page rules, then the words of each page, with
// their positions as PDF.js reports them, turned into a table. Words on one baseline make a line;
// words close together make a cell; the gaps that run down the whole table split the columns; a
// line with no number that only continues the line above joins it; a header repeated at the top of
// every page is kept once. The table is then written as an Excel workbook (the XML files of an
// .xlsx, which worker.ts zips with fflate, ADR 0064) or as CSV. No DOM, no network and no
// top-level statements (docs/tool-contract.md).

import type { PageWords } from "@networksinsights/tool-sdk/pdf-table";

export {
  buildTables,
  type Cell,
  type Column,
  columnAlign,
  columnOf,
  csvField,
  emptyPages,
  findColumns,
  hasNoText,
  type Line,
  MAX_CELL_CHARS,
  type Options,
  type PageWords,
  type Phrase,
  pageLines,
  parseNumber,
  type Row,
  type Table,
  toCsv,
  type Word,
} from "@networksinsights/tool-sdk/pdf-table";
export {
  columnName,
  sheetName,
  sheetXml,
  workbookFiles as xlsxFiles,
} from "@networksinsights/tool-sdk/xlsx-write";
export { escapeXml as xmlText } from "@networksinsights/tool-sdk/xml";

export const LIMITS = {
  /** 50 MB, one PDF at a time, as PDF to Text allows. */
  maxInputBytes: 50 * 1024 * 1024,
  maxFiles: 1,
} as const;

/** PDF.js's data files, served from this site (ADR 0057). Keep the version in step with pdfjs-dist. */
export const PDFJS_ASSETS = "/vendor/pdfjs/6.3.289/";

/** How many rows the page shows before the download. */
export const PREVIEW_ROWS = 100;

export type Which = "all" | "chosen";

/** Kept for the manifest's input schema. */
export interface Input {
  which: Which;
  pages: string;
  joinPages: boolean;
  joinWrapped: boolean;
}

/** What the page sends the worker. */
export type Job =
  | { kind: "count"; file: Blob }
  | { kind: "read"; file: Blob; pages: number[] }
  | { kind: "zip"; files: Record<string, string> };

export type JobResult =
  | { kind: "count"; pages: number }
  | { kind: "read"; pages: PageWords[] }
  | { kind: "zip"; bytes: Uint8Array<ArrayBuffer> };

export const MESSAGES = {
  notAPdf: "This file is not a PDF.",
  tooLarge: (limit: string) => `This file is larger than ${limit}.`,
  encrypted:
    "This PDF is protected with a password. Remove the password first with Unlock PDF, then try again.",
  unreadable: "This PDF could not be read. It may be damaged or not a real PDF.",
  noPages: "This PDF has no pages.",
  emptyPages: "Type the pages to read, such as 1, 3-4.",
  badPart: (part: string) => `"${part}" is not a page or a range. Write pages like 4 or 2-6.`,
  backwards: (part: string) => `"${part}" runs backwards. Write the smaller page first.`,
  outside: (page: number, pages: number) =>
    `Page ${page} does not exist: this PDF has ${pages} ${pages === 1 ? "page" : "pages"}.`,
  noText:
    "No text was found on these pages. The PDF is probably scanned: its pages are pictures of text, which this tool cannot read.",
  failed: "The tables could not be read from this PDF.",
  zipFailed: "The Excel file could not be made.",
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

/** The pages to read, sorted and each once, from text such as `1, 3-4, 7-`. */
export function parsePages(
  text: string,
  pages: number,
): { ok: true; pages: number[] } | { ok: false; error: string } {
  const parts = text
    .split(/[,;]/)
    .map((part) => part.replace(/\s+/g, "").replace(/[–—]/g, "-"))
    .filter((part) => part !== "");
  if (parts.length === 0) return { ok: false, error: MESSAGES.emptyPages };
  const chosen = new Set<number>();
  for (const part of parts) {
    const match = /^(\d+)(?:-(\d*))?$/.exec(part);
    if (!match) return { ok: false, error: MESSAGES.badPart(part) };
    const from = Number(match[1]);
    const to = match[2] === "" ? pages : Number(match[2] ?? from);
    if (from < 1) return { ok: false, error: MESSAGES.badPart(part) };
    if (to < from) return { ok: false, error: MESSAGES.backwards(part) };
    if (from > pages) return { ok: false, error: MESSAGES.outside(from, pages) };
    if (to > pages) return { ok: false, error: MESSAGES.outside(to, pages) };
    for (let page = from; page <= to; page++) chosen.add(page);
  }
  return { ok: true, pages: [...chosen].sort((a, b) => a - b) };
}

export function pagesForRun(
  which: Which,
  text: string,
  pages: number,
): { ok: true; pages: number[] } | { ok: false; error: string } {
  if (which === "all") {
    return { ok: true, pages: Array.from({ length: pages }, (_, index) => index + 1) };
  }
  return parsePages(text, pages);
}

/** `statement.pdf` becomes `statement.xlsx` or `statement.csv`. */
export function outputName(inputName: string, extension: "xlsx" | "csv"): string {
  const base = inputName.replace(/\.pdf$/i, "").trim() || "tables";
  return `${base}.${extension}`;
}

export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} ${bytes === 1 ? "byte" : "bytes"}`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb < 10 ? kb.toFixed(1) : Math.round(kb)} KB`;
  const mb = kb / 1024;
  return `${mb < 10 ? mb.toFixed(1) : Math.round(mb)} MB`;
}
