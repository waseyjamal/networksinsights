// Pure logic of "PDF to Word": the file rules, which pages are read, how the pieces of text PDF.js
// finds on a page become lines, columns, paragraphs, headings and runs of bold or italic text, and
// the WordprocessingML of the .docx that comes out, with no DOM, no network and no top-level
// statements (docs/tool-contract.md). worker.ts reads the PDF with PDF.js (ADR 0057), encodes the
// pictures and zips the parts this file writes with fflate (ADR 0064).
//
// A PDF places every piece of text at a point; it has no paragraphs. The paragraphs are rebuilt
// from the geometry: lines from baselines, columns from a gutter no line crosses, paragraph breaks
// from extra space, a short last line or a change of size, headings from sizes larger than the
// body text. The result is close to the original, not identical.

import { escapeXml } from "@networksinsights/tool-sdk/xml";

export const LIMITS = {
  /** 50 MB, one PDF at a time. */
  maxInputBytes: 50 * 1024 * 1024,
  maxFiles: 1,
  /** Pages converted in one go. */
  maxPages: 500,
  /** Pictures carried into one document. */
  maxPictures: 300,
} as const;

/** PDF.js's data files, served from this site (ADR 0057). Keep the version in step with pdfjs-dist. */
export const PDFJS_ASSETS = "/vendor/pdfjs/6.3.289/";

export type Which = "all" | "chosen";

/** Kept for the manifest's input schema. */
export interface Input {
  which: Which;
  pages: string;
  pageBreaks: boolean;
}

/** What PDF.js says about a font. */
export interface FontInfo {
  /** The font's name in the PDF, such as "ABCDEF+Calibri-Bold". */
  name: string;
  bold: boolean;
  italic: boolean;
  serif: boolean;
  mono: boolean;
}

/** One piece of text on a page as shown: top left at 0, y going down, in points. */
export interface TextPiece {
  text: string;
  x: number;
  /** The baseline. */
  y: number;
  width: number;
  /** The font size as shown. */
  size: number;
  font: FontInfo;
}

/** Where a picture sits on a page, in the same coordinates; `image` indexes the encoded pictures. */
export interface PicturePlacement {
  image: number;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface PageContent {
  width: number;
  height: number;
  pieces: TextPiece[];
  pictures: PicturePlacement[];
}

/** A picture the worker encoded. */
export interface EncodedPicture {
  type: "png" | "jpeg";
  bytes: Uint8Array<ArrayBuffer>;
}

/** What the page sends the worker. */
export type Job =
  | { kind: "count"; file: Blob }
  | { kind: "convert"; file: Blob; pages: number[]; pageBreaks: boolean; title: string };

export type JobResult =
  | { kind: "count"; pages: number }
  | { kind: "convert"; bytes: Uint8Array<ArrayBuffer>; stats: Stats; preview: PreviewBlock[] };

export interface Stats {
  pages: number;
  paragraphs: number;
  headings: number;
  pictures: number;
  /** Pages that had pictures but no text: probably scanned. */
  scannedPages: number;
}

/** A few blocks of the result for the page to show, as plain text. */
export type PreviewBlock =
  | { kind: "heading"; level: 1 | 2 | 3; text: string }
  | { kind: "paragraph"; text: string }
  | { kind: "picture" };

export const MESSAGES = {
  notAPdf: "This file is not a PDF.",
  tooLarge: (limit: string) => `This file is larger than ${limit}.`,
  encrypted: "This PDF is protected with a password. Remove the password first, then try again.",
  unreadable: "This PDF could not be read. It may be damaged or not a real PDF.",
  noPages: "This PDF has no pages.",
  emptyPages: "Type the pages to convert, such as 1, 3-4.",
  badPart: (part: string) => `"${part}" is not a page or a range. Write pages like 4 or 2-6.`,
  backwards: (part: string) => `"${part}" runs backwards. Write the smaller page first.`,
  outside: (page: number, pages: number) =>
    `Page ${page} does not exist: this PDF has ${pages} ${pages === 1 ? "page" : "pages"}.`,
  tooManyPages: (count: number) =>
    `That is ${count.toLocaleString("en")} pages; this tool converts up to ${LIMITS.maxPages} at a time. Choose fewer pages.`,
  nothing:
    "These pages have no text and no pictures, so there is nothing to put in a Word document.",
  scanned: (pages: number, total: number) =>
    pages === total
      ? "This PDF has no text, only pictures of pages: it was probably scanned. The Word file holds the pictures. To get text you can edit, read it with the OCR tool first."
      : `${pages} of the ${total} pages have no text, only pictures: they were probably scanned. The Word file holds those pages as pictures.`,
  failed: "This PDF could not be converted.",
  zipFailed: "The browser could not finish the Word file.",
} as const;

export function isPdf(file: { name: string; type: string }): boolean {
  if (file.type === "application/pdf") return true;
  return file.type === "" && /\.pdf$/i.test(file.name);
}

export function checkFile(file: { name: string; type: string; size: number }): string | undefined {
  if (!isPdf(file)) return MESSAGES.notAPdf;
  if (file.size > LIMITS.maxInputBytes) return MESSAGES.tooLarge(formatSize(LIMITS.maxInputBytes));
  return;
}

/** The pages to convert, sorted and each once, from text such as `1, 3-4, 7-`. */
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
  if (chosen.size > LIMITS.maxPages)
    return { ok: false, error: MESSAGES.tooManyPages(chosen.size) };
  return { ok: true, pages: [...chosen].sort((a, b) => a - b) };
}

