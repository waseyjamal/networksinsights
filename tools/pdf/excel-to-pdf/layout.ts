// The page layout of "Excel to PDF Converter": a sheet of cells becomes pages of marks (filled
// boxes, lines, pictures and text) that worker.ts draws with pdf-lib. Columns, rows and pictures get
// their places in points first; then the sheet is cut into pages, and each page draws the cells that
// touch it, clipped to its area, so a merged cell or a long text runs on across a page break the
// way it does on paper. Pure: it measures text through a `Measurer`, so tests need no fonts.

import type { Region } from "@networksinsights/tool-sdk/number-format";
import {
  type Family,
  type FontKey,
  familyClass,
  isDevanagari,
  joins,
  type Measurer,
  monoSymbol,
  scriptName,
} from "@networksinsights/tool-sdk/pdf-fonts";
import {
  type BorderLine,
  type CellStyle,
  type Font,
  type Picture,
  type Range,
  type Sheet,
  type SheetCell,
  type Side,
  showValue,
  tinted,
  type Workbook,
} from "@networksinsights/tool-sdk/xlsx";

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** One thing to draw. Points from the top left corner of the page; text by its baseline. */
export type Mark =
  | ({ kind: "rect"; color: string } & Box)
  | {
      kind: "line";
      x1: number;
      y1: number;
      x2: number;
      y2: number;
      width: number;
      color: string;
      dash: "solid" | "dashed" | "dotted";
    }
  | ({ kind: "image"; path: string } & Box)
  | {
      kind: "text";
      x: number;
      y: number;
      text: string;
      font: FontKey;
      size: number;
      color: string;
      /** Slanted by the drawer: the font has no italic of its own. */
      skew: boolean;
      /** Shaped text whose typed order is worth keeping for copying. */
      actualText: boolean;
      /** Degrees counter-clockwise around the start of the baseline. */
      angle: number;
    }
  | ({ kind: "clip" } & Box)
  | { kind: "unclip" };

export interface PdfPage {
  width: number;
  height: number;
  marks: Mark[];
}

export type Fit = "width" | "file" | "actual";
export type PaperName = "auto" | "a4" | "a3" | "letter" | "legal";
export type Orientation = "auto" | "portrait" | "landscape";

export interface LayoutOptions {
  fit: Fit;
  paper: PaperName;
  orientation: Orientation;
  gridLines: boolean;
  region: Region;
  /** For the codes of headers and footers. */
  fileName: string;
  date: string;
  time: string;
}

/** What could not be drawn, counted for the notes under the result. */
export interface Tally {
  missing: Record<string, number>;
  unsaved: number;
}

const PAPERS: Record<Exclude<PaperName, "auto">, [number, number]> = {
  a4: [595.28, 841.89],
  a3: [841.89, 1190.55],
  letter: [612, 792],
  legal: [612, 1008],
};

/** Excel's paper numbers, in points. */
const PAPER_NUMBERS: Record<number, [number, number]> = {
  1: PAPERS.letter,
  3: [792, 1224],
  5: PAPERS.legal,
  7: [522, 756],
  8: PAPERS.a3,
  9: PAPERS.a4,
  11: [419.53, 595.28],
  12: [728.5, 1031.81],
  13: [515.91, 728.5],
};

// ---- Fonts ------------------------------------------------------------------------------------

/**
 * How much smaller the Noto font is set so that a line is as wide as in the font it stands in for:
 * the widths of their digits compared. Calibri's digits are 0.507 of its size, Noto Sans's 0.572.
 */
function sizeFactor(name: string, family: Family): number {
  const lower = name.toLowerCase();
  if (family === "mono") return 0.98;
  if (/calibri|carlito|narrow|candara|corbel|gill/.test(lower)) return 0.886;
  if (family === "serif") return /cambria|georgia/.test(lower) ? 0.97 : 0.893;
  return 0.96;
}

function fontKey(family: Family, bold: boolean, italic: boolean): { key: FontKey; skew: boolean } {
  if (family === "mono") return { key: bold ? "mono-bold" : "mono", skew: italic };
  const look = `${bold ? "-bold" : ""}${italic ? "-italic" : ""}`;
  return { key: `${family}${look}` as FontKey, skew: false };
}

interface Piece {
  text: string;
  key: FontKey;
  skew: boolean;
  size: number;
  color: string;
  underline: boolean;
  strike: boolean;
  shaped: boolean;
  width: number;
}

interface Env {
  measurer: Measurer;
  tally: Tally;
}

