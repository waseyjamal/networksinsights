// The reading half of "Compare Two Excel Files": a sheet of a workbook, or a CSV file, becomes rows
// of cells that each hold what is shown and what is compared. Pure: worker.ts unpacks the files.

import {
  type FormatOptions,
  formatNumber,
  isDateFormat,
  serialToParts,
} from "@networksinsights/tool-sdk/number-format";
import {
  MAX_SHEET_CELLS,
  readSheet,
  showValue,
  type Workbook,
} from "@networksinsights/tool-sdk/xlsx";

/** One cell. Two cells are the same when their keys are, whatever their number formats. */
export interface Cell {
  text: string;
  key: string;
}

/** A row by column number; a column that is empty in this row is missing. */
export type RowCells = readonly (Cell | undefined)[];

export interface Table {
  name: string;
  rows: { row: number; cells: RowCells }[];
  /** How many columns the widest row has. */
  width: number;
  /** The index in `rows` of the row that names the columns, or -1. */
  header: number;
}

/** A number written the plain way: no leading zeros, which belong to codes, and at most 15 digits. */
const PLAIN_NUMBER = /^-?(?:0|[1-9]\d*)(?:\.\d+)?$/;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** What a text is compared by: the number it spells, or its characters. */
export function textKey(text: string): string {
  const trimmed = text.trim();
  if (trimmed === "") return "";
  if (PLAIN_NUMBER.test(trimmed) && trimmed.replace(/\D/g, "").length <= 15)
    return numberKey(Number(trimmed));
  if (ISO_DATE.test(trimmed)) return `d:${trimmed}`;
  if (/^(?:true|false)$/i.test(trimmed)) return `b:${trimmed.toUpperCase()}`;
  return `t:${text}`;
}

/** Fourteen digits, so 0.1 + 0.2 is 0.3: what a formula leaves behind is not a change. */
const numberKey = (value: number) => `n:${Number(value.toPrecision(14))}`;

const pad = (value: number) => String(value).padStart(2, "0");

function dateKey(serial: number, date1904: boolean): string {
  const at = serialToParts(serial, date1904);
  if (!at) return numberKey(serial);
  const seconds = Math.round(at.ms / 1000);
  const time =
    seconds === 0
      ? ""
      : ` ${pad(Math.floor(seconds / 3600))}:${pad(Math.floor(seconds / 60) % 60)}:${pad(seconds % 60)}`;
  return `d:${at.year}-${pad(at.month)}-${pad(at.day)}${time}`;
}

/** One sheet of a workbook as a table. */
export function sheetTable(book: Workbook, index: number, options: FormatOptions): Table {
  const sheet = readSheet(book, index, true);
  const dates = book.styles.map((style) => isDateFormat(style.format));
  let width = 0;
  const rows = sheet.rows.map(({ row, cells }) => {
    const out: (Cell | undefined)[] = [];
    for (const { col, value, style } of cells) {
      if (value === null || value === "") continue;
      const format = book.styles[style]?.format ?? "General";
      const { text } = showValue(value, format, options);
      const isDate = dates[style] === true;
      const key =
        typeof value === "number"
          ? isDate
            ? dateKey(value, book.date1904)
            : numberKey(value)
          : typeof value === "string"
            ? textKey(value)
            : typeof value === "boolean"
              ? `b:${value ? "TRUE" : "FALSE"}`
              : `e:${value.error}`;
      if (key === "") continue;
      // A date is shown the way it is compared, so no region decides which day 02/03 is.
      const shown = isDate && key.startsWith("d:") ? key.slice(2) : text.trim();
      out[col] = {
        text: shown || (typeof value === "number" ? plainNumber(value, options) : String(value)),
        key,
      };
      width = Math.max(width, col + 1);
    }
    return { row: row + 1, cells: out };
  });
  return finish(sheet.name, rows, width);
}

const plainNumber = (value: number, options: FormatOptions) =>
  formatNumber(value, "General", options).text;

function finish(name: string, all: Table["rows"], width: number): Table {
  const rows = all.filter((row) => row.cells.some((cell) => cell !== undefined));
  return { name, rows, width, header: findHeader(rows) };
}

