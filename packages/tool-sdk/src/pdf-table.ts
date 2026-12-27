// Finding a table in the words of a PDF page (ADR 0090). Words on one baseline make a line; words
// close together make a cell; the gaps that run down the whole table split the columns; a line with
// no number that only continues the line above joins it; a header repeated at the top of every page
// is kept once. PDF Table to Excel and Bank Statement PDF to Excel share it, each with its own
// worker that reads the words with PDF.js. Pure: no DOM, no Node, no network.

/** Excel's own limit for the text of one cell. */
export const MAX_CELL_CHARS = 32_767;

/** A piece of text on a page: where its baseline starts, measured from the top left, and its size. */
export interface Word {
  text: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface PageWords {
  page: number;
  width: number;
  words: Word[];
}

/** Words closer than this, in parts of the text's height, are in the same cell. */
export const CELL_GAP = 0.7;
/** Baselines closer than this, in parts of the text's height, are on the same line. */
const LINE_SLACK = 0.5;
/** A line that continues the one above starts no further below it than this many line heights. */
const WRAP_DISTANCE = 2;

/** A run of words that belong in one cell. */
export interface Phrase {
  text: string;
  x0: number;
  x1: number;
}

/** One line of a page: its baseline, its text height and its phrases from left to right. */
export interface Line {
  page: number;
  y: number;
  height: number;
  phrases: Phrase[];
}

/** The words of a page grouped into lines, top to bottom, and each line into phrases. */
export function pageLines(page: PageWords): Line[] {
  const words = page.words
    .filter((word) => word.text.trim() !== "" && word.height > 0 && Number.isFinite(word.x))
    .sort((a, b) => a.y - b.y || a.x - b.x);
  const groups: Word[][] = [];
  for (const word of words) {
    const group = groups.at(-1);
    const first = group?.[0];
    if (
      group &&
      first &&
      Math.abs(word.y - first.y) <= LINE_SLACK * Math.min(word.height, first.height)
    ) {
      group.push(word);
    } else {
      groups.push([word]);
    }
  }
  return groups.map((group) => {
    const sorted = [...group].sort((a, b) => a.x - b.x);
    const height = Math.max(...sorted.map((word) => word.height));
    const phrases: Phrase[] = [];
    for (const word of sorted) {
      const last = phrases.at(-1);
      const gap = last ? word.x - last.x1 : Number.POSITIVE_INFINITY;
      if (last && gap < CELL_GAP * word.height) {
        const space =
          gap > 0.1 * word.height && !last.text.endsWith(" ") && !word.text.startsWith(" ");
        last.text += (space ? " " : "") + word.text;
        last.x1 = Math.max(last.x1, word.x + word.width);
      } else {
        phrases.push({ text: word.text, x0: word.x, x1: word.x + word.width });
      }
    }
    for (const phrase of phrases) phrase.text = phrase.text.replace(/\s+/g, " ").trim();
    return { page: page.page, y: sorted[0]?.y ?? 0, height, phrases };
  });
}

/** A column of the table: where it runs across the page. */
export interface Column {
  x0: number;
  x1: number;
}

/**
 * The columns of a set of lines: the stretches of the page that the phrases of the table's lines
 * cover, split by the gaps that run down the whole table. A table line has two phrases or more;
 * a gap may be crossed by up to a tenth of them, so one wide title does not join two columns.
 */
export function findColumns(lines: readonly Line[]): Column[] {
  const table = lines.filter((line) => line.phrases.length >= 2);
  if (table.length === 0) return [{ x0: 0, x1: Number.POSITIVE_INFINITY }];
  let left = Number.POSITIVE_INFINITY;
  let right = Number.NEGATIVE_INFINITY;
  for (const line of table)
    for (const phrase of line.phrases) {
      left = Math.min(left, phrase.x0);
      right = Math.max(right, phrase.x1);
    }
  const start = Math.floor(left);
  const bins = new Array<number>(Math.max(1, Math.ceil(right) - start + 1)).fill(0);
  for (const line of table)
    for (const phrase of line.phrases) {
      const from = Math.max(0, Math.floor(phrase.x0) - start);
      const to = Math.min(bins.length - 1, Math.ceil(phrase.x1) - start - 1);
      for (let bin = from; bin <= Math.max(from, to); bin++) bins[bin] = (bins[bin] ?? 0) + 1;
    }
  const crossing = Math.floor(table.length / 10);
  const columns: Column[] = [];
  let open = -1;
  for (let bin = 0; bin <= bins.length; bin++) {
    const covered = bin < bins.length && (bins[bin] ?? 0) > crossing;
    if (covered && open < 0) open = bin;
    if (!covered && open >= 0) {
      columns.push({ x0: start + open, x1: start + bin });
      open = -1;
    }
  }
  return columns.length > 0 ? columns : [{ x0: left, x1: right }];
}

/** The column a phrase belongs to: the one it overlaps most, or else the nearest. */
export function columnOf(phrase: Phrase, columns: readonly Column[]): number {
  let best = 0;
  let bestScore = Number.NEGATIVE_INFINITY;
  for (const [index, column] of columns.entries()) {
    const overlap = Math.min(phrase.x1, column.x1) - Math.max(phrase.x0, column.x0);
    const score =
      overlap > 0
        ? overlap
        : -Math.min(Math.abs(phrase.x0 - column.x1), Math.abs(column.x0 - phrase.x1));
    if (score > bestScore) {
      bestScore = score;
      best = index;
    }
  }
  return best;
}

/** A cell as it is written: its text, and its value when it is a number. */
export interface Cell {
  text: string;
  /** The number, when the text is one, with the decimals it was written with. */
  number?: { value: number; decimals: number; grouped: boolean };
}

export interface Row {
  page: number;
  cells: Cell[];
}

/**
 * The number a cell's text holds, or null. It reads 1234.5, 1,234.56, the Indian 1,23,456.78,
 * a leading or trailing minus, (12.00) as minus 12, and a leading $, €, £, ₹, ¥ or Rs. A number
 * with a leading zero, more than 15 digits, a percent sign, or Cr or Dr after it stays text, and so
 * does every date and time: the tool never guesses what those mean.
 */
export function parseNumber(text: string): Cell["number"] | null {
  let s = text.trim().replace(/\u2212/g, "-");
  let negative = false;
  if (/^\(.*\)$/.test(s)) {
    negative = true;
    s = s.slice(1, -1).trim();
  }
  if (s.startsWith("-")) {
    negative = !negative;
    s = s.slice(1).trim();
  } else if (s.endsWith("-")) {
    negative = !negative;
    s = s.slice(0, -1).trim();
  }
  s = s
    .replace(/^(?:rs\.?|[$€£₹¥])\s*/i, "")
    .replace(/\s*[$€£₹¥]$/, "")
    .trim();
  if (s.startsWith("-")) {
    negative = !negative;
    s = s.slice(1).trim();
  }
  const western = /^\d{1,3}(?:,\d{3})+(?:\.\d+)?$/;
  const indian = /^\d{1,2}(?:,\d{2})+,\d{3}(?:\.\d+)?$/;
  const plain = /^\d+(?:\.\d+)?$/;
  const grouped = western.test(s) || indian.test(s);
  if (!grouped && !plain.test(s)) return null;
  const digits = s.replace(/,/g, "");
  const [whole = "", fraction = ""] = digits.split(".");
  if (whole.length > 1 && whole.startsWith("0")) return null;
  if (whole.length + fraction.length > 15) return null;
  const value = Number(digits) * (negative ? -1 : 1);
  if (!Number.isFinite(value)) return null;
  return { value: Object.is(value, -0) ? 0 : value, decimals: fraction.length, grouped };
}

const cell = (text: string): Cell => {
  const number = parseNumber(text);
  return number ? { text, number } : { text };
};

const isEmpty = (row: readonly Cell[]) => row.every((c) => c.text === "");

/** The text of a row's cells, for comparing two rows. */
const rowKey = (row: Row) => row.cells.map((c) => c.text.toLowerCase()).join("\u0000");

export interface Options {
  joinPages: boolean;
  joinWrapped: boolean;
}

export interface Table {
  name: string;
  rows: Row[];
  columns: number;
}

/** The lines of one table cut into rows of cells, one cell per column. */
function rowsOf(
  lines: readonly Line[],
  columns: readonly Column[],
): { rows: Row[]; lines: Line[] } {
  const rows: Row[] = [];
  const kept: Line[] = [];
  for (const line of lines) {
    const texts = columns.map(() => "");
    for (const phrase of line.phrases) {
      const index = columnOf(phrase, columns);
      texts[index] = texts[index] ? `${texts[index]} ${phrase.text}` : phrase.text;
    }
    const cells = texts.map((text) => cell(text.slice(0, MAX_CELL_CHARS)));
    if (isEmpty(cells)) continue;
    rows.push({ page: line.page, cells });
    kept.push(line);
  }
  return { rows, lines: kept };
}

/**
 * Lines that only continue the line above joined to it: a line with no number, nothing in the
 * column most rows fill first, close below a line of the table.
 */
function joinWrapped(rows: Row[], lines: readonly Line[]): Row[] {
  if (rows.length === 0) return rows;
  const width = rows[0]?.cells.length ?? 0;
  let anchor = -1;
  for (let col = 0; col < width && anchor < 0; col++) {
    const filled = rows.filter((row) => (row.cells[col]?.text ?? "") !== "").length;
    if (filled * 2 >= rows.length) anchor = col;
  }
  if (anchor < 0) return rows;
  const out: Row[] = [];
  const outLines: Line[] = [];
  for (const [index, row] of rows.entries()) {
    const line = lines[index];
    const previous = out.at(-1);
    const previousLine = outLines.at(-1);
    const continues =
      !!previous &&
      !!previousLine &&
      !!line &&
      line.page === previousLine.page &&
      (row.cells[anchor]?.text ?? "") === "" &&
      row.cells.every((c) => !c.number) &&
      previous.cells.filter((c) => c.text !== "").length >= 2 &&
      line.y - previousLine.y <= WRAP_DISTANCE * Math.max(line.height, previousLine.height) * 1.2;
    if (continues && previous) {
      previous.cells = previous.cells.map((c, col) => {
        const more = row.cells[col]?.text ?? "";
        if (more === "") return c;
        return cell(c.text === "" ? more : `${c.text} ${more}`);
      });
      if (line) outLines[outLines.length - 1] = line;
    } else {
      out.push({ page: row.page, cells: row.cells.map((c) => ({ ...c })) });
      if (line) outLines.push(line);
    }
  }
  return out;
}

/** Columns that no row fills are dropped. */
function dropEmptyColumns(rows: Row[]): { rows: Row[]; columns: number } {
  const width = Math.max(0, ...rows.map((row) => row.cells.length));
  const keep: number[] = [];
  for (let col = 0; col < width; col++)
    if (rows.some((row) => (row.cells[col]?.text ?? "") !== "")) keep.push(col);
  return {
    rows: rows.map((row) => ({
      page: row.page,
      cells: keep.map((col) => row.cells[col] ?? { text: "" }),
    })),
    columns: keep.length,
  };
}

/** The header of a table: its first row with two cells or more and no number in it. */
function headerOf(rows: readonly Row[]): Row | null {
  return (
    rows.find(
      (row) =>
        row.cells.filter((c) => c.text !== "").length >= 2 && row.cells.every((c) => !c.number),
    ) ?? null
  );
}

function buildTable(
  name: string,
  lines: readonly Line[],
  options: Options,
  dropHeaders: boolean,
): Table {
  const columns = findColumns(lines);
  const cut = rowsOf(lines, columns);
  let rows = options.joinWrapped ? joinWrapped(cut.rows, cut.lines) : cut.rows;
  if (dropHeaders) {
    const header = headerOf(rows);
    if (header) {
      const key = rowKey(header);
      rows = rows.filter(
        (row) => row === header || row.page === header.page || rowKey(row) !== key,
      );
    }
  }
  const tidy = dropEmptyColumns(rows);
  return { name, rows: tidy.rows, columns: tidy.columns };
}

/**
 * The tables of the pages read: one table of every page, with a header repeated on later pages
 * kept once, or one table a page. Pages with no text give no table.
 */
export function buildTables(pages: readonly PageWords[], options: Options): Table[] {
  const withText = pages.filter((page) => page.words.some((word) => word.text.trim() !== ""));
  if (options.joinPages) {
    const lines = withText.flatMap(pageLines);
    if (lines.length === 0) return [];
    return [buildTable("Table", lines, options, true)];
  }
  return withText
    .map((page) => buildTable(`Page ${page.page}`, pageLines(page), options, false))
    .filter((table) => table.rows.length > 0);
}

/** True when no page holds a single letter, digit or sign: a scanned PDF, most likely. */
export function hasNoText(pages: readonly PageWords[]): boolean {
  return pages.every((page) => page.words.every((word) => word.text.trim() === ""));
}

/** The pages with no text at all, for a note under the result. */
export function emptyPages(pages: readonly PageWords[]): number[] {
  return pages
    .filter((page) => page.words.every((word) => word.text.trim() === ""))
    .map((page) => page.page);
}

/**
 * For the preview: each column is figures (end) when at least half of its filled cells are numbers,
 * so a column of amounts under one header word still lines up right; otherwise text (start).
 */
export function columnAlign(table: Table): ("start" | "end")[] {
  return Array.from({ length: table.columns }, (_, col) => {
    let numbers = 0;
    let texts = 0;
    for (const row of table.rows) {
      const c = row.cells[col];
      if (!c || c.text === "") continue;
      if (c.number) numbers++;
      else texts++;
    }
    return numbers > 0 && numbers >= texts ? "end" : "start";
  });
}

/** A number as written in a file: no grouping, its own decimals, a dot. */
export function numberText(number: NonNullable<Cell["number"]>): string {
  return number.value.toFixed(number.decimals);
}

// ---- CSV ----------------------------------------------------------------------------------

/**
 * One CSV field (RFC 4180): quoted when it holds a comma, a quote, a line break or spaces at its
 * ends. Text that starts with =, +, -, @, a tab or a carriage return gets a ' in front, so a
 * spreadsheet never runs it as a formula; numbers are written plainly.
 */
export function csvField(c: Cell): string {
  if (c.number) return numberText(c.number);
  let text = c.text;
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  if (/[",\r\n]/.test(text) || text !== text.trim()) return `"${text.replaceAll('"', '""')}"`;
  return text;
}

/** The tables as one CSV file, one after another: UTF-8 with a byte order mark, CRLF line ends. */
export function toCsv(tables: readonly Table[]): string {
  const lines: string[] = [];
  for (const table of tables)
    for (const row of table.rows) lines.push(row.cells.map(csvField).join(","));
  return lines.length === 0 ? "" : `\uFEFF${lines.join("\r\n")}\r\n`;
}