/** A text of one look, cut where the font has to change. */
function piecesOf(text: string, font: Font, color: string, env: Env): Piece[] {
  const family = familyClass(font.name);
  const size = font.size * sizeFactor(font.name, family);
  const own = fontKey(family, font.bold, font.italic);
  const deva: FontKey = font.bold ? "deva-bold" : "deva";
  const pieces: Piece[] = [];
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0;
    if (code < 32) continue;
    const last = pieces.at(-1);
    let key = own.key;
    let skew = own.skew;
    if (last && joins(code)) {
      key = last.key;
      skew = last.skew;
    } else if (isDevanagari(code)) {
      key = deva;
      skew = font.italic;
    } else if (!env.measurer.has(code, own.key)) {
      const spare: FontKey = font.bold ? "mono-bold" : "mono";
      if (monoSymbol(code) && env.measurer.has(code, spare)) key = spare;
      else if (env.measurer.has(code, "sans")) key = "sans";
      else {
        const script = scriptName(code);
        env.tally.missing[script] = (env.tally.missing[script] ?? 0) + 1;
      }
    }
    if (last && last.key === key && last.skew === skew) last.text += char;
    else
      pieces.push({
        text: char,
        key,
        skew,
        size,
        color,
        underline: font.underline,
        strike: font.strike,
        shaped: key === "deva" || key === "deva-bold",
        width: 0,
      });
  }
  for (const piece of pieces) piece.width = env.measurer.width(piece.text, piece.key, size);
  return pieces;
}

const widthOf = (pieces: readonly Piece[]) => pieces.reduce((sum, piece) => sum + piece.width, 0);

/** The lines of a wrapped text: broken at spaces, and inside a word only when it is too long. */
function wrap(pieces: readonly Piece[], width: number, env: Env): Piece[][] {
  const lines: Piece[][] = [];
  let line: Piece[] = [];
  let used = 0;
  const flush = () => {
    const last = line.at(-1);
    if (last) {
      const trimmed = last.text.trimEnd();
      if (trimmed === "" && line.length > 1) line.pop();
      else if (trimmed !== last.text)
        line[line.length - 1] = {
          ...last,
          text: trimmed,
          width: env.measurer.width(trimmed, last.key, last.size),
        };
    }
    lines.push(line);
    line = [];
    used = 0;
  };
  const put = (piece: Piece, text: string, wide: number) => {
    const last = line.at(-1);
    // Pieces of one look go on in one mark, so words stay together when the text is copied.
    if (
      last &&
      last.key === piece.key &&
      last.color === piece.color &&
      last.size === piece.size &&
      last.underline === piece.underline &&
      last.strike === piece.strike &&
      last.skew === piece.skew
    ) {
      last.text += text;
      last.width += wide;
    } else line.push({ ...piece, text, width: wide });
    used += wide;
  };
  for (const piece of pieces) {
    for (const word of piece.text.match(/\S+\s*|\s+/g) ?? []) {
      const bare = env.measurer.width(word.trimEnd(), piece.key, piece.size);
      const full = env.measurer.width(word, piece.key, piece.size);
      if (used > 0 && used + bare > width) flush();
      if (bare <= width) {
        put(piece, word, full);
        continue;
      }
      // Longer than a whole line: cut it between letters, never before a joined mark.
      let part = "";
      let wide = 0;
      for (const cluster of clusters(word)) {
        const next = env.measurer.width(cluster, piece.key, piece.size);
        if (part !== "" && used + wide + next > width) {
          put(piece, part, wide);
          flush();
          part = "";
          wide = 0;
        }
        part += cluster;
        wide += next;
      }
      put(piece, part, wide);
    }
  }
  if (line.length > 0 || lines.length === 0) flush();
  return lines;
}

/** Letters with the marks that belong to them, so a break never lands inside one. */
function clusters(word: string): string[] {
  const out: string[] = [];
  for (const char of word) {
    const last = out.at(-1);
    const before = last?.codePointAt(last.length - 1);
    if (last && (/\p{M}/u.test(char) || joins(char.codePointAt(0) ?? 0) || before === 0x94d))
      out[out.length - 1] = last + char;
    else out.push(char);
  }
  return out;
}

// ---- Places -----------------------------------------------------------------------------------

/** Starts of columns or rows in points; the last entry is the end of the last one. */
type Starts = Float64Array;

/** Space between a cell's edge and its text. */
const PAD = 2;
const LINE = 1.22;

export interface Grid {
  sheet: Sheet;
  book: Workbook;
  /** The block drawn: the print area, or everything that shows. */
  range: Range;
  /** Starts by column and row, counted from the range's first ones. */
  x: Starts;
  y: Starts;
  cells: Map<number, Map<number, SheetCell>>;
  /** The merged block each covered cell belongs to, by row and column. */
  merges: Map<string, Range>;
}

const at = (row: number, col: number) => `${row}:${col}`;

/** The width in pixels of the widest digit of the workbook's normal font, which column widths count. */
function digitWidth(book: Workbook): number {
  const font = book.styles[0]?.font;
  if (!font) return 7;
  const share = /calibri|carlito|narrow/i.test(font.name) ? 0.507 : 0.556;
  return Math.max(5, Math.round((font.size * share * 96) / 72));
}

const visible = (style: CellStyle | undefined) =>
  style !== undefined && Object.keys(style.border).length > 0;

