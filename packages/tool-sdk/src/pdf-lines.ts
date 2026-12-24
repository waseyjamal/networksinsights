// The text of a PDF page as lines in reading order (ADR 0093): the pieces PDF.js finds become lines by
// their baselines, and a page set in two columns is read left column first. PDF to Word builds its
// paragraphs from these lines; ATS Resume Checker reads a resume with them. Pure: no DOM, no Node, no
// network. The tool's worker.ts reads the PDF with PDF.js and hands over the pieces.

/** What PDF.js says about a font. */
export interface FontInfo {
  /** The font's name in the PDF, such as "ABCDEF+Calibri-Bold". */
  name: string;
  bold: boolean;
  italic: boolean;
  serif: boolean;
  mono: boolean;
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

/** Whether a font is bold or italic, by what PDF.js knows of it or by its name. */
export const isBold = (font: FontInfo) =>
  font.bold || /bold|black|heavy|semibold|demibold|demi\b/i.test(font.name);
export const isItalic = (font: FontInfo) => font.italic || /italic|oblique/i.test(font.name);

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

export interface Line {
  pieces: TextPiece[];
  x0: number;
  x1: number;
  y: number;
  size: number;
}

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
export function segments(line: Line): TextPiece[][] {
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
export function readingOrder(page: { width: number; pieces: readonly TextPiece[] }): PlacedLine[] {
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
