// Pure logic of "Bank Statement PDF to Excel": the file rules, joining the statements of several
// months in order of their dates, the totals, and the workbook and CSV of the result. Reading one
// statement is statement.ts; worker.ts reads the words of the PDFs with PDF.js (ADR 0057) and zips
// the workbook with fflate (ADR 0064, ADR 0090). No DOM, no network, no top-level statements.

import { dateToSerial } from "@networksinsights/tool-sdk/number-format";
import { csvField, type PageWords } from "@networksinsights/tool-sdk/pdf-table";
import {
  type WriteCell,
  type WriteSheet,
  workbookFiles,
} from "@networksinsights/tool-sdk/xlsx-write";
import { type Day, dayNumber, type ReadStatement, type Transaction } from "./statement";

export {
  type DateOrder,
  type Day,
  findStatement,
  parseAmount,
  type ReadOptions,
  type ReadStatement,
  type Role,
  readDate,
  readStatement,
  roleOf,
  type Statement,
  type Transaction,
} from "./statement";
export type { PageWords };

export const LIMITS = {
  /** 50 MB a PDF, two years of monthly statements at a time. */
  maxInputBytes: 50 * 1024 * 1024,
  maxFiles: 24,
} as const;

/** PDF.js's data files, served from this site (ADR 0057). Keep the version in step with pdfjs-dist. */
export const PDFJS_ASSETS = "/vendor/pdfjs/6.3.289/";

/** How many rows the page shows before the download. */
export const PREVIEW_ROWS = 100;

/** Kept for the manifest's input schema. */
export interface Input {
  order: "auto" | "dmy" | "mdy";
  year: string;
}

/** What the page sends the worker. A password is used to open the file and kept nowhere. */
export type Job =
  | { kind: "read"; file: Blob; password?: string }
  | { kind: "zip"; files: Record<string, string> };

export type JobResult =
  | { kind: "read"; pages: PageWords[] }
  | { kind: "locked"; wrong: boolean }
  | { kind: "zip"; bytes: Uint8Array<ArrayBuffer> };

export const MESSAGES = {
  notAPdf: "This file is not a PDF.",
  tooLarge: (limit: string) => `This file is larger than ${limit}.`,
  tooMany: `Choose up to ${LIMITS.maxFiles} statements at a time.`,
  twice: "This file is already in the list.",
  unreadable: "This PDF could not be read. It may be damaged or not a real PDF.",
  wrongPassword: "That password did not open this PDF. Check it and try again.",
  noText:
    "This PDF has no text: its pages are pictures, most likely a scan. Download the statement from your bank's website instead.",
  noRows:
    "No transactions were found. This may not be a statement, or its columns could not be told apart.",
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

/** Bytes as the page shows them: "12.5 MB", "980 KB". */
export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} ${bytes === 1 ? "byte" : "bytes"}`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb < 10 ? kb.toFixed(1) : Math.round(kb)} KB`;
  const mb = kb / 1024;
  return `${mb < 10 ? mb.toFixed(1) : Math.round(mb)} MB`;
}

/** A row of the joined table, with the file it came from. */
export interface JoinedRow extends Transaction {
  file: string;
}

/** Where one statement ends and the next begins with another balance. */
export interface Break {
  from: string;
  to: string;
  closing: number;
  opening: number;
}

export interface Joined {
  rows: JoinedRow[];
  files: { name: string; rows: number; opening: number | null; closing: number | null }[];
  debit: number;
  credit: number;
  payments: number;
  opening: number | null;
  closing: number | null;
  /** Rows whose printed balance is not the one expected, by their place in `rows`. */
  off: number[];
  /** Rows whose balance was compared with the one before it. */
  checked: number;
  breaks: Break[];
}

const round = (value: number) => Math.round(value * 100) / 100;

const firstDay = (statement: ReadStatement) => {
  const date = statement.rows.find((row) => row.date)?.date;
  return date ? dayNumber(date) : Number.POSITIVE_INFINITY;
};

/** The statements one after another, oldest first, with their totals and what does not add up. */
export function joinStatements(statements: readonly ReadStatement[]): Joined {
  const sorted = statements
    .filter((statement) => statement.rows.length > 0)
    .sort((a, b) => firstDay(a) - firstDay(b));
  const rows = sorted.flatMap((statement) =>
    statement.rows.map((row) => ({ ...row, file: statement.name })),
  );
  const breaks: Break[] = [];
  for (const [index, statement] of sorted.entries()) {
    const previous = sorted[index - 1];
    if (!previous || previous.closing === null || statement.opening === null) continue;
    if (Math.abs(previous.closing - statement.opening) >= 0.005)
      breaks.push({
        from: previous.name,
        to: statement.name,
        closing: previous.closing,
        opening: statement.opening,
      });
  }
  return {
    rows,
    files: sorted.map((statement) => ({
      name: statement.name,
      rows: statement.rows.filter((row) => !row.marker).length,
      opening: statement.opening,
      closing: statement.closing,
    })),
    debit: round(rows.reduce((sum, row) => sum + (row.debit ?? 0), 0)),
    credit: round(rows.reduce((sum, row) => sum + (row.credit ?? 0), 0)),
    payments: rows.filter((row) => !row.marker).length,
    opening: sorted[0]?.opening ?? null,
    closing: sorted.at(-1)?.closing ?? null,
    off: rows.flatMap((row, index) => (row.check === "off" ? [index] : [])),
    checked: rows.filter((row) => row.check === "ok" || row.check === "off").length,
    breaks,
  };
}