/** The block of cells that shows anything: values, borders and pictures, and fills near them. */
export function usedRange(sheet: Sheet, book: Workbook): Range | null {
  let bottom = -1;
  let right = -1;
  const reach = (row: number, col: number) => {
    bottom = Math.max(bottom, row);
    right = Math.max(right, col);
  };
  const fills: [number, number][] = [];
  for (const { row, cells } of sheet.rows)
    for (const cell of cells) {
      const style = book.styles[cell.style];
      if ((cell.value !== null && cell.value !== "") || cell.unsaved || visible(style))
        reach(row, cell.col);
      else if (style?.fill) fills.push([row, cell.col]);
    }
  for (const picture of sheet.pictures) {
    const end = picture.to ?? picture.from;
    reach(end.row, end.col);
  }
  for (const merge of sheet.merges)
    if (merge.top <= bottom && merge.left <= right) reach(merge.bottom, merge.right);
  // A coloured row or column often runs to the end of the sheet: only what is near counts.
  const [lastRow, lastCol] = [bottom, right];
  for (const [row, col] of fills) if (row <= lastRow + 30 && col <= lastCol + 10) reach(row, col);
  return bottom === -1 ? null : { top: 0, left: 0, bottom, right };
}

function lineHeight(font: Font): number {
  return font.size * LINE;
}

/** Places the columns and rows of a block, making rows tall enough for the text that wraps in them. */
export function placeGrid(
  sheet: Sheet,
  book: Workbook,
  range: Range,
  env: Env,
  region: Region,
): Grid {
  // The text is laid out again when it is drawn, and what has no font is counted then.
  const quiet: Env = { measurer: env.measurer, tally: { missing: {}, unsaved: 0 } };
  const digit = digitWidth(book);
  const points = (chars: number) => Math.round(chars * digit) * 0.75;
  const columns = range.right - range.left + 1;
  const widths = new Float64Array(columns).fill(points(sheet.defaultWidth));
  for (const column of sheet.columns)
    for (
      let col = Math.max(column.from, range.left);
      col <= Math.min(column.to, range.right);
      col++
    )
      widths[col - range.left] = column.hidden ? 0 : points(column.width);
  const x = new Float64Array(columns + 1);
  for (let i = 0; i < columns; i++) x[i + 1] = (x[i] ?? 0) + (widths[i] ?? 0);

  const merges = new Map<string, Range>();
  for (const merge of sheet.merges) {
    if (merge.bottom < range.top || merge.top > range.bottom) continue;
    if (merge.right < range.left || merge.left > range.right) continue;
    // A merged column of a million rows: only the part that is drawn matters.
    for (let row = merge.top; row <= Math.min(merge.bottom, range.bottom); row++)
      for (let col = merge.left; col <= Math.min(merge.right, range.right); col++)
        merges.set(at(row, col), merge);
  }

  const rows = range.bottom - range.top + 1;
  const heights = new Float64Array(rows).fill(sheet.defaultHeight);
  const cells: Grid["cells"] = new Map();
  for (const row of sheet.rows) {
    if (row.row < range.top || row.row > range.bottom) continue;
    const byCol = new Map<number, SheetCell>();
    let tall = 0;
    for (const cell of row.cells) {
      if (cell.col < range.left || cell.col > range.right) continue;
      byCol.set(cell.col, cell);
      if (cell.unsaved && !row.hidden) env.tally.unsaved++;
      const style = book.styles[cell.style];
      if (!style || cell.value === null || row.hidden || merges.has(at(row.row, cell.col)))
        continue;
      const wide = (widths[cell.col - range.left] ?? 0) - 2 * PAD - style.indent * 7;
      if (style.wrap && typeof cell.value === "string" && wide > 4 && style.rotation === 0) {
        const lines = cellLines(cell, style, book, region, wide, quiet);
        tall = Math.max(tall, lines.length * lineHeight(style.font) + 1.5);
      } else if (row.height === null) tall = Math.max(tall, lineHeight(style.font) + 1.5);
    }
    cells.set(row.row, byCol);
    heights[row.row - range.top] = row.hidden
      ? 0
      : Math.max(row.height ?? sheet.defaultHeight, Math.min(tall, 700));
  }
  const y = new Float64Array(rows + 1);
  for (let i = 0; i < rows; i++) y[i + 1] = (y[i] ?? 0) + (heights[i] ?? 0);
  return { sheet, book, range, x, y, cells, merges };
}

// ---- Pages ------------------------------------------------------------------------------------

export interface PagePlan {
  grid: Grid;
  width: number;
  height: number;
  margins: Sheet["setup"]["margins"];
  scale: number;
  /** Columns and rows of the block on this page, counted from its first; the ends are excluded. */
  cols: [number, number];
  rows: [number, number];
  /** Rows repeated above this page's own, or null. */
  titles: [number, number] | null;
}

/** Cuts a run of columns or rows into pages no longer than `room`, starting anew after `breaks`. */
export function cut(
  starts: Starts,
  room: number,
  breaks: ReadonlySet<number> = new Set(),
  first = 0,
): [number, number][] {
  const pages: [number, number][] = [];
  const count = starts.length - 1;
  let from = first;
  while (from < count) {
    let to = from + 1;
    const begin = starts[from] ?? 0;
    while (to < count && !breaks.has(to) && (starts[to + 1] ?? 0) - begin <= room + 0.01) to++;
    // A page of hidden rows or columns only would be empty.
    if ((starts[to] ?? 0) > begin) pages.push([from, to]);
    from = to;
  }
  return pages;
}