/** The pages a run converts: all of them, or the ones typed. */
export function pagesForRun(
  which: Which,
  text: string,
  pages: number,
): { ok: true; pages: number[] } | { ok: false; error: string } {
  if (which === "chosen") return parsePages(text, pages);
  if (pages > LIMITS.maxPages) return { ok: false, error: MESSAGES.tooManyPages(pages) };
  return { ok: true, pages: Array.from({ length: pages }, (_, index) => index + 1) };
}

// ---------------------------------------------------------------------------------------------
// From pieces to lines

/** How a run of text looks. */
export interface RunStyle {
  bold: boolean;
  italic: boolean;
  /** Half points, as Word counts font sizes. */
  halfPoints: number;
  /** The font family a reader would know, such as "Calibri" or "Times New Roman". */
  family: string;
}

export interface Run {
  text: string;
  style: RunStyle;
}

interface Line {
  pieces: TextPiece[];
  x0: number;
  x1: number;
  y: number;
  size: number;
}

/** Names of the standard PDF fonts, as the fonts Word users know. */
const STANDARD_FAMILIES: Record<string, string> = {
  helvetica: "Arial",
  arial: "Arial",
  times: "Times New Roman",
  "times new roman": "Times New Roman",
  courier: "Courier New",
  "courier new": "Courier New",
  symbol: "Symbol",
  "zapf dingbats": "Zapf Dingbats",
};

/**
 * The family of a PDF font name: the subset tag ("ABCDEF+") and the style ("-BoldItalic",
 * ",Bold") go, "MT" and "PS" endings go, and CamelCase becomes words: "ABCDEF+TimesNewRomanPS-BoldMT"
 * → "Times New Roman".
 */
export function familyOf(font: FontInfo): string {
  let name = font.name.replace(/^[A-Z]{6}\+/, "");
  name = name.split(/[-,]/)[0] ?? name;
  name = name.replace(/(PSMT|PS|MT)$/, "");
  name = name.replace(/([a-z])([A-Z])/g, "$1 $2").trim();
  const known = STANDARD_FAMILIES[name.toLowerCase()];
  if (known) return known;
  if (name === "" || /^(g_|f\d|font\d|T\d|C\d_)/i.test(name))
    return font.mono ? "Courier New" : font.serif ? "Times New Roman" : "Arial";
  return name;
}

export function styleOf(piece: TextPiece): RunStyle {
  const name = piece.font.name;
  return {
    bold: piece.font.bold || /bold|black|heavy|semibold|demibold|demi\b/i.test(name),
    italic: piece.font.italic || /italic|oblique/i.test(name),
    halfPoints: Math.max(2, Math.round(piece.size * 2)),
    family: familyOf(piece.font),
  };
}

const sameStyle = (a: RunStyle, b: RunStyle) =>
  a.bold === b.bold &&
  a.italic === b.italic &&
  a.halfPoints === b.halfPoints &&
  a.family === b.family;

/** Lines from pieces: pieces whose baselines are close enough, sorted left to right. */
export function groupLines(pieces: readonly TextPiece[]): Line[] {
  const usable = pieces
    .filter((piece) => piece.text !== "" && piece.size > 0.5 && Number.isFinite(piece.x + piece.y))
    .sort((a, b) => a.y - b.y || a.x - b.x);
  const lines: Line[] = [];
  for (const piece of usable) {
    let home: Line | undefined;
    // Pieces come in baseline order, so only the last few lines can take this one.
    for (let index = lines.length - 1; index >= Math.max(0, lines.length - 4); index--) {
      const line = lines[index];
      if (line && Math.abs(line.y - piece.y) <= 0.45 * Math.min(line.size, piece.size)) {
        home = line;
        break;
      }
    }
    if (home) {
      home.pieces.push(piece);
      home.x0 = Math.min(home.x0, piece.x);
      home.x1 = Math.max(home.x1, piece.x + piece.width);
      if (piece.text.trim() !== "") home.size = Math.max(home.size, piece.size);
    } else {
      lines.push({
        pieces: [piece],
        x0: piece.x,
        x1: piece.x + piece.width,
        y: piece.y,
        size: piece.size,
      });
    }
  }
  for (const line of lines) line.pieces.sort((a, b) => a.x - b.x);
  return lines.filter((line) => line.pieces.some((piece) => piece.text.trim() !== ""));
}