/** 2026-02-05, which every spreadsheet reads the same way. */
export function isoDate(day: Day): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${day.year}-${pad(day.month)}-${pad(day.day)}`;
}

/** An amount as the page shows it: 1,234.50. */
export function money(value: number | null): string {
  if (value === null) return "";
  return value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export function checkText(row: Transaction): string {
  if (row.check === "ok") return "OK";
  return row.check === "off" ? `Off by ${money(Math.abs(row.difference))}` : "";
}

/** The columns of the result: a reference and a file only when there is something to show. */
export function headings(joined: Joined): string[] {
  const reference = joined.rows.some((row) => row.reference !== "");
  return [
    "Date",
    "Description",
    ...(reference ? ["Reference"] : []),
    "Debit",
    "Credit",
    "Balance",
    "Check",
    ...(joined.files.length > 1 ? ["File"] : []),
  ];
}

const amountCell = (value: number | null): WriteCell =>
  value === null
    ? { text: "" }
    : { text: money(value), number: { value, decimals: 2, grouped: true } };

function cellsOf(row: JoinedRow, columns: readonly string[]): WriteCell[] {
  const cells: Record<string, WriteCell> = {
    Date: row.date
      ? {
          text: isoDate(row.date),
          date: dateToSerial(row.date.year, row.date.month, row.date.day),
        }
      : { text: row.dateText },
    Description: { text: row.description },
    Reference: { text: row.reference },
    Debit: amountCell(row.debit),
    Credit: amountCell(row.credit),
    Balance: amountCell(row.balance),
    Check: { text: checkText(row) },
    File: { text: row.file },
  };
  return columns.map((column) => ({
    ...(cells[column] ?? { text: "" }),
    ...(row.check === "off" ? { tone: "warning" as const } : {}),
  }));
}

/** The rows as the page shows them. */
export function previewRows(joined: Joined): string[][] {
  const columns = headings(joined);
  return joined.rows
    .slice(0, PREVIEW_ROWS)
    .map((row, index) => [String(index + 1), ...cellsOf(row, columns).map((cell) => cell.text)]);
}

/** Every file of the workbook: the transactions, and a summary of each statement. */
export function toWorkbook(joined: Joined): Record<string, string> {
  const columns = headings(joined);
  const head = (names: readonly string[]) => ({
    cells: names.map((text): WriteCell => ({ text, tone: "header" })),
  });
  const transactions: WriteSheet = {
    name: "Transactions",
    columns: columns.length,
    frozenRows: 1,
    rows: [head(columns), ...joined.rows.map((row) => ({ cells: cellsOf(row, columns) }))],
  };
  const count = (value: number): WriteCell => ({
    text: String(value),
    number: { value, decimals: 0, grouped: false },
  });
  const summary: WriteSheet = {
    name: "Summary",
    columns: 4,
    frozenRows: 1,
    rows: [
      head(["Statement", "Transactions", "Opening balance", "Closing balance"]),
      ...joined.files.map((file) => ({
        cells: [
          { text: file.name },
          count(file.rows),
          amountCell(file.opening),
          amountCell(file.closing),
        ],
      })),
      { cells: [] },
      { cells: [{ text: "Total debits" }, amountCell(joined.debit)] },
      { cells: [{ text: "Total credits" }, amountCell(joined.credit)] },
      { cells: [{ text: "Rows that do not add up" }, count(joined.off.length)] },
    ],
  };
  return workbookFiles([transactions, summary]);
}

/** The transactions as CSV: UTF-8 with a byte order mark, CRLF line ends, dates as 2026-02-05. */
export function toCsv(joined: Joined): string {
  const columns = headings(joined);
  const lines = [columns.map((text) => csvField({ text })).join(",")];
  for (const row of joined.rows)
    lines.push(
      cellsOf(row, columns)
        .map(({ text, number }) => csvField(number ? { text, number } : { text }))
        .join(","),
    );
  return `\uFEFF${lines.join("\r\n")}\r\n`;
}

/** `january.pdf` becomes `january.xlsx`; several statements become `bank-statements.xlsx`. */
export function outputName(names: readonly string[], extension: "xlsx" | "csv"): string {
  const base =
    names.length === 1 ? (names[0] ?? "").replace(/\.pdf$/i, "").trim() : "bank-statements";
  return `${base || "bank-statement"}.${extension}`;
}

/** True when no page holds a single word: a scan, most likely. */
export function hasNoText(pages: readonly PageWords[]): boolean {
  return pages.every((page) => page.words.every((word) => word.text.trim() === ""));
}