/** Decides paper, direction and size, and cuts one block of a sheet into pages. */
export function planPages(grid: Grid, options: LayoutOptions): PagePlan[] {
  const { setup, titleRows } = grid.sheet;
  const chosen =
    options.paper === "auto"
      ? (PAPER_NUMBERS[setup.paper] ?? (options.region === "us" ? PAPERS.letter : PAPERS.a4))
      : PAPERS[options.paper];
  const total = grid.x[grid.x.length - 1] ?? 0;
  const tall = grid.y[grid.y.length - 1] ?? 0;
  if (total <= 0 || tall <= 0) return [];
  const { margins } = setup;
  const room = (landscape: boolean) => {
    const [short, long] = chosen;
    const [width, height] = landscape ? [long, short] : [short, long];
    return {
      width,
      height,
      wide: Math.max(72, width - margins.left - margins.right),
      high: Math.max(72, height - margins.top - margins.bottom),
    };
  };
  const landscape =
    options.orientation === "auto"
      ? // A wide sheet that would shrink a lot upright is turned.
        setup.landscape || (options.fit === "width" && room(false).wide / total < 0.75)
      : options.orientation === "landscape";
  const page = room(landscape);

  let scale = 1;
  if (options.fit === "width") scale = Math.min(1, page.wide / total);
  else if (options.fit === "file") {
    if (setup.fit) {
      const { width, height } = setup.fit;
      scale = Math.min(
        1,
        width > 0 ? (width * page.wide) / total : 1,
        height > 0 ? (height * page.high) / tall : 1,
      );
    } else scale = setup.scale;
  }
  // Excel itself goes no smaller than a tenth.
  scale = Math.max(0.1, scale);

  const titles: [number, number] | null =
    titleRows && titleRows.to >= grid.range.top && titleRows.from <= grid.range.bottom
      ? [
          Math.max(0, titleRows.from - grid.range.top),
          Math.min(titleRows.to, grid.range.bottom) - grid.range.top + 1,
        ]
      : null;
  const titleHeight = titles ? (grid.y[titles[1]] ?? 0) - (grid.y[titles[0]] ?? 0) : 0;
  const breaks = new Set(
    options.fit === "file" && setup.fit ? [] : setup.rowBreaks.map((row) => row - grid.range.top),
  );
  const high = page.high / scale;
  // Titles that leave no room for rows are drawn once, in their place.
  const repeat = titles !== null && titleHeight < high * 0.6;
  const [first] = cut(grid.y, high, breaks);
  if (!first) return [];
  const rest = cut(grid.y, repeat ? high - titleHeight : high, breaks, first[1]);
  const plans: PagePlan[] = [];
  for (const cols of cut(grid.x, page.wide / scale))
    for (const rows of [first, ...rest])
      plans.push({
        grid,
        width: page.width,
        height: page.height,
        margins,
        scale,
        cols,
        rows,
        titles: repeat && titles && rows[0] >= titles[1] ? titles : null,
      });
  return plans;
}

// ---- Cells ------------------------------------------------------------------------------------

/** The pieces of a cell's text, line by line; wrapped to `width` when it is given. */
function cellLines(
  cell: SheetCell,
  style: CellStyle,
  book: Workbook,
  region: Region,
  width: number | null,
  env: Env,
  tableColor?: string,
): Piece[][] {
  const shown = showValue(cell.value, style.format, { region, date1904: book.date1904 });
  const color = shown.color ?? tableColor ?? style.font.color ?? "000000";
  const runs = cell.runs ?? [{ text: shown.text, font: {} }];
  // Line breaks typed into a cell show only when it wraps, as in Excel.
  const lines: Piece[][] = [[]];
  for (const run of runs) {
    const font = { ...style.font, ...run.font };
    const parts = width === null ? [run.text.replace(/\s*\n\s*/g, " ")] : run.text.split("\n");
    for (const [index, part] of parts.entries()) {
      if (index > 0) lines.push([]);
      lines.at(-1)?.push(...piecesOf(part, font, run.font.color ?? color, env));
    }
  }
  if (width === null) return lines;
  return lines.flatMap((line) => wrap(line, width, env));
}

interface TableColors {
  fill: string | null;
  text: string | null;
  bold: boolean;
}

/** What a table's built-in style gives a cell: a coloured header row and striped rows. */
function tableLook(grid: Grid, row: number, col: number): TableColors | null {
  for (const table of grid.sheet.tables) {
    const { range } = table;
    if (row < range.top || row > range.bottom || col < range.left || col > range.right) continue;
    const named = /TableStyle(Light|Medium|Dark)(\d+)$/.exec(table.style);
    if (!named) return null;
    const number = (Number(named[2]) - 1) % 7;
    const base = (number === 0 ? grid.book.theme[1] : grid.book.theme[3 + number]) ?? "4472C4";
    const light = named[1] === "Light" && Number(named[2]) < 8;
    if (table.headerRow && row === range.top)
      return light
        ? { fill: null, text: tinted(base, -0.25), bold: true }
        : { fill: base, text: "FFFFFF", bold: true };
    if (table.totalsRow && row === range.bottom) return { fill: null, text: null, bold: true };
    const index = row - range.top - (table.headerRow ? 1 : 0);
    return {
      fill: table.stripes && index % 2 === 0 ? tinted(base, 0.8) : null,
      text: null,
      bold: false,
    };
  }
  return null;
}