/** Runs of pieces with no wide gap between them: a line of a table or two columns splits here. */
function segments(line: Line): TextPiece[][] {
  const found: TextPiece[][] = [];
  let current: TextPiece[] = [];
  let end = Number.NEGATIVE_INFINITY;
  for (const piece of line.pieces) {
    if (piece.text.trim() === "") {
      if (current.length > 0) current.push(piece);
      continue;
    }
    if (current.length > 0 && piece.x - end > Math.max(1.2 * piece.size, 10)) {
      found.push(current);
      current = [];
    }
    current.push(piece);
    end = Math.max(end, piece.x + piece.width);
  }
  if (current.length > 0) found.push(current);
  return found.map((segment) => trimSpaces(segment)).filter((segment) => segment.length > 0);
}

function trimSpaces(pieces: TextPiece[]): TextPiece[] {
  let start = 0;
  let end = pieces.length;
  while (start < end && pieces[start]?.text.trim() === "") start++;
  while (end > start && pieces[end - 1]?.text.trim() === "") end--;
  return pieces.slice(start, end);
}

const spanOf = (pieces: readonly TextPiece[]) => ({
  x0: Math.min(...pieces.map((piece) => piece.x)),
  x1: Math.max(...pieces.map((piece) => piece.x + piece.width)),
});

/**
 * The gutter of a two-column page, if it has one: an empty strip in the middle of the page that
 * few lines cross, with enough text on both sides. Returns its middle, or null.
 */
export function findGutter(lines: readonly Line[], pageWidth: number): number | null {
  if (lines.length < 3 || pageWidth <= 0) return null;
  const bins = Math.ceil(pageWidth);
  const cover = new Array<number>(bins).fill(0);
  for (const line of lines) {
    for (const segment of segments(line)) {
      const { x0, x1 } = spanOf(segment);
      for (let x = Math.max(0, Math.floor(x0)); x < Math.min(bins, Math.ceil(x1)); x++)
        cover[x] = (cover[x] ?? 0) + 1;
    }
  }
  const allowed = Math.max(1, Math.floor(lines.length * 0.08));
  let best: { start: number; end: number } | null = null;
  let start = -1;
  const from = Math.floor(pageWidth * 0.3);
  const to = Math.ceil(pageWidth * 0.7);
  for (let x = from; x <= to; x++) {
    const open = x < to && (cover[x] ?? 0) <= allowed;
    if (open && start === -1) start = x;
    if (!open && start !== -1) {
      if (!best || x - start > best.end - best.start) best = { start, end: x };
      start = -1;
    }
  }
  if (!best || best.end - best.start < 8) return null;
  const middle = (best.start + best.end) / 2;
  const left: Array<{ x0: number; x1: number }> = [];
  const right: Array<{ x0: number; x1: number }> = [];
  for (const line of lines) {
    for (const segment of segments(line)) {
      const span = spanOf(segment);
      if (span.x1 <= middle) left.push(span);
      else if (span.x0 >= middle) right.push(span);
    }
  }
  if (left.length < 3 || right.length < 3) return null;
  // Columns of text fill their column; the cells of a table with a wide gap do not.
  const fills = (spans: typeof left) => {
    const edge0 = Math.min(...spans.map((span) => span.x0));
    const edge1 = Math.max(...spans.map((span) => span.x1));
    const widths = spans.map((span) => span.x1 - span.x0).sort((a, b) => a - b);
    const median = widths[Math.floor(widths.length / 2)] ?? 0;
    return median >= 0.6 * (edge1 - edge0);
  };
  return fills(left) && fills(right) ? middle : null;
}

/** A line in reading order, with the region (full width, left or right column) it belongs to. */
export interface PlacedLine {
  pieces: TextPiece[];
  x0: number;
  x1: number;
  y: number;
  size: number;
  /** The left and right edges of its region on the page. */
  regionLeft: number;
  regionRight: number;
  /** Lines of one region and one band share a key; a change of key starts a paragraph. */
  region: string;
  /** Where the line sits in reading order, for placing pictures among the lines. */
  order: number;
}

function placed(
  pieces: TextPiece[],
  region: string,
  left: number,
  right: number,
  order: number,
): PlacedLine {
  const { x0, x1 } = spanOf(pieces);
  const text = pieces.filter((piece) => piece.text.trim() !== "");
  const y = text.reduce((sum, piece) => sum + piece.y, 0) / Math.max(1, text.length);
  const size = Math.max(...text.map((piece) => piece.size));
  return { pieces, x0, x1, y, size, regionLeft: left, regionRight: right, region, order };
}

/**
 * The lines of a page in reading order. On a two-column page, each stretch of lines that keeps to
 * the columns is read left column first, then right; a line that crosses the gutter (a title, a
 * full-width figure caption) is read where it stands.
 */