/**
 * The row that names the columns: the first of the first rows that fills nearly the whole width with
 * different texts and no figures. Titles above it are short of that; data rows hold numbers.
 */
export function findHeader(rows: Table["rows"]): number {
  const first = rows.slice(0, 20);
  const filled = (row: RowCells) => row.filter((cell) => cell !== undefined).length;
  const widest = Math.max(0, ...first.map(({ cells }) => filled(cells)));
  if (rows.length < 2) return -1;
  return first.findIndex(({ cells }) => {
    const texts = cells.filter((cell) => cell !== undefined);
    return (
      texts.length >= Math.max(1, Math.ceil(widest * 0.7)) &&
      texts.every((cell) => cell.key.startsWith("t:")) &&
      new Set(texts.map((cell) => cell.key.toLowerCase())).size === texts.length
    );
  });
}

// ---- CSV --------------------------------------------------------------------------------------

/** The text of a CSV file: UTF-8, UTF-16 with a byte order mark, or else Windows-1252. */
export function decodeCsv(bytes: Uint8Array): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder("utf-16be").decode(bytes);
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("windows-1252").decode(bytes);
  }
}

/** The character between the fields: the one the first lines hold most evenly, outside quotes. */
export function findDelimiter(text: string): string {
  const lines: Record<string, number>[] = [{}];
  let quoted = false;
  for (let i = 0; i < Math.min(text.length, 20_000) && lines.length <= 10; i++) {
    const char = text[i] as string;
    if (char === '"') quoted = !quoted;
    else if (quoted) continue;
    else if (char === "\n") lines.push({});
    else if (",;\t|".includes(char)) {
      const line = lines[lines.length - 1] as Record<string, number>;
      line[char] = (line[char] ?? 0) + 1;
    }
  }
  const full = lines.filter((line) => Object.keys(line).length > 0);
  let best = ",";
  let most = 0;
  for (const char of [",", ";", "\t", "|"]) {
    const counts = full.map((line) => line[char] ?? 0);
    const lowest = Math.min(...counts);
    const score = counts.length === 0 ? 0 : lowest + (counts.every((n) => n === lowest) ? 0.5 : 0);
    if (lowest > 0 && score > most) {
      best = char;
      most = score;
    }
  }
  return best;
}

/** A CSV file as a table (RFC 4180: quoted fields hold delimiters, line breaks and "" for a quote). */
export function csvTable(name: string, source: string): Table | "tooManyCells" {
  const text = source.replace(/^\uFEFF/, "");
  const delimiter = findDelimiter(text);
  const rows: Table["rows"] = [];
  let cells: (Cell | undefined)[] = [];
  let column = 0;
  let row = 1;
  let width = 0;
  let count = 0;
  let at = 0;
  const add = (value: string) => {
    const key = textKey(value);
    if (key !== "") {
      cells[column] = { text: value.trim(), key };
      width = Math.max(width, column + 1);
      count++;
    }
    column++;
  };
  const endRow = () => {
    rows.push({ row, cells });
    cells = [];
    column = 0;
    row++;
  };
  while (at < text.length) {
    let value: string;
    if (text[at] === '"') {
      value = "";
      at++;
      for (;;) {
        const quote = text.indexOf('"', at);
        if (quote === -1) {
          value += text.slice(at);
          at = text.length;
          break;
        }
        value += text.slice(at, quote);
        at = quote + 1;
        if (text[at] !== '"') break;
        value += '"';
        at++;
      }
    } else value = "";
    const start = at;
    while (at < text.length && text[at] !== delimiter && text[at] !== "\n" && text[at] !== "\r")
      at++;
    add(value + text.slice(start, at));
    if (count > MAX_SHEET_CELLS) return "tooManyCells";
    if (text[at] === delimiter) {
      at++;
      if (at === text.length) add("");
      continue;
    }
    if (text[at] === "\r" && text[at + 1] === "\n") at++;
    at++;
    endRow();
  }
  if (column > 0) endRow();
  return finish(name, rows, width);
}