/** Draws one block of rows and columns with its corner at (left, top) of the page. */
function drawBlock(
  plan: PagePlan,
  rows: [number, number],
  left: number,
  top: number,
  options: LayoutOptions,
  env: Env,
  marks: Mark[],
): void {
  const { grid, scale, cols } = plan;
  const { range, book, sheet } = grid;
  const x0 = grid.x[cols[0]] ?? 0;
  const y0 = grid.y[rows[0]] ?? 0;
  const px = (x: number) => left + (x - x0) * scale;
  const py = (y: number) => top + (y - y0) * scale;
  const width = ((grid.x[cols[1]] ?? 0) - x0) * scale;
  const height = ((grid.y[rows[1]] ?? 0) - y0) * scale;
  // Half a line of a border stands outside its cell.
  marks.push({ kind: "clip", x: left - 1, y: top - 1, width: width + 2, height: height + 2 });

  if (options.gridLines || sheet.setup.gridLines) {
    const line = { kind: "line", width: 0.4 * scale, color: "BFBFBF", dash: "solid" } as const;
    for (let row = rows[0]; row <= rows[1]; row++) {
      const y = py(grid.y[row] ?? 0);
      marks.push({ ...line, x1: left, y1: y, x2: left + width, y2: y });
    }
    for (let col = cols[0]; col <= cols[1]; col++) {
      const x = px(grid.x[col] ?? 0);
      marks.push({ ...line, x1: x, y1: top, x2: x, y2: top + height });
    }
  }

  const columnStyle = (col: number) =>
    sheet.columns.find((column) => col >= column.from && col <= column.to)?.style ?? 0;
  const boxOf = (row: number, col: number, merge: Range | undefined): Box => {
    const block = merge ?? { top: row, left: col, bottom: row, right: col };
    const edge = (starts: Starts, index: number) =>
      starts[Math.max(0, Math.min(starts.length - 1, index))] ?? 0;
    const x = edge(grid.x, block.left - range.left);
    const y = edge(grid.y, block.top - range.top);
    return {
      x,
      y,
      width: edge(grid.x, block.right - range.left + 1) - x,
      height: edge(grid.y, block.bottom - range.top + 1) - y,
    };
  };

  const texts: {
    cell: SheetCell;
    style: CellStyle;
    box: Box;
    row: number;
    merged: boolean;
    look: TableColors | null;
  }[] = [];
  const borders = new Map<string, Mark>();
  const drawn = new Set<Range>();
  for (let r = rows[0]; r < rows[1]; r++) {
    const row = r + range.top;
    if ((grid.y[r + 1] ?? 0) <= (grid.y[r] ?? 0)) continue;
    const cells = grid.cells.get(row);
    for (let c = cols[0]; c < cols[1]; c++) {
      const col = c + range.left;
      if ((grid.x[c + 1] ?? 0) <= (grid.x[c] ?? 0)) continue;
      const merge = grid.merges.get(at(row, col));
      const own = cells?.get(col);
      const style = book.styles[own?.style ?? columnStyle(col)];
      if (style)
        addBorders(borders, style, boxOf(row, col, undefined), row, col, merge, px, py, scale);
      if (merge) {
        if (drawn.has(merge)) continue;
        drawn.add(merge);
      }
      // A merged block shows its first cell, which may stand on the page before.
      const cell = merge ? grid.cells.get(merge.top)?.get(merge.left) : own;
      const shown = book.styles[cell?.style ?? columnStyle(merge?.left ?? col)];
      if (!shown) continue;
      const look = sheet.tables.length > 0 ? tableLook(grid, row, col) : null;
      const box = boxOf(row, col, merge);
      const fill = shown.fill ?? look?.fill;
      if (fill && fill !== "FFFFFF") {
        const mark = {
          kind: "rect",
          x: px(box.x),
          y: py(box.y),
          width: box.width * scale,
          height: box.height * scale,
          color: fill,
        } as const;
        // Neighbours of one colour become one box, or a hairline would show between them.
        const last = marks.at(-1);
        if (
          last?.kind === "rect" &&
          last.color === fill &&
          last.y === mark.y &&
          last.height === mark.height &&
          Math.abs(last.x + last.width - mark.x) < 0.01
        )
          last.width += mark.width;
        else marks.push(mark);
      } else if (fill || merge)
        if (options.gridLines || sheet.setup.gridLines)
          // White, or a merged block: the grid lines behind it must not show through.
          marks.push({
            kind: "rect",
            x: px(box.x) + 0.3,
            y: py(box.y) + 0.3,
            width: Math.max(0, box.width * scale - 0.6),
            height: Math.max(0, box.height * scale - 0.6),
            color: "FFFFFF",
          });
      if (cell && cell.value !== null && cell.value !== "")
        texts.push({ cell, style: shown, box, row, merged: merge !== undefined, look });
    }
  }
  marks.push(...borders.values());
  for (const entry of texts) drawText(entry, plan, options, env, marks, px, py);
  for (const picture of sheet.pictures)
    drawPicture(picture, grid, px, py, scale, marks, {
      x: left,
      y: top,
      width,
      height,
    });
  marks.push({ kind: "unclip" });
}