export function readingOrder(page: Pick<PageContent, "width" | "pieces">): PlacedLine[] {
  const lines = groupLines(page.pieces);
  if (lines.length === 0) return [];
  const left = Math.min(...lines.map((line) => line.x0));
  const right = Math.max(...lines.map((line) => line.x1));
  const gutter = findGutter(lines, page.width);
  const out: PlacedLine[] = [];
  if (gutter === null) {
    for (const line of lines) {
      for (const pieces of [line.pieces].map(trimSpaces)) {
        if (pieces.length > 0) out.push(placed(pieces, "full", left, right, out.length));
      }
    }
    return out;
  }
  let band = 0;
  let leftLines: TextPiece[][] = [];
  let rightLines: TextPiece[][] = [];
  const flush = () => {
    // A column's edges are its own lines' edges: indents and alignment are measured from them.
    for (const [column, side] of [
      [leftLines, "L"],
      [rightLines, "R"],
    ] as const) {
      if (column.length === 0) continue;
      const edges = spanOf(column.flat());
      for (const pieces of column)
        out.push(placed(pieces, `b${band}${side}`, edges.x0, edges.x1, out.length));
    }
    if (leftLines.length + rightLines.length > 0) band++;
    leftLines = [];
    rightLines = [];
  };
  for (const line of lines) {
    const parts = segments(line);
    const crosses = parts.some((segment) => {
      const { x0, x1 } = spanOf(segment);
      return x0 < gutter && x1 > gutter;
    });
    if (crosses) {
      flush();
      const pieces = trimSpaces(line.pieces);
      out.push(placed(pieces, `b${band}F`, left, right, out.length));
      band++;
      continue;
    }
    const onLeft = parts.filter((segment) => spanOf(segment).x1 <= gutter).flat();
    const onRight = parts.filter((segment) => spanOf(segment).x0 >= gutter).flat();
    if (onLeft.length > 0) leftLines.push(onLeft);
    if (onRight.length > 0) rightLines.push(onRight);
  }
  flush();
  return out;
}

// ---------------------------------------------------------------------------------------------
// From lines to paragraphs

export type Align = "left" | "center" | "right" | "both";

export interface Paragraph {
  kind: "paragraph";
  runs: Run[];
  align: Align;
  /** Points from the region's left edge. */
  indent: number;
  /** Points the first line starts right of the others (negative: hanging). */
  firstLine: number;
  /** Extra points above the paragraph. */
  spaceBefore: number;
  /** Points from one baseline to the next, when the paragraph has more than one line. */
  lineGap: number | null;
  /** The largest font size in the paragraph, in points. */
  size: number;
  heading: 0 | 1 | 2 | 3;
  /** The top of its first line, and its place in reading order, for placing pictures. */
  top: number;
  order: number;
}

export interface PictureBlock {
  kind: "picture";
  image: number;
  /** Shown size in points, and the picture's top on the page. */
  width: number;
  height: number;
  top: number;
  order: number;
}

export type Block = Paragraph | PictureBlock;

