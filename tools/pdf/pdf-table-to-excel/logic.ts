// Pure logic of "PDF Table to Excel": the file and page rules, then the words of each page, with
// their positions as PDF.js reports them, turned into a table. Words on one baseline make a line;
// words close together make a cell; the gaps that run down the whole table split the columns; a
// line with no number that only continues the line above joins it; a header repeated at the top of
// every page is kept once. The table is then written as an Excel workbook (the XML files of an
// .xlsx, which worker.ts zips with fflate, ADR 0064) or as CSV. No DOM, no network and no
// top-level statements (docs/tool-contract.md).

export const LIMITS = {
  /** 50 MB, one PDF at a time, as PDF to Text allows. */
  maxInputBytes: 50 * 1024 * 1024,
  maxFiles: 1,
} as const;

/** PDF.js's data files, served from this site (ADR 0057). Keep the version in step with pdfjs-dist. */
export const PDFJS_ASSETS = "/vendor/pdfjs/6.3.289/";

/** How many rows the page shows before the download. */
export const PREVIEW_ROWS = 100;

/** Excel's own limit for the text of one cell. */
export const MAX_CELL_CHARS = 32_767;

export type Which = "all" | "chosen";

/** Kept for the manifest's input schema. */
export interface Input {
  which: Which;
  pages: string;
  joinPages: boolean;
  joinWrapped: boolean;
}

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

/** A, B, …, Z, AA, AB, …: the letters of a spreadsheet column, counted from 0. */
export function columnName(index: number): string {
  let name = "";
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) {
    name = String.fromCharCode(65 + ((n - 1) % 26)) + name;
  }
  return name;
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

// ---- XLSX ---------------------------------------------------------------------------------

/** True for a character XML 1.0 allows: tab, line breaks, and the rest of Unicode but its holes. */
const allowedInXml = (code: number) =>
  code === 0x9 ||
  code === 0xa ||
  code === 0xd ||
  (code >= 0x20 && code <= 0xd7ff) ||
  (code >= 0xe000 && code <= 0xfffd) ||
  code >= 0x10000;

/** Text made safe for XML: the special characters as entities, and no character XML forbids. */
export function xmlText(text: string): string {
  const kept: string[] = [];
  for (const char of text) if (allowedInXml(char.codePointAt(0) ?? 0)) kept.push(char);
  return kept
    .join("")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

/** A sheet name Excel accepts: no : \ / ? * [ ], at most 31 characters, unique in the workbook. */
export function sheetName(name: string, taken: ReadonlySet<string>): string {
  const base =
    name
      .replace(/[:\\/?*[\]]/g, " ")
      .trim()
      .slice(0, 31) || "Sheet";
  let candidate = base;
  for (let n = 2; taken.has(candidate.toLowerCase()); n++) {
    const suffix = ` (${n})`;
    candidate = `${base.slice(0, 31 - suffix.length)}${suffix}`;
  }
  return candidate;
}

const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const MAIN = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const PACKAGE_REL = "http://schemas.openxmlformats.org/package/2006/relationships";

/**
 * The cell styles: 0 General, 1 #,##0.00 (built-in format 4), 2 #,##0 (built-in format 3), so a
 * number written with grouping or two decimals keeps that look.
 */
const STYLES = `${XML}<styleSheet xmlns="${MAIN}"><fonts count="1"><font><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="3"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="4" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="3" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;

const styleOf = (number: NonNullable<Cell["number"]>) =>
  number.decimals === 2 ? 1 : number.decimals === 0 && number.grouped ? 2 : 0;

/** One worksheet's XML: column widths from the longest text, then every cell of every row. */
export function sheetXml(table: Table): string {
  const widths = Array.from({ length: table.columns }, (_, col) => {
    let longest = 0;
    for (const row of table.rows) longest = Math.max(longest, row.cells[col]?.text.length ?? 0);
    return Math.min(60, Math.max(8, longest + 2));
  });
  const cols =
    widths.length === 0
      ? ""
      : `<cols>${widths
          .map(
            (width, col) =>
              `<col min="${col + 1}" max="${col + 1}" width="${width}" customWidth="1"/>`,
          )
          .join("")}</cols>`;
  const rows = table.rows
    .map((row, r) => {
      const cells = row.cells
        .map((c, col) => {
          const ref = `${columnName(col)}${r + 1}`;
          if (c.number) {
            const style = styleOf(c.number);
            return `<c r="${ref}"${style ? ` s="${style}"` : ""}><v>${numberText(c.number)}</v></c>`;
          }
          if (c.text === "") return "";
          return `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${xmlText(c.text)}</t></is></c>`;
        })
        .join("");
      return `<row r="${r + 1}">${cells}</row>`;
    })
    .join("");
  return `${XML}<worksheet xmlns="${MAIN}">${cols}<sheetData>${rows}</sheetData></worksheet>`;
}

/** Every file of the .xlsx package, by its path inside the ZIP. */
export function xlsxFiles(tables: readonly Table[]): Record<string, string> {
  const taken = new Set<string>();
  const names = tables.map((table) => {
    const name = sheetName(table.name, taken);
    taken.add(name.toLowerCase());
    return name;
  });
  const files: Record<string, string> = {
    "[Content_Types].xml": `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${tables
      .map(
        (_, i) =>
          `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`,
      )
      .join("")}</Types>`,
    "_rels/.rels": `${XML}<Relationships xmlns="${PACKAGE_REL}"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    "xl/workbook.xml": `${XML}<workbook xmlns="${MAIN}" xmlns:r="${REL}"><sheets>${names
      .map((name, i) => `<sheet name="${xmlText(name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`)
      .join("")}</sheets></workbook>`,
    "xl/_rels/workbook.xml.rels": `${XML}<Relationships xmlns="${PACKAGE_REL}">${tables
      .map(
        (_, i) =>
          `<Relationship Id="rId${i + 1}" Type="${REL}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`,
      )
      .join(
        "",
      )}<Relationship Id="rId${tables.length + 1}" Type="${REL}/styles" Target="styles.xml"/></Relationships>`,
    "xl/styles.xml": STYLES,
  };
  for (const [i, table] of tables.entries())
    files[`xl/worksheets/sheet${i + 1}.xml`] = sheetXml(table);
  return files;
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