function addBorders(
  borders: Map<string, Mark>,
  style: CellStyle,
  box: Box,
  row: number,
  col: number,
  merge: Range | undefined,
  px: (x: number) => number,
  py: (y: number) => number,
  scale: number,
): void {
  const inside: Record<Side, boolean> = {
    left: merge !== undefined && col > merge.left,
    right: merge !== undefined && col < merge.right,
    top: merge !== undefined && row > merge.top,
    bottom: merge !== undefined && row < merge.bottom,
  };
  for (const side of ["left", "right", "top", "bottom"] as const) {
    const line: BorderLine | undefined = style.border[side];
    if (!line || inside[side]) continue;
    const x1 = px(side === "right" ? box.x + box.width : box.x);
    const y1 = py(side === "bottom" ? box.y + box.height : box.y);
    const x2 = px(side === "left" ? box.x : box.x + box.width);
    const y2 = py(side === "top" ? box.y : box.y + box.height);
    // Two cells may both name the edge they share: it is drawn once, the wider one over the other.
    const key = [x1, y1, x2, y2].map((value) => value.toFixed(2)).join();
    const width = Math.max(0.25, line.width * scale);
    const known = borders.get(key);
    if (known?.kind === "line" && known.width >= width) continue;
    const mark = { kind: "line", width, color: line.color, x1, y1, x2, y2 } as const;
    if (line.dash === "double") {
      const gap = Math.max(0.5, 0.9 * scale);
      const [dx, dy] = x1 === x2 ? [gap, 0] : [0, gap];
      borders.set(key, {
        ...mark,
        dash: "solid",
        x1: x1 - dx,
        x2: x2 - dx,
        y1: y1 - dy,
        y2: y2 - dy,
      });
      borders.set(`${key}+`, {
        ...mark,
        dash: "solid",
        x1: x1 + dx,
        x2: x2 + dx,
        y1: y1 + dy,
        y2: y2 + dy,
      });
    } else borders.set(key, { ...mark, dash: line.dash });
  }
}

function drawText(
  entry: {
    cell: SheetCell;
    style: CellStyle;
    box: Box;
    row: number;
    merged: boolean;
    look: TableColors | null;
  },
  plan: PagePlan,
  options: LayoutOptions,
  env: Env,
  marks: Mark[],
  px: (x: number) => number,
  py: (y: number) => number,
): void {
  const { cell, box, row, merged, look } = entry;
  const { grid, scale } = plan;
  const plain = !entry.style.font.color || entry.style.font.color === "000000";
  const style = look?.bold
    ? { ...entry.style, font: { ...entry.style.font, bold: true } }
    : entry.style;
  const color = plain ? (look?.text ?? undefined) : undefined;
  const isText = typeof cell.value === "string";
  const align =
    style.horizontal === "general" || style.horizontal === "fill" || style.horizontal === "justify"
      ? isText
        ? "left"
        : typeof cell.value === "number"
          ? "right"
          : "center"
      : style.horizontal === "across"
        ? "center"
        : style.horizontal;
  const indent = style.indent * 7;
  const inner = Math.max(1, box.width - 2 * PAD - indent);
  const turned = style.rotation !== 0;
  const wraps = isText && !turned && (style.wrap || style.horizontal === "justify");
  const lines = cellLines(cell, style, grid.book, options.region, wraps ? inner : null, env, color);
  const high = lineHeight(style.font);

  if (style.rotation === 255) {
    stacked(lines[0] ?? [], box, high, scale, px, py, marks);
    return;
  }
  if (turned) {
    rotated(lines[0] ?? [], style, box, scale, px, py, marks);
    return;
  }

  const block = lines.length * high;
  const free = box.height - block;
  let y = style.vertical === "top" ? 0.5 : style.vertical === "center" ? free / 2 : free - 0.5;
  // Text taller than its row keeps its last line, as Excel does, unless it is set to the top.
  if (free < 0 && style.vertical !== "bottom") y = 0;
  for (const line of lines) {
    let wide = widthOf(line);
    let shrink = 1;
    let room = box;
    if (!wraps && wide > inner) {
      if (!isText || style.shrink) shrink = Math.max(0.3, inner / wide);
      else if (!merged) room = spill(grid, row, cell.col, box, wide + 2 * PAD + indent, align);
      wide *= shrink;
    }
    const start =
      align === "right"
        ? box.x + box.width - PAD - indent - wide
        : align === "center"
          ? box.x + (box.width - wide) / 2
          : box.x + PAD + indent;
    const clipped =
      start < room.x || start + wide > room.x + room.width || y < -1 || y + high > box.height + 2;
    if (clipped)
      marks.push({
        kind: "clip",
        x: px(room.x),
        y: py(box.y),
        width: room.width * scale,
        height: box.height * scale,
      });
    // The baseline: about four fifths down the line, for all of these fonts.
    const base = box.y + y + high * 0.79;
    drawLine(line, px(start), py(base), scale * shrink, 0, marks);
    if (clipped) marks.push({ kind: "unclip" });
    y += high;
  }
}