const BULLET = /^([•◦▪▫‣⁃●○■□►▶✓✔-]|\(?\d{1,3}[.)]|\(?[a-zA-Z][.)]|[ivxIVX]{1,5}[.)])(\s|$)/;
const ENDS_SENTENCE = /[.!?:;。"”’)\]]$/;

/** The text of a line's pieces, with a space wherever the gap between two pieces shows one. */
function lineRuns(line: PlacedLine): Run[] {
  const runs: Run[] = [];
  let previous: TextPiece | null = null;
  for (const piece of line.pieces) {
    let text = piece.text;
    if (previous) {
      const gap = piece.x - (previous.x + previous.width);
      const before = previous.text.at(-1) ?? "";
      const after = text[0] ?? "";
      // The space or tab goes with the run before it, so it takes that run's style.
      if (gap > Math.max(1.2 * piece.size, 10)) {
        addRun(runs, "\t", styleOf(previous));
        text = text.trimStart();
      } else if (gap > 0.15 * piece.size && !/\s/.test(before) && !/\s/.test(after)) {
        addRun(runs, " ", styleOf(previous));
      }
    }
    addRun(runs, text, styleOf(piece));
    previous = piece;
  }
  return runs;
}

function addRun(runs: Run[], text: string, style: RunStyle) {
  if (text === "") return;
  const last = runs.at(-1);
  // A space takes the style of what it follows, so it never splits two runs of the same style.
  if (last && (sameStyle(last.style, style) || text.trim() === "")) last.text += text;
  else runs.push({ text, style });
}

const runsText = (runs: readonly Run[]) => runs.map((run) => run.text).join("");

const allBold = (runs: readonly Run[]) =>
  runs.every((run) => run.style.bold || run.text.trim() === "");

/** Joins the next line's runs onto a paragraph: a space, or nothing after a broken word. */
function joinLine(runs: Run[], next: Run[]) {
  const last = runs.at(-1);
  const first = next[0];
  if (!last || !first) {
    for (const run of next) addRun(runs, run.text, run.style);
    return;
  }
  const brokenWord = /\p{Ll}-$/u.test(last.text) && /^\p{Ll}/u.test(first.text);
  if (brokenWord) last.text = last.text.slice(0, -1);
  // After any other dash the line goes on with no space: "COVID-" + "19" is "COVID-19".
  else if (!/[\s\-‐–—]$/.test(last.text)) last.text += " ";
  for (const run of next) addRun(runs, run.text, run.style);
}

function alignOf(lines: readonly PlacedLine[]): Align {
  const first = lines[0];
  if (!first) return "left";
  const width = first.regionRight - first.regionLeft;
  if (width <= 0) return "left";
  const centre = (first.regionLeft + first.regionRight) / 2;
  const centred = lines.every(
    (line) =>
      Math.abs((line.x0 + line.x1) / 2 - centre) < 0.03 * width &&
      line.x0 - line.regionLeft > 0.08 * width,
  );
  if (centred) return "center";
  const right = lines.every(
    (line) =>
      Math.abs(line.regionRight - line.x1) < 0.02 * width &&
      line.x0 - line.regionLeft > 0.25 * width,
  );
  if (right) return "right";
  if (lines.length >= 3) {
    const body = lines.slice(0, -1);
    const justified = body.every(
      (line) =>
        Math.abs(line.regionRight - line.x1) < 0.015 * width &&
        Math.abs(line.x0 - (body[1] ?? first).x0) < 2,
    );
    if (justified) return "both";
  }
  return "left";
}

/**
 * Paragraphs from lines in reading order. A paragraph ends at a change of region, a change of
 * size, more space than its lines keep, a line starting with a bullet or a number, a first-line
 * indent, or a short line ending a sentence.
 */
export function buildParagraphs(lines: readonly PlacedLine[]): Paragraph[] {
  const paragraphs: Paragraph[] = [];
  let group: PlacedLine[] = [];
  let gap: number | null = null;
  /** The last line of the paragraph before, for the space between the two. */
  let previousLast: PlacedLine | null = null;

  const close = () => {
    const first = group[0];
    if (!first) return;
    const runs: Run[] = [];
    for (const line of group) joinLine(runs, lineRuns(line));
    const last = runs.at(-1);
    if (last) last.text = last.text.trimEnd();
    const firstRun = runs[0];
    if (firstRun) firstRun.text = firstRun.text.trimStart();
    const rest = group.length > 1 ? group.slice(1) : group;
    const indent = Math.max(0, Math.min(...rest.map((line) => line.x0)) - first.regionLeft);
    const firstLine = group.length > 1 ? first.x0 - first.regionLeft - indent : 0;
    let spaceBefore = 0;
    if (previousLast && previousLast.region === first.region) {
      const between = first.y - previousLast.y;
      spaceBefore = Math.max(0, Math.min(72, between - 1.25 * first.size));
    }
    paragraphs.push({
      kind: "paragraph",
      runs: runs.filter((run) => run.text !== ""),
      align: alignOf(group),
      indent: Math.round(indent),
      firstLine: Math.abs(firstLine) < 2 ? 0 : Math.round(firstLine),
      spaceBefore: Math.round(spaceBefore),
      lineGap: gap,
      size: Math.max(...group.map((line) => line.size)),
      heading: 0,
      top: first.y - first.size,
      order: first.order,
    });
    previousLast = group.at(-1) ?? null;
    group = [];
    gap = null;
  };

  for (const line of lines) {
    const prev = group.at(-1);
    if (!prev) {
      group.push(line);
      continue;
    }
    const between = line.y - prev.y;
    const width = prev.regionRight - prev.regionLeft;
    const prevRuns = lineRuns(prev);
    const lineRunsNow = lineRuns(line);
    const text = runsText(lineRunsNow).trimStart();
    const breaks =
      line.region !== prev.region ||
      between <= 0 ||
      Math.abs(line.size - prev.size) > 0.15 * prev.size ||
      (gap !== null
        ? between > gap * 1.3 + 0.5
        : between > 1.75 * Math.max(line.size, prev.size)) ||
      BULLET.test(text) ||
      (line.x0 > prev.x0 + 1.5 * line.size && prev.x1 > prev.regionRight - 0.1 * width) ||
      (prev.x1 < prev.regionRight - 0.15 * width &&
        ENDS_SENTENCE.test(runsText(prevRuns).trimEnd())) ||
      (allBold(prevRuns) && !allBold(lineRunsNow));
    if (breaks) {
      close();
      group.push(line);
      continue;
    }
    if (gap === null) gap = between;
    group.push(line);
  }
  close();
  return paragraphs.filter((paragraph) => paragraph.runs.length > 0);
}

/**
 * Marks headings: paragraphs of at most three lines and 200 characters whose size is at least a
 * fifth larger than the body text. The largest such size is Heading 1, the next Heading 2, the
 * rest Heading 3. The body size is the size most characters have.
 */
export function markHeadings(paragraphs: Paragraph[]): void {
  const weight = new Map<number, number>();
  for (const paragraph of paragraphs) {
    for (const run of paragraph.runs) {
      const size = run.style.halfPoints;
      weight.set(size, (weight.get(size) ?? 0) + run.text.length);
    }
  }
  let body = 0;
  let most = -1;
  for (const [size, count] of weight) {
    if (count > most) {
      most = count;
      body = size;
    }
  }
  if (body === 0) return;
  const isCandidate = (paragraph: Paragraph) => {
    const text = runsText(paragraph.runs);
    return paragraph.size * 2 >= body * 1.2 && text.length <= 200 && !text.includes("\t");
  };
  const sizes = [
    ...new Set(paragraphs.filter(isCandidate).map((paragraph) => Math.round(paragraph.size * 2))),
  ].sort((a, b) => b - a);
  for (const paragraph of paragraphs) {
    if (!isCandidate(paragraph)) continue;
    const rank = sizes.indexOf(Math.round(paragraph.size * 2));
    paragraph.heading = rank === 0 ? 1 : rank === 1 ? 2 : 3;
  }
}

/**
 * The blocks of one page: its paragraphs, with each picture placed before the first paragraph
 * that starts below its top in the same reading order.
 */
export function pageBlocks(page: PageContent): Block[] {
  const lines = readingOrder(page);
  const paragraphs = buildParagraphs(lines);
  const pictures = page.pictures
    .filter((picture) => picture.width >= 8 && picture.height >= 8)
    .sort((a, b) => a.y - b.y || a.x - b.x);
  const blocks: Block[] = [...paragraphs];
  for (const picture of pictures) {
    const centre = picture.x + picture.width / 2;
    // The first line of the same column that starts below the picture's top.
    const after = lines.find((line) => {
      const inColumn = centre >= line.regionLeft - 1 && centre <= line.regionRight + 1;
      return inColumn && line.y - line.size >= picture.y;
    });
    const order = after ? after.order - 0.5 : Number.MAX_SAFE_INTEGER;
    blocks.push({
      kind: "picture",
      image: picture.image,
      width: picture.width,
      height: picture.height,
      top: picture.y,
      order,
    });
  }
  blocks.sort((a, b) => a.order - b.order);
  // The space above a paragraph that follows a picture is measured from the picture's bottom.
  for (let index = 1; index < blocks.length; index++) {
    const block = blocks[index];
    const before = blocks[index - 1];
    if (block?.kind === "paragraph" && before?.kind === "picture") {
      const gap = block.top - (before.top + before.height);
      block.spaceBefore = Math.round(Math.max(0, Math.min(72, gap)));
    }
  }
  return blocks;
}

// ---------------------------------------------------------------------------------------------
// The .docx

const NS = {
  w: "http://schemas.openxmlformats.org/wordprocessingml/2006/main",
  r: "http://schemas.openxmlformats.org/officeDocument/2006/relationships",
  wp: "http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing",
  a: "http://schemas.openxmlformats.org/drawingml/2006/main",
  pic: "http://schemas.openxmlformats.org/drawingml/2006/picture",
  rels: "http://schemas.openxmlformats.org/package/2006/relationships",
  types: "http://schemas.openxmlformats.org/package/2006/content-types",
} as const;

const REL = {
  document: "http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument",
  styles: "http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles",
  image: "http://schemas.openxmlformats.org/officeDocument/2006/relationships/image",
  core: "http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties",
  app: "http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties",
} as const;

const XML_HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';

/** Points to twentieths of a point (twips), Word's unit for spacing and indents. */
const twips = (points: number) => Math.round(points * 20);
/** Points to English Metric Units, DrawingML's unit: 12,700 per point. */
const emu = (points: number) => Math.round(points * 12_700);

function runXml(run: Run, body: RunStyle | null): string {
  const props: string[] = [];
  const family = escapeXml(run.style.family);
  if (!body || run.style.family !== body.family)
    props.push(`<w:rFonts w:ascii="${family}" w:hAnsi="${family}" w:cs="${family}"/>`);
  if (run.style.bold) props.push("<w:b/><w:bCs/>");
  if (run.style.italic) props.push("<w:i/><w:iCs/>");
  if (!body || run.style.halfPoints !== body.halfPoints)
    props.push(`<w:sz w:val="${run.style.halfPoints}"/><w:szCs w:val="${run.style.halfPoints}"/>`);
  const rPr = props.length > 0 ? `<w:rPr>${props.join("")}</w:rPr>` : "";
  const parts = run.text.split("\t");
  const content = parts
    .map((part, index) => (index > 0 ? "<w:tab/>" : "") + (part === "" ? "" : textXml(part)))
    .join("");
  return `<w:r>${rPr}${content}</w:r>`;
}

const textXml = (text: string) => `<w:t xml:space="preserve">${escapeXml(text)}</w:t>`;

function paragraphXml(paragraph: Paragraph, body: RunStyle | null, pageBreak: boolean): string {
  const props: string[] = [];
  if (paragraph.heading > 0) props.push(`<w:pStyle w:val="Heading${paragraph.heading}"/>`);
  if (pageBreak) props.push("<w:pageBreakBefore/>");
  const spacing = [`w:before="${twips(paragraph.spaceBefore)}"`, 'w:after="0"'];
  if (paragraph.lineGap !== null)
    spacing.push(`w:line="${twips(paragraph.lineGap)}"`, 'w:lineRule="atLeast"');
  props.push(`<w:spacing ${spacing.join(" ")}/>`);
  if (paragraph.indent > 0 || paragraph.firstLine !== 0) {
    const first =
      paragraph.firstLine > 0
        ? ` w:firstLine="${twips(paragraph.firstLine)}"`
        : paragraph.firstLine < 0
          ? ` w:hanging="${twips(-paragraph.firstLine)}"`
          : "";
    const left = paragraph.indent + Math.max(0, -paragraph.firstLine);
    props.push(`<w:ind w:left="${twips(left)}"${first}/>`);
  }
  if (paragraph.align !== "left") props.push(`<w:jc w:val="${paragraph.align}"/>`);
  return `<w:p><w:pPr>${props.join("")}</w:pPr>${paragraph.runs.map((run) => runXml(run, body)).join("")}</w:p>`;
}

function pictureXml(
  picture: PictureBlock,
  relId: string,
  id: number,
  maxWidth: number,
  pageBreak: boolean,
): string {
  const scale = picture.width > maxWidth ? maxWidth / picture.width : 1;
  const cx = emu(picture.width * scale);
  const cy = emu(picture.height * scale);
  const name = `Picture ${id}`;
  const pPr = pageBreak ? "<w:pPr><w:pageBreakBefore/></w:pPr>" : "";
  return `<w:p>${pPr}<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/><wp:docPr id="${id}" name="${name}"/><a:graphic xmlns:a="${NS.a}"><a:graphicData uri="${NS.pic}"><pic:pic xmlns:pic="${NS.pic}"><pic:nvPicPr><pic:cNvPr id="${id}" name="${name}"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${relId}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>`;
}

/** The style most characters of the document have: written once, in the document defaults. */
function bodyStyle(pages: readonly Block[][]): RunStyle | null {
  const weight = new Map<string, { style: RunStyle; count: number }>();
  for (const blocks of pages) {
    for (const block of blocks) {
      if (block.kind !== "paragraph" || block.heading > 0) continue;
      for (const run of block.runs) {
        const key = `${run.style.family}|${run.style.halfPoints}`;
        const entry = weight.get(key) ?? {
          style: { ...run.style, bold: false, italic: false },
          count: 0,
        };
        entry.count += run.text.length;
        weight.set(key, entry);
      }
    }
  }
  let best: { style: RunStyle; count: number } | null = null;
  for (const entry of weight.values()) if (!best || entry.count > best.count) best = entry;
  return best?.style ?? null;
}

function stylesXml(body: RunStyle | null): string {
  const family = escapeXml(body?.family ?? "Calibri");
  const size = body?.halfPoints ?? 22;
  const heading = (level: 1 | 2 | 3) =>
    `<w:style w:type="paragraph" w:styleId="Heading${level}"><w:name w:val="heading ${level}"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:uiPriority w:val="9"/><w:qFormat/><w:pPr><w:keepNext/><w:keepLines/><w:outlineLvl w:val="${level - 1}"/></w:pPr></w:style>`;
  return `${XML_HEAD}<w:styles xmlns:w="${NS.w}"><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="${family}" w:hAnsi="${family}" w:cs="${family}" w:eastAsia="${family}"/><w:sz w:val="${size}"/><w:szCs w:val="${size}"/><w:lang w:val="en-US"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="0" w:line="240" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>${heading(1)}${heading(2)}${heading(3)}</w:styles>`;
}

export interface DocxOptions {
  pageBreaks: boolean;
  /** The document title, written in its properties: the file name without .pdf. */
  title: string;
}

export interface DocxParts {
  /** Every text part of the .docx, by path. */
  files: Record<string, string>;
  /** The picture each media path holds, by index into the encoded pictures. */
  media: Array<{ path: string; image: number }>;
  stats: Omit<Stats, "scannedPages">;
  preview: PreviewBlock[];
}

/**
 * The parts of a .docx for the pages' blocks. The page size and margins are the first page's: its
 * size, and the space its text leaves around it, kept between a half inch and an inch and a half.
 */
export function buildDocx(
  pages: ReadonlyArray<{ page: PageContent; blocks: Block[] }>,
  pictures: readonly EncodedPicture[],
  options: DocxOptions,
): DocxParts {
  const first = pages[0]?.page ?? { width: 612, height: 792, pieces: [], pictures: [] };
  const allPieces = first.pieces.filter((piece) => piece.text.trim() !== "");
  const clamp = (value: number) => Math.max(36, Math.min(108, value));
  const marginLeft = clamp(allPieces.length ? Math.min(...allPieces.map((p) => p.x)) : 72);
  const marginRight = clamp(
    allPieces.length ? first.width - Math.max(...allPieces.map((p) => p.x + p.width)) : 72,
  );
  const marginTop = clamp(allPieces.length ? Math.min(...allPieces.map((p) => p.y - p.size)) : 72);
  const marginBottom = clamp(
    allPieces.length ? first.height - Math.max(...allPieces.map((p) => p.y)) - 6 : 72,
  );
  const textWidth = Math.max(72, first.width - marginLeft - marginRight);

  const body = bodyStyle(pages.map((entry) => entry.blocks));
  const media: Array<{ path: string; image: number }> = [];
  const relIds = new Map<number, string>();
  const parts: string[] = [];
  const stats = { pages: pages.length, paragraphs: 0, headings: 0, pictures: 0 };
  const preview: PreviewBlock[] = [];
  let pictureId = 0;

  pages.forEach(({ blocks }, pageIndex) => {
    blocks.forEach((block, blockIndex) => {
      const pageBreak = options.pageBreaks && pageIndex > 0 && blockIndex === 0;
      if (block.kind === "paragraph") {
        parts.push(paragraphXml(block, body, pageBreak));
        stats.paragraphs++;
        if (block.heading > 0) stats.headings++;
        if (preview.length < 40) {
          const text = runsText(block.runs).replaceAll("\t", " ");
          preview.push(
            block.heading > 0
              ? { kind: "heading", level: block.heading as 1 | 2 | 3, text }
              : { kind: "paragraph", text },
          );
        }
        return;
      }
      const picture = pictures[block.image];
      if (!picture) return;
      let relId = relIds.get(block.image);
      if (!relId) {
        relId = `rIdImage${relIds.size + 1}`;
        relIds.set(block.image, relId);
        media.push({
          path: `word/media/image${relIds.size}.${picture.type === "png" ? "png" : "jpeg"}`,
          image: block.image,
        });
      }
      pictureId++;
      parts.push(pictureXml(block, relId, pictureId, textWidth, pageBreak));
      stats.pictures++;
      if (preview.length < 40) preview.push({ kind: "picture" });
    });
  });
  if (parts.length === 0) parts.push("<w:p/>");

  const landscape = first.width > first.height;
  const sectPr = `<w:sectPr><w:pgSz w:w="${twips(first.width)}" w:h="${twips(first.height)}"${landscape ? ' w:orient="landscape"' : ""}/><w:pgMar w:top="${twips(marginTop)}" w:right="${twips(marginRight)}" w:bottom="${twips(marginBottom)}" w:left="${twips(marginLeft)}" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr>`;
  const document = `${XML_HEAD}<w:document xmlns:w="${NS.w}" xmlns:r="${NS.r}" xmlns:wp="${NS.wp}"><w:body>${parts.join("")}${sectPr}</w:body></w:document>`;

  const imageRels = [...relIds.entries()]
    .map(([image, id]) => {
      const entry = media.find((item) => item.image === image);
      return entry
        ? `<Relationship Id="${id}" Type="${REL.image}" Target="${entry.path.slice("word/".length)}"/>`
        : "";
    })
    .join("");
  const files: Record<string, string> = {
    "[Content_Types].xml": `${XML_HEAD}<Types xmlns="${NS.types}"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Default Extension="jpeg" ContentType="image/jpeg"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/><Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/></Types>`,
    "_rels/.rels": `${XML_HEAD}<Relationships xmlns="${NS.rels}"><Relationship Id="rId1" Type="${REL.document}" Target="word/document.xml"/><Relationship Id="rId2" Type="${REL.core}" Target="docProps/core.xml"/><Relationship Id="rId3" Type="${REL.app}" Target="docProps/app.xml"/></Relationships>`,
    "word/document.xml": document,
    "word/styles.xml": stylesXml(body),
    "word/_rels/document.xml.rels": `${XML_HEAD}<Relationships xmlns="${NS.rels}"><Relationship Id="rIdStyles" Type="${REL.styles}" Target="styles.xml"/>${imageRels}</Relationships>`,
    "docProps/core.xml": `${XML_HEAD}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>${escapeXml(options.title)}</dc:title></cp:coreProperties>`,
    "docProps/app.xml": `${XML_HEAD}<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>NetworksInsights PDF to Word</Application></Properties>`,
  };
  return { files, media, stats, preview };
}

/** Marks headings across the whole document, so sizes compare between pages. */
export function documentBlocks(pages: readonly PageContent[]): Block[][] {
  const blocks = pages.map(pageBlocks);
  markHeadings(blocks.flat().filter((block): block is Paragraph => block.kind === "paragraph"));
  return blocks;
}

/** Pages with pictures and no text: probably scanned. */
export function scannedPages(pages: readonly PageContent[]): number {
  return pages.filter(
    (page) => page.pictures.length > 0 && page.pieces.every((piece) => piece.text.trim() === ""),
  ).length;
}

/** "report.pdf" → "report.docx". */
export function outputName(inputName: string): string {
  const stem = inputName.replace(/\.pdf$/i, "").trim() || "document";
  return `${stem}.docx`;
}

/** The title written in the document's properties. */
export function titleOf(inputName: string): string {
  return inputName.replace(/\.pdf$/i, "").trim() || "Document";
}

/** Bytes as the page shows them: "12.5 MB", "980 KB". */
export function formatSize(bytes: number): string {
  const units = [
    ["GB", 1024 ** 3],
    ["MB", 1024 ** 2],
    ["KB", 1024],
  ] as const;
  for (const [unit, size] of units) {
    if (bytes >= size) {
      const value = bytes / size;
      const shown = Number.isInteger(value) ? String(value) : value.toFixed(1);
      return `${shown} ${unit}`;
    }
  }
  return `${bytes} ${bytes === 1 ? "byte" : "bytes"}`;
}