/** The room a long text has: its own cell and the empty ones beside it. */
function spill(grid: Grid, row: number, col: number, box: Box, wide: number, align: string): Box {
  const cells = grid.cells.get(row);
  const { range } = grid;
  const free = (c: number) => {
    const cell = cells?.get(c);
    const empty = !cell || ((cell.value === null || cell.value === "") && !cell.unsaved);
    return empty && !grid.merges.has(at(row, c));
  };
  const extra = Math.max(0, wide - box.width);
  let left = box.x;
  let right = box.x + box.width;
  const toRight = align === "left" ? extra : align === "center" ? extra / 2 : 0;
  const toLeft = align === "right" ? extra : align === "center" ? extra / 2 : 0;
  for (let c = col + 1; c <= range.right && right < box.x + box.width + toRight && free(c); c++)
    right = grid.x[c - range.left + 1] ?? right;
  for (let c = col - 1; c >= range.left && left > box.x - toLeft && free(c); c--)
    left = grid.x[c - range.left] ?? left;
  return { ...box, x: left, width: right - left };
}

/** One line of pieces from (x, y) of the page, along a baseline turned by `angle`. */
function drawLine(
  line: readonly Piece[],
  x: number,
  y: number,
  scale: number,
  angle: number,
  marks: Mark[],
): void {
  const [cos, sin] = [Math.cos((angle * Math.PI) / 180), Math.sin((angle * Math.PI) / 180)];
  let along = 0;
  /** The page point `along` the baseline and `up` from it. */
  const point = (forward: number, up: number) => ({
    x: x + forward * cos - up * sin,
    y: y - forward * sin - up * cos,
  });
  for (const piece of line) {
    const size = piece.size * scale;
    const wide = piece.width * scale;
    if (piece.text.trim() !== "")
      marks.push({
        kind: "text",
        ...point(along, 0),
        text: piece.text,
        font: piece.key,
        size,
        color: piece.color,
        skew: piece.skew,
        actualText: piece.shaped,
        angle,
      });
    for (const up of [
      ...(piece.underline ? [-0.12 * size] : []),
      ...(piece.strike ? [0.28 * size] : []),
    ]) {
      const from = point(along, up);
      const to = point(along + wide, up);
      marks.push({
        kind: "line",
        x1: from.x,
        y1: from.y,
        x2: to.x,
        y2: to.y,
        width: Math.max(0.3, size * 0.055),
        color: piece.color,
        dash: "solid",
      });
    }
    along += wide;
  }
}

function rotated(
  line: readonly Piece[],
  style: CellStyle,
  box: Box,
  scale: number,
  px: (x: number) => number,
  py: (y: number) => number,
  marks: Mark[],
): void {
  const angle = style.rotation;
  const wide = widthOf(line);
  const [cos, sin] = [Math.cos((angle * Math.PI) / 180), Math.sin((angle * Math.PI) / 180)];
  const size = style.font.size * 0.75;
  // The box the turned text takes, and where in it its baseline starts.
  const across = wide * cos + size * Math.abs(sin);
  const up = wide * Math.abs(sin) + size * cos;
  const left =
    style.horizontal === "left"
      ? box.x + PAD
      : style.horizontal === "right"
        ? box.x + box.width - PAD - across
        : box.x + (box.width - across) / 2;
  const top =
    style.vertical === "top"
      ? box.y + 1
      : style.vertical === "center"
        ? box.y + (box.height - up) / 2
        : box.y + box.height - 2 - up;
  const x = left + (sin > 0 ? size * sin : 0);
  const y = sin > 0 ? top + up : top + size * cos;
  drawLine(line, px(x), py(y), scale, angle, marks);
}

/** Letters one under another, each turned upright. */
function stacked(
  line: readonly Piece[],
  box: Box,
  high: number,
  scale: number,
  px: (x: number) => number,
  py: (y: number) => number,
  marks: Mark[],
): void {
  const letters = line.flatMap((piece) =>
    clusters(piece.text).map((text) => ({
      ...piece,
      text,
      width: (piece.width * text.length) / Math.max(1, piece.text.length),
    })),
  );
  let y = box.y + Math.max(0, (box.height - letters.length * high) / 2);
  for (const letter of letters) {
    const x = box.x + (box.width - letter.width) / 2;
    drawLine([letter], px(x), py(y + high * 0.79), scale, 0, marks);
    y += high;
  }
}

function drawPicture(
  picture: Picture,
  grid: Grid,
  px: (x: number) => number,
  py: (y: number) => number,
  scale: number,
  marks: Mark[],
  page: Box,
): void {
  const place = (starts: Starts, index: number, offset: number) => {
    const last = starts.length - 1;
    const from = starts[Math.max(0, Math.min(last, index))] ?? 0;
    const next = starts[Math.max(0, Math.min(last, index + 1))] ?? from;
    // An offset past the end of its own column stops there, as in Excel.
    return from + (index >= last ? offset : Math.min(offset, next - from));
  };
  const { left, top } = grid.range;
  const x = place(grid.x, picture.from.col - left, picture.from.colOffset);
  const y = place(grid.y, picture.from.row - top, picture.from.rowOffset);
  const width = picture.to
    ? place(grid.x, picture.to.col - left, picture.to.colOffset) - x
    : picture.width;
  const height = picture.to
    ? place(grid.y, picture.to.row - top, picture.to.rowOffset) - y
    : picture.height;
  if (width <= 0 || height <= 0) return;
  const box = { x: px(x), y: py(y), width: width * scale, height: height * scale };
  const outside =
    box.x >= page.x + page.width ||
    box.y >= page.y + page.height ||
    box.x + box.width <= page.x ||
    box.y + box.height <= page.y;
  if (!outside) marks.push({ kind: "image", path: picture.path, ...box });
}

// ---- Headers and footers ----------------------------------------------------------------------

/** The left, centre and right text of a header: `&L`, `&C` and `&R`, with the codes filled in. */
export function headerParts(
  source: string,
  values: { page: number; pages: number; sheet: string; file: string; date: string; time: string },
): [string, string, string] {
  const parts: [string, string, string] = ["", "", ""];
  let side: 0 | 1 | 2 = 1;
  for (const [token, code, char] of source.matchAll(
    /&("[^"]*"|K[0-9A-Fa-f]{6}|K\d\d[+-]\d{3}|\d{1,3}|.)|([^&])/gs,
  )) {
    if (char !== undefined) parts[side] += char;
    else if (code === "L") side = 0;
    else if (code === "C") side = 1;
    else if (code === "R") side = 2;
    else if (code === "P") parts[side] += values.page;
    else if (code === "N") parts[side] += values.pages;
    else if (code === "A") parts[side] += values.sheet;
    else if (code === "F") parts[side] += values.file;
    else if (code === "D") parts[side] += values.date;
    else if (code === "T") parts[side] += values.time;
    else if (token === "&&") parts[side] += "&";
    // Fonts, sizes, colours and pictures are left out.
  }
  return parts;
}

const HEADER_FONT: Font = {
  name: "Calibri",
  size: 10,
  bold: false,
  italic: false,
  underline: false,
  strike: false,
  color: null,
};

/** Draws one planned page. */
export function drawPage(
  plan: PagePlan,
  number: number,
  pages: number,
  options: LayoutOptions,
  env: Env,
): PdfPage {
  const { grid, margins, scale } = plan;
  const { setup } = grid.sheet;
  const marks: Mark[] = [];
  const wide = ((grid.x[plan.cols[1]] ?? 0) - (grid.x[plan.cols[0]] ?? 0)) * scale;
  const left = setup.centerHorizontally
    ? Math.max(margins.left, (plan.width - wide) / 2)
    : margins.left;
  let top = margins.top;
  if (plan.titles) {
    drawBlock(plan, plan.titles, left, top, options, env, marks);
    top += ((grid.y[plan.titles[1]] ?? 0) - (grid.y[plan.titles[0]] ?? 0)) * scale;
  }
  drawBlock(plan, plan.rows, left, top, options, env, marks);

  const values = {
    page: number,
    pages,
    sheet: grid.sheet.name,
    file: options.fileName,
    date: options.date,
    time: options.time,
  };
  for (const [source, isHeader] of [
    [setup.header, true],
    [setup.footer, false],
  ] as const)
    for (const [side, text] of headerParts(source, values).entries()) {
      const lines = text.split("\n").map((line) => line.trim());
      const high = lineHeight(HEADER_FONT);
      let y = isHeader
        ? margins.header + high * 0.79
        : plan.height - margins.footer - (lines.length - 1) * high - high * 0.21;
      for (const line of lines) {
        const pieces = piecesOf(line, HEADER_FONT, "000000", env);
        const width = widthOf(pieces);
        const x =
          side === 0
            ? margins.left
            : side === 1
              ? (plan.width - width) / 2
              : plan.width - margins.right - width;
        drawLine(pieces, x, y, 1, 0, marks);
        y += high;
      }
    }
  return { width: plan.width, height: plan.height, marks };
}

// ---- Fonts a sheet needs ----------------------------------------------------------------------

/** The fonts to load for some sheets: those their cells name, and what their characters call for. */
export function fontsNeeded(book: Workbook, sheets: readonly Sheet[]): FontKey[] {
  const keys = new Set<FontKey>(["sans"]);
  const text = (value: string, font: Font) => {
    const family = familyClass(font.name);
    keys.add(fontKey(family, font.bold, font.italic).key);
    for (const char of value) {
      const code = char.codePointAt(0) ?? 0;
      if (code < 0x900) continue;
      if (isDevanagari(code)) keys.add(font.bold ? "deva-bold" : "deva");
      if (monoSymbol(code)) keys.add(font.bold ? "mono-bold" : "mono");
    }
  };
  for (const sheet of sheets) {
    if (sheet.tables.length > 0) keys.add("sans-bold");
    for (const { cells } of sheet.rows)
      for (const cell of cells) {
        const style = book.styles[cell.style];
        if (!style || cell.value === null) continue;
        const value = typeof cell.value === "string" ? cell.value : style.format;
        text(value, style.font);
        for (const run of cell.runs ?? []) text(run.text, { ...style.font, ...run.font });
      }
    text(sheet.setup.header + sheet.setup.footer + sheet.name, HEADER_FONT);
  }
  return [...keys];
}
