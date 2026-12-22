// The layout half of "Word to PDF Converter": places the document model from docx.ts on pages.
// Lines are broken and justified, paragraphs paginated, tables measured, headers and footers
// repeated with their page numbers. Pure: text is measured by a Measurer that worker.ts makes
// from the fonts it loaded, and the result is a list of marks (text, rectangles, lines,
// pictures) per page that worker.ts draws with pdf-lib. Coordinates are points from the page's
// top left corner.

import type {
  Block,
  Cell,
  Edges,
  Inline,
  Paragraph,
  RunStyle,
  Section,
  Table,
  WordDocument,
} from "./docx";

// ---------------------------------------------------------------------------------------------
// Fonts

/** The Noto fonts this tool can use (apps/web/src/config/fonts.ts serves them). */
export type FontKey =
  | "sans"
  | "sans-bold"
  | "sans-italic"
  | "sans-bold-italic"
  | "serif"
  | "serif-bold"
  | "serif-italic"
  | "serif-bold-italic"
  | "mono"
  | "mono-bold"
  | "deva"
  | "deva-bold";

export interface Measurer {
  /** The advance width of the text, shaped, in points. */
  width(text: string, font: FontKey, size: number): number;
  /** True when the font is loaded and has a glyph for the character. */
  has(codePoint: number, font: FontKey): boolean;
  /** Ascent and descent as fractions of the font size, both positive. */
  metrics(font: FontKey): { ascent: number; descent: number };
}

export type Family = "sans" | "serif" | "mono";

/** Which Noto family stands in for a font named in Word. */
export function familyClass(name: string): Family {
  const lower = name.toLowerCase();
  if (
    /mono|courier|consolas|menlo|monaco|lucida console|source code|fira code|typewriter/.test(lower)
  )
    return "mono";
  // Word's Hindi fonts: their Latin letters are plain, so Noto Sans stands in.
  if (/mangal|kokila|utsaah|aparajita|nirmala/.test(lower)) return "sans";
  if (
    (lower.includes("serif") && !lower.includes("sans")) ||
    /times|georgia|cambria|garamond|palatino|book antiqua|baskerville|bookman|minion|century schoolbook|constantia|rockwell|didot|bodoni|merriweather|lora|playfair/.test(
      lower,
    )
  )
    return "serif";
  return "sans";
}

/** True for Devanagari, the script of Hindi, Marathi and Nepali, and its Vedic signs. */
export function isDevanagari(code: number): boolean {
  return (
    (code >= 0x0900 && code <= 0x097f) ||
    (code >= 0xa8e0 && code <= 0xa8ff) ||
    (code >= 0x1cd0 && code <= 0x1cff)
  );
}

/** Joiners and marks that belong to the character before them. */
const joins = (code: number) =>
  code === 0x200c || code === 0x200d || (code >= 0xfe00 && code <= 0xfe0f);

/** Shapes and arrows that only Noto Sans Mono, of the four fonts, has. */
const monoSymbol = (code: number) =>
  (code >= 0x2190 && code <= 0x21ff) || (code >= 0x2500 && code <= 0x25ff);

interface FontChoice {
  font: FontKey;
  /** Slanted by the tool: the font has no italic of its own. */
  skew: boolean;
  size: number;
  devanagari: boolean;
}

function baseChoice(style: RunStyle, devanagari: boolean): FontChoice {
  if (devanagari) {
    const bold = style.csBold ?? style.bold;
    const italic = style.csItalic ?? style.italic;
    return {
      font: bold ? "deva-bold" : "deva",
      skew: italic,
      size: style.csSize ?? style.size,
      devanagari,
    };
  }
  const family = familyClass(style.family);
  if (family === "mono")
    return {
      font: style.bold ? "mono-bold" : "mono",
      skew: style.italic,
      size: style.size,
      devanagari,
    };
  const font = `${family}${style.bold ? "-bold" : ""}${style.italic ? "-italic" : ""}` as FontKey;
  return { font, skew: false, size: style.size, devanagari };
}

/** The fonts a document needs, from its text and styles, so worker.ts loads only those. */
export function fontsNeeded(document: WordDocument): FontKey[] {
  const keys = new Set<FontKey>(["sans"]);
  const visitText = (text: string, style: RunStyle) => {
    let latin = false;
    for (const char of text) {
      const code = char.codePointAt(0) ?? 0;
      if (isDevanagari(code)) keys.add(baseChoice(style, true).font);
      else if (monoSymbol(code)) keys.add(style.bold ? "mono-bold" : "mono");
      else latin = true;
    }
    if (latin) keys.add(baseChoice(style, false).font);
  };
  const visitBlocks = (blocks: readonly Block[]) => {
    for (const block of blocks) {
      if (block.kind === "table") {
        for (const row of block.rows) for (const cell of row.cells) visitBlocks(cell.blocks);
        continue;
      }
      if (block.label) visitText(block.label.text, block.label.style);
      for (const inline of block.inlines) {
        if (inline.kind === "text") visitText(inline.text, inline.style);
        else if (inline.kind === "field") visitText("0123456789", inline.style);
      }
    }
  };
  for (const section of document.sections) {
    visitBlocks(section.blocks);
    for (const part of [section.header, section.footer, section.firstHeader, section.firstFooter])
      if (part) visitBlocks(part);
  }
  return [...keys].sort();
}

const SCRIPTS: ReadonlyArray<readonly [number, number, string]> = [
  [0x0370, 0x03ff, "Greek"],
  [0x0590, 0x05ff, "Hebrew"],
  [0x0600, 0x06ff, "Arabic"],
  [0x0750, 0x077f, "Arabic"],
  [0x0980, 0x09ff, "Bengali"],
  [0x0a00, 0x0a7f, "Gurmukhi"],
  [0x0a80, 0x0aff, "Gujarati"],
  [0x0b00, 0x0b7f, "Odia"],
  [0x0b80, 0x0bff, "Tamil"],
  [0x0c00, 0x0c7f, "Telugu"],
  [0x0c80, 0x0cff, "Kannada"],
  [0x0d00, 0x0d7f, "Malayalam"],
  [0x0d80, 0x0dff, "Sinhala"],
  [0x0e00, 0x0e7f, "Thai"],
  [0x0e80, 0x0eff, "Lao"],
  [0x0f00, 0x0fff, "Tibetan"],
  [0x1000, 0x109f, "Myanmar"],
  [0x10a0, 0x10ff, "Georgian"],
  [0x1100, 0x11ff, "Korean"],
  [0x1780, 0x17ff, "Khmer"],
  [0x3040, 0x30ff, "Japanese"],
  [0x3400, 0x4dbf, "Chinese"],
  [0x4e00, 0x9fff, "Chinese"],
  [0xac00, 0xd7af, "Korean"],
  [0xfb50, 0xfdff, "Arabic"],
  [0xfe70, 0xfeff, "Arabic"],
  [0x1f300, 0x1faff, "Emoji"],
];

/** The name of the script a character belongs to, for the list of what could not be drawn. */
export function scriptName(code: number): string {
  for (const [from, to, name] of SCRIPTS) if (code >= from && code <= to) return name;
  return "Other symbols";
}

// ---------------------------------------------------------------------------------------------
// Marks

export type Mark =
  | {
      kind: "text";
      x: number;
      /** The baseline. */
      y: number;
      text: string;
      font: FontKey;
      size: number;
      color: string;
      skew: boolean;
      /** Devanagari is drawn in display order; the words in typed order go with it (ActualText). */
      actualText: boolean;
    }
  | { kind: "rect"; x: number; y: number; width: number; height: number; color: string }
  | { kind: "line"; x1: number; y1: number; x2: number; y2: number; width: number; color: string }
  | { kind: "image"; x: number; y: number; width: number; height: number; target: string };

export interface LaidOutPage {
  width: number;
  height: number;
  marks: Mark[];
}

export interface LayoutResult {
  pages: LaidOutPage[];
  /** Characters no loaded font could draw, by script. */
  missing: Record<string, number>;
  /** True when the page limit cut the document short. */
  cut: boolean;
}

export interface LayoutOptions {
  maxPages: number;
}

// ---------------------------------------------------------------------------------------------
// Tokens and lines

interface Piece {
  text: string;
  font: FontKey;
  size: number;
  skew: boolean;
  devanagari: boolean;
  width: number;
  style: RunStyle;
  /** Points the baseline moves up (superscript) or down (negative, subscript). */
  rise: number;
}

type Token =
  | { kind: "word"; pieces: Piece[]; width: number }
  | { kind: "space"; piece: Piece; width: number }
  | { kind: "tab"; piece: Piece }
  | { kind: "break"; page: boolean }
  | { kind: "image"; target: string; width: number; height: number };

type Item =
  | { kind: "piece"; piece: Piece; x: number; space: boolean }
  | { kind: "image"; target: string; x: number; width: number; height: number };

interface Line {
  items: Item[];
  /** Where the text ends, without trailing spaces. */
  end: number;
  start: number;
  ascent: number;
  descent: number;
  height: number;
  /** The baseline, from the line's top. */
  baseline: number;
  pageBreakAfter: boolean;
  /** The line ends at a break or the paragraph's end: never stretched to justify. */
  last: boolean;
}

interface Env {
  measure: Measurer;
  defaultTab: number;
  page: number;
  pages: number;
  missing: Record<string, number>;
  /** Set when a "pages" field was used, so the document is laid out again with the total. */
  usedTotal: { value: boolean };
}

/** The font a character is drawn with: the style's font, else any loaded font that has it. */
function chooseFont(code: number, style: RunStyle, env: Env): FontChoice {
  const choice = baseChoice(style, isDevanagari(code));
  if (code <= 0x20 || code === 0xa0 || env.measure.has(code, choice.font)) return choice;
  const family = familyClass(style.family);
  const fallbacks: FontKey[] = monoSymbol(code)
    ? [style.bold ? "mono-bold" : "mono", "mono"]
    : [`${family === "mono" ? "sans" : family}` as FontKey, "sans", "serif", "mono", "deva"];
  for (const font of fallbacks) {
    if (env.measure.has(code, font))
      return { ...choice, font, skew: choice.skew || (style.italic && !font.includes("italic")) };
  }
  const name = scriptName(code);
  env.missing[name] = (env.missing[name] ?? 0) + 1;
  return choice;
}

function piecesOf(text: string, style: RunStyle, env: Env): Piece[] {
  const pieces: Piece[] = [];
  const shown = style.caps ? text.toUpperCase() : text;
  const superOrSub = style.vertAlign !== "baseline";
  let previous: FontChoice | null = null;
  for (const char of shown) {
    const code = char.codePointAt(0) ?? 0;
    const choice: FontChoice = previous && joins(code) ? previous : chooseFont(code, style, env);
    const last = pieces.at(-1);
    if (
      last &&
      previous &&
      choice.font === previous.font &&
      choice.skew === previous.skew &&
      choice.size === previous.size
    ) {
      last.text += char;
    } else {
      const size = superOrSub ? choice.size * 0.65 : choice.size;
      const rise =
        style.vertAlign === "superscript"
          ? choice.size * 0.33
          : style.vertAlign === "subscript"
            ? -choice.size * 0.14
            : 0;
      pieces.push({
        text: char,
        font: choice.font,
        size,
        skew: choice.skew,
        devanagari: choice.devanagari,
        width: 0,
        style,
        rise,
      });
    }
    previous = choice;
  }
  for (const piece of pieces) piece.width = env.measure.width(piece.text, piece.font, piece.size);
  return pieces;
}

const isSpace = (char: string) => char === " " || char === "\t";
/** Break opportunities after these, inside a word. */
const BREAK_AFTER = new Set(["-", "\u2010", "/", "\u2013", "\u2014"]);

/** The tokens of a paragraph's inlines: words, spaces, tabs, breaks and pictures. */
function tokensOf(inlines: readonly Inline[], env: Env): Token[] {
  const tokens: Token[] = [];
  let word: Piece[] = [];
  const endWord = () => {
    if (word.length === 0) return;
    tokens.push({
      kind: "word",
      pieces: word,
      width: word.reduce((sum, piece) => sum + piece.width, 0),
    });
    word = [];
  };
  const addText = (text: string, style: RunStyle) => {
    let chunk = "";
    const flushChunk = () => {
      if (chunk !== "") word.push(...piecesOf(chunk, style, env));
      chunk = "";
    };
    let spaces = "";
    const flushSpaces = () => {
      if (spaces === "") return;
      const [piece] = piecesOf(spaces, style, env);
      if (piece) tokens.push({ kind: "space", piece, width: piece.width });
      spaces = "";
    };
    for (const char of text) {
      if (isSpace(char)) {
        flushChunk();
        endWord();
        spaces += " ";
        continue;
      }
      flushSpaces();
      chunk += char;
      if (BREAK_AFTER.has(char)) {
        flushChunk();
        endWord();
      }
    }
    flushChunk();
    flushSpaces();
  };
  for (const inline of inlines) {
    switch (inline.kind) {
      case "text":
        addText(inline.text, inline.style);
        break;
      case "field": {
        if (inline.field === "pages") env.usedTotal.value = true;
        addText(String(inline.field === "page" ? env.page : env.pages), inline.style);
        break;
      }
      case "tab": {
        endWord();
        const [piece] = piecesOf(" ", inline.style, env);
        if (piece) tokens.push({ kind: "tab", piece: { ...piece, text: "", width: 0 } });
        break;
      }
      case "break":
        endWord();
        tokens.push({ kind: "break", page: inline.type === "page" });
        break;
      case "image":
        endWord();
        tokens.push({
          kind: "image",
          target: inline.target,
          width: inline.width,
          height: inline.height,
        });
        break;
    }
  }
  endWord();
  return tokens;
}

/** Splits a word too wide for any line into parts that fit, at character boundaries. */
function splitWord(
  token: Extract<Token, { kind: "word" }>,
  width: number,
  env: Env,
): Array<Extract<Token, { kind: "word" }>> {
  const parts: Array<Extract<Token, { kind: "word" }>> = [];
  let current: Piece[] = [];
  let currentWidth = 0;
  const segmenter =
    typeof Intl.Segmenter === "function"
      ? new Intl.Segmenter("en", { granularity: "grapheme" })
      : null;
  for (const piece of token.pieces) {
    const clusters = segmenter
      ? [...segmenter.segment(piece.text)].map((s) => s.segment)
      : [...piece.text];
    for (const cluster of clusters) {
      const clusterWidth = env.measure.width(cluster, piece.font, piece.size);
      if (currentWidth + clusterWidth > width && current.length > 0) {
        parts.push({ kind: "word", pieces: current, width: currentWidth });
        current = [];
        currentWidth = 0;
      }
      const last = current.at(-1);
      if (
        last &&
        last.font === piece.font &&
        last.size === piece.size &&
        last.style === piece.style
      ) {
        last.text += cluster;
        last.width += clusterWidth;
      } else current.push({ ...piece, text: cluster, width: clusterWidth });
      currentWidth += clusterWidth;
    }
  }
  if (current.length > 0) parts.push({ kind: "word", pieces: current, width: currentWidth });
  return parts;
}

/** The next tab stop after x: a stop of the paragraph, the hanging indent, or a default stop. */
function nextTab(x: number, paragraph: Paragraph, env: Env): number {
  const stops = [...paragraph.style.tabs];
  if (paragraph.style.firstLine < 0) stops.push(paragraph.style.indentLeft);
  const explicit = stops.filter((stop) => stop > x + 0.01).sort((a, b) => a - b)[0];
  if (explicit !== undefined) return explicit;
  return (Math.floor(x / env.defaultTab + 1e-6) + 1) * env.defaultTab;
}

/** Breaks a paragraph into lines that fit `width`. */
function breakLines(paragraph: Paragraph, width: number, env: Env, maxImageHeight: number): Line[] {
  const style = paragraph.style;
  const left = style.indentLeft;
  const right = width - style.indentRight;
  const tokens = tokensOf(paragraph.inlines, env);
  const lines: Line[] = [];
  let items: Item[] = [];
  let first = true;
  let start = left + style.firstLine;
  let x = start;
  let pendingSpaces: Item[] = [];
  let pendingWidth = 0;

  const finish = (pageBreak: boolean, last: boolean) => {
    lines.push(measureLine(items, start, pageBreak, last, paragraph, env));
    items = [];
    pendingSpaces = [];
    pendingWidth = 0;
    first = false;
    start = left;
    x = start;
  };

  if (paragraph.label) {
    const labelPieces = piecesOf(paragraph.label.text, paragraph.label.style, env);
    let labelX = x;
    for (const piece of labelPieces) {
      items.push({ kind: "piece", piece, x: labelX, space: false });
      labelX += piece.width;
    }
    if (paragraph.label.suffix === "tab") x = Math.max(nextTab(labelX, paragraph, env), labelX);
    else if (paragraph.label.suffix === "space")
      x =
        labelX + env.measure.width(" ", labelPieces[0]?.font ?? "sans", paragraph.label.style.size);
    else x = labelX;
  }

  const place = (token: Extract<Token, { kind: "word" | "image" }>) => {
    const tokenWidth = token.width;
    if (items.length > 0 && x + pendingWidth + tokenWidth > right + 0.01) finish(false, false);
    else if (pendingSpaces.length > 0) {
      items.push(...pendingSpaces);
      x += pendingWidth;
    }
    pendingSpaces = [];
    pendingWidth = 0;
    if (token.kind === "image") {
      items.push({
        kind: "image",
        target: token.target,
        x,
        width: token.width,
        height: token.height,
      });
    } else {
      for (const piece of token.pieces) {
        items.push({ kind: "piece", piece, x, space: false });
        x += piece.width;
      }
      return;
    }
    x += tokenWidth;
  };

  for (const token of tokens) {
    switch (token.kind) {
      case "word": {
        const room = right - (items.length > 0 ? left : x);
        if (token.width > right - left && token.width > room) {
          for (const part of splitWord(token, Math.max(right - left, 1), env)) place(part);
        } else place(token);
        break;
      }
      case "image": {
        const available = Math.max(right - left, 1);
        const scale = Math.min(1, available / token.width, maxImageHeight / token.height);
        place({ ...token, width: token.width * scale, height: token.height * scale });
        break;
      }
      case "space":
        if (items.length === 0 && lines.length > 0 && !first) break;
        pendingSpaces.push({ kind: "piece", piece: token.piece, x: x + pendingWidth, space: true });
        pendingWidth += token.width;
        break;
      case "tab": {
        items.push(...pendingSpaces);
        x += pendingWidth;
        pendingSpaces = [];
        pendingWidth = 0;
        let stop = nextTab(x, paragraph, env);
        if (stop > right + 0.01) {
          if (items.length > 0) finish(false, false);
          stop = nextTab(x, paragraph, env);
          if (stop > right) stop = x;
        }
        items.push({ kind: "piece", piece: { ...token.piece, width: stop - x }, x, space: true });
        x = stop;
        break;
      }
      case "break":
        finish(token.page, true);
        break;
    }
  }
  if (items.length > 0 || lines.length === 0 || tokens.at(-1)?.kind === "break")
    finish(false, true);
  const lastLine = lines.at(-1);
  if (lastLine) lastLine.last = true;
  return lines;
}

function measureLine(
  items: Item[],
  start: number,
  pageBreakAfter: boolean,
  last: boolean,
  paragraph: Paragraph,
  env: Env,
): Line {
  let ascent = 0;
  let descent = 0;
  let imageHeight = 0;
  let end = start;
  for (const item of items) {
    if (item.kind === "image") {
      imageHeight = Math.max(imageHeight, item.height);
      end = Math.max(end, item.x + item.width);
      continue;
    }
    const metrics = env.measure.metrics(item.piece.font);
    const size = item.piece.rise !== 0 ? item.piece.size / 0.65 : item.piece.size;
    ascent = Math.max(
      ascent,
      metrics.ascent * size,
      metrics.ascent * item.piece.size + item.piece.rise,
    );
    descent = Math.max(
      descent,
      metrics.descent * size,
      metrics.descent * item.piece.size - item.piece.rise,
    );
    if (!item.space) end = Math.max(end, item.x + item.piece.width);
  }
  if (ascent === 0 && descent === 0) {
    const choice = baseChoice(paragraph.markStyle, false);
    const metrics = env.measure.metrics(choice.font);
    ascent = metrics.ascent * choice.size;
    descent = metrics.descent * choice.size;
  }
  const natural = ascent + descent;
  const rule = paragraph.style.line;
  let height: number;
  if (rule.rule === "exact") height = rule.value;
  else if (rule.rule === "atLeast") height = Math.max(natural, rule.value, imageHeight + descent);
  else height = Math.max(natural * rule.value, imageHeight + descent);
  const baseline = height - descent;
  return {
    items,
    start,
    end,
    ascent: Math.max(ascent, imageHeight),
    descent,
    height,
    baseline,
    pageBreakAfter,
    last,
  };
}

/** The marks of one line, with its top at `top` and its frame's left edge at `left`. */
function lineMarks(
  line: Line,
  paragraph: Paragraph,
  width: number,
  left: number,
  top: number,
): Mark[] {
  const style = paragraph.style;
  const right = width - style.indentRight;
  const room = right - line.start;
  const used = line.end - line.start;
  let shift = 0;
  let stretch = 0;
  if (style.align === "center") shift = Math.max(0, (room - used) / 2);
  else if (style.align === "right") shift = Math.max(0, room - used);
  else if (style.align === "both" && !line.last) {
    // Only the spaces after the last tab stretch, as in Word.
    let lastTab = -1;
    line.items.forEach((item, index) => {
      if (item.kind === "piece" && item.space && item.piece.text === "") lastTab = index;
    });
    const stretchable = line.items.filter(
      (item, index) =>
        index > lastTab &&
        item.kind === "piece" &&
        item.space &&
        item.x + item.piece.width <= line.end + 0.01,
    ).length;
    if (stretchable > 0) stretch = Math.max(0, room - used) / stretchable;
  }
  const marks: Mark[] = [];
  const baseline = top + line.baseline;
  let extra = 0;
  let lastTabIndex = -1;
  if (stretch > 0) {
    line.items.forEach((item, index) => {
      if (item.kind === "piece" && item.space && item.piece.text === "") lastTabIndex = index;
    });
  }
  // Words of one font in a line that is not stretched become one text mark with their spaces:
  // the same positions (pdf-lib applies no kerning), a smaller PDF and cleaner copying.
  let merge: { mark: Extract<Mark, { kind: "text" }>; end: number; spaces: string } | null = null;
  line.items.forEach((item, index) => {
    const x = left + item.x + shift + extra;
    if (item.kind === "image") {
      merge = null;
      marks.push({
        kind: "image",
        x,
        y: baseline - item.height,
        width: item.width,
        height: item.height,
        target: item.target,
      });
      return;
    }
    const piece = item.piece;
    let pieceWidth = piece.width;
    if (
      stretch > 0 &&
      item.space &&
      piece.text !== "" &&
      index > lastTabIndex &&
      item.x + piece.width <= line.end + 0.01
    ) {
      pieceWidth += stretch;
      extra += stretch;
    }
    // Trailing spaces draw nothing.
    if (item.space && item.x >= line.end - 0.01) return;
    const y = baseline - piece.rise;
    const color = piece.style.color ?? "000000";
    const joins = (open: typeof merge): open is NonNullable<typeof merge> =>
      open !== null &&
      stretch === 0 &&
      open.mark.font === piece.font &&
      open.mark.size === piece.size &&
      open.mark.color === color &&
      open.mark.skew === piece.skew &&
      open.mark.y === y &&
      Math.abs(open.end - x) < 0.01;
    if (item.space) {
      if (piece.text !== "" && joins(merge)) {
        merge.spaces += piece.text;
        merge.end += pieceWidth;
      } else merge = null;
    }
    if (piece.style.highlight) {
      marks.push({
        kind: "rect",
        x,
        y: baseline - line.ascent,
        width: pieceWidth,
        height: line.ascent + line.descent,
        color: piece.style.highlight,
      });
    }
    if (!item.space && piece.text !== "") {
      if (joins(merge)) {
        merge.mark.text += merge.spaces + piece.text;
        merge.end = x + piece.width;
        merge.spaces = "";
      } else {
        const mark: Extract<Mark, { kind: "text" }> = {
          kind: "text",
          x,
          y,
          text: piece.text,
          font: piece.font,
          size: piece.size,
          color,
          skew: piece.skew,
          actualText: piece.devanagari,
        };
        marks.push(mark);
        merge = { mark, end: x + piece.width, spaces: "" };
      }
    }
    const thickness = Math.max(0.5, piece.size * 0.06);
    if (piece.style.underline && pieceWidth > 0) {
      const at = y + piece.size * 0.13;
      marks.push({
        kind: "line",
        x1: x,
        y1: at,
        x2: x + pieceWidth,
        y2: at,
        width: thickness,
        color,
      });
    }
    if (piece.style.strike && pieceWidth > 0) {
      const at = y - piece.size * 0.28;
      marks.push({
        kind: "line",
        x1: x,
        y1: at,
        x2: x + pieceWidth,
        y2: at,
        width: thickness,
        color,
      });
    }
  });
  return marks;
}

// ---------------------------------------------------------------------------------------------
// Boxes: blocks stacked with no page breaks, for table cells, headers and footers

interface Box {
  height: number;
  marks: Mark[];
}

const translate = (marks: readonly Mark[], dx: number, dy: number): Mark[] =>
  marks.map((mark) => {
    if (mark.kind === "line")
      return { ...mark, x1: mark.x1 + dx, x2: mark.x2 + dx, y1: mark.y1 + dy, y2: mark.y2 + dy };
    return { ...mark, x: mark.x + dx, y: mark.y + dy };
  });

/** The space between two paragraphs: the larger of the one's space after and the other's before. */
function gapBetween(previous: Paragraph | null, next: Paragraph): number {
  if (!previous) return next.style.spaceBefore;
  const sameStyle = previous.styleId === next.styleId;
  const after = previous.style.contextualSpacing && sameStyle ? 0 : previous.style.spaceAfter;
  const before = next.style.contextualSpacing && sameStyle ? 0 : next.style.spaceBefore;
  return Math.max(after, before);
}

function paragraphBox(
  paragraph: Paragraph,
  width: number,
  env: Env,
  maxImageHeight: number,
): { lines: Line[]; height: number } {
  const lines = breakLines(paragraph, width, env, maxImageHeight);
  return { lines, height: lines.reduce((sum, line) => sum + line.height, 0) };
}

function shadingMark(
  paragraph: Paragraph,
  width: number,
  left: number,
  top: number,
  height: number,
): Mark | null {
  if (!paragraph.style.shading) return null;
  const x =
    left +
    Math.min(paragraph.style.indentLeft, paragraph.style.indentLeft + paragraph.style.firstLine);
  return {
    kind: "rect",
    x,
    y: top,
    width: width - paragraph.style.indentRight - (x - left),
    height,
    color: paragraph.style.shading,
  };
}

function stackBlocks(
  blocks: readonly Block[],
  width: number,
  env: Env,
  maxImageHeight: number,
): Box {
  const marks: Mark[] = [];
  let y = 0;
  let previous: Paragraph | null = null;
  for (const block of blocks) {
    if (block.kind === "table") {
      if (previous) y += previous.style.spaceAfter;
      const table = tableRows(block, width, env, maxImageHeight);
      for (const row of table.rows) {
        marks.push(...translate(row.marks, table.left, y));
        y += row.height;
      }
      previous = null;
      continue;
    }
    y += gapBetween(previous, block);
    const box = paragraphBox(block, width, env, maxImageHeight);
    const shade = shadingMark(block, width, 0, y, box.height);
    if (shade) marks.push(shade);
    for (const line of box.lines) {
      marks.push(...lineMarks(line, block, width, 0, y));
      y += line.height;
    }
    previous = block;
  }
  if (previous) y += previous.style.spaceAfter;
  return { height: y, marks };
}

// ---------------------------------------------------------------------------------------------
// Tables

interface LaidRow {
  height: number;
  marks: Mark[];
  header: boolean;
}

/** The rows of a table, each drawn with its top at 0 and its left at the table's left edge. */
function tableRows(
  table: Table,
  frameWidth: number,
  env: Env,
  maxImageHeight: number,
): { left: number; rows: LaidRow[] } {
  const widest = Math.max(
    1,
    ...table.rows.map((row) => row.cells.reduce((sum, cell) => sum + cell.span, 0)),
  );
  let columns = table.columns.length >= widest ? [...table.columns] : [];
  if (columns.length === 0 || columns.some((column) => column <= 0)) {
    columns = Array.from({ length: widest }, () => (frameWidth - table.indent) / widest);
  }
  const total = columns.reduce((sum, column) => sum + column, 0);
  const room = Math.max(36, frameWidth - Math.max(0, table.indent));
  if (total > room) columns = columns.map((column) => (column * room) / total);
  const tableWidth = columns.reduce((sum, column) => sum + column, 0);
  const left =
    table.align === "center"
      ? (frameWidth - tableWidth) / 2
      : table.align === "right"
        ? frameWidth - tableWidth
        : table.indent;
  const offsets = [0];
  for (const column of columns) offsets.push((offsets.at(-1) ?? 0) + column);

  // Each cell's box, and which grid column it starts at.
  const grid = table.rows.map((row) => {
    let column = 0;
    return row.cells.map((cell) => {
      const start = column;
      column += cell.span;
      const end = Math.min(columns.length, start + cell.span);
      const x = offsets[Math.min(start, columns.length)] ?? 0;
      const width = (offsets[end] ?? tableWidth) - x;
      const inner = Math.max(1, width - cell.margins.left - cell.margins.right);
      const box =
        cell.merge === "continue"
          ? { height: 0, marks: [] }
          : stackBlocks(cell.blocks, inner, env, maxImageHeight);
      return { cell, start, x, width, box };
    });
  });

  // How many rows each vertically merged cell spans.
  const spanOf = (rowIndex: number, start: number) => {
    let count = 1;
    for (let next = rowIndex + 1; next < grid.length; next++) {
      const below = grid[next]?.find((entry) => entry.start === start);
      if (below?.cell.merge !== "continue") break;
      count++;
    }
    return count;
  };

  const heights = grid.map((cells, rowIndex) => {
    const row = table.rows[rowIndex];
    let height = 0;
    for (const entry of cells) {
      if (entry.cell.merge === "continue") continue;
      if (entry.cell.merge === "restart" && spanOf(rowIndex, entry.start) > 1) continue;
      height = Math.max(
        height,
        entry.box.height + entry.cell.margins.top + entry.cell.margins.bottom,
      );
    }
    if (row?.height)
      height = row.height.exact ? row.height.value : Math.max(height, row.height.value);
    return Math.max(height, 1);
  });
  // A merged cell taller than its rows makes its last row taller.
  grid.forEach((cells, rowIndex) => {
    for (const entry of cells) {
      if (entry.cell.merge !== "restart") continue;
      const span = spanOf(rowIndex, entry.start);
      if (span <= 1) continue;
      const needed = entry.box.height + entry.cell.margins.top + entry.cell.margins.bottom;
      const have = heights.slice(rowIndex, rowIndex + span).reduce((sum, h) => sum + h, 0);
      const lastIndex = rowIndex + span - 1;
      if (needed > have) heights[lastIndex] = (heights[lastIndex] ?? 0) + needed - have;
    }
  });

  const rows: LaidRow[] = grid.map((cells, rowIndex) => {
    const height = heights[rowIndex] ?? 1;
    const marks: Mark[] = [];
    const lines: Mark[] = [];
    for (const entry of cells) {
      const { cell, x, width } = entry;
      if (cell.shading) marks.push({ kind: "rect", x, y: 0, width, height, color: cell.shading });
      if (cell.merge !== "continue") {
        const span = cell.merge === "restart" ? spanOf(rowIndex, entry.start) : 1;
        const area =
          span > 1
            ? heights.slice(rowIndex, rowIndex + span).reduce((sum, h) => sum + h, 0)
            : height;
        const free = area - entry.box.height - cell.margins.top - cell.margins.bottom;
        const dy =
          cell.margins.top +
          (cell.vAlign === "center" ? free / 2 : cell.vAlign === "bottom" ? free : 0);
        marks.push(
          ...translate(entry.box.marks, x + cell.margins.left, Math.max(cell.margins.top, dy)),
        );
      }
      const below = grid[rowIndex + 1]?.find((other) => other.start === entry.start);
      const continues = below?.cell.merge === "continue";
      lines.push(
        ...cellBorders(cell.borders, x, width, height, cell.merge === "continue", continues),
      );
    }
    return { height, marks: [...marks, ...lines], header: table.rows[rowIndex]?.header ?? false };
  });
  return { left, rows };
}

function cellBorders(
  borders: Edges<Cell["borders"]["top"]>,
  x: number,
  width: number,
  height: number,
  noTop: boolean,
  noBottom: boolean,
): Mark[] {
  const marks: Mark[] = [];
  const edge = (border: Cell["borders"]["top"], x1: number, y1: number, x2: number, y2: number) => {
    if (border)
      marks.push({ kind: "line", x1, y1, x2, y2, width: border.width, color: border.color });
  };
  if (!noTop) edge(borders.top, x, 0, x + width, 0);
  if (!noBottom) edge(borders.bottom, x, height, x + width, height);
  edge(borders.left, x, 0, x, height);
  edge(borders.right, x + width, 0, x + width, height);
  return marks;
}

// ---------------------------------------------------------------------------------------------
// Pages

interface PageRecord {
  page: LaidOutPage;
  section: Section;
  /** The page's place in its section, from 0. */
  inSection: number;
}

class Pager {
  readonly records: PageRecord[] = [];
  y = 0;
  /** True when the current page began because the one before was full. */
  natural = false;
  cut = false;
  private section: Section | null = null;
  private inSection = 0;

  constructor(private readonly maxPages: number) {}

  get top() {
    return this.section?.page.margins.top ?? 72;
  }
  get bottom() {
    return this.section ? this.section.page.height - this.section.page.margins.bottom : 720;
  }
  get left() {
    return this.section?.page.margins.left ?? 72;
  }
  get width() {
    const page = this.section?.page;
    return page ? Math.max(36, page.width - page.margins.left - page.margins.right) : 468;
  }
  get contentHeight() {
    return Math.max(36, this.bottom - this.top);
  }
  get empty() {
    return this.y <= this.top + 0.01;
  }
  get pageNumber() {
    return this.records.length;
  }
  get marks(): Mark[] {
    return this.records.at(-1)?.page.marks ?? [];
  }

  startSection(section: Section) {
    const same =
      section.continuous &&
      this.section !== null &&
      this.section.page.width === section.page.width &&
      this.section.page.height === section.page.height;
    this.section = section;
    this.inSection = 0;
    if (!same || this.records.length === 0) this.newPage(false);
  }

  newPage(natural: boolean) {
    if (!this.section) return;
    if (this.records.length >= this.maxPages) {
      this.cut = true;
      return;
    }
    const { width, height } = this.section.page;
    this.records.push({
      page: { width, height, marks: [] },
      section: this.section,
      inSection: this.inSection,
    });
    this.inSection++;
    this.y = this.top;
    this.natural = natural;
  }

  /** Makes room for `height`, starting a page if needed and the page has something on it. */
  room(height: number) {
    if (this.y + height > this.bottom + 0.01 && !this.empty) this.newPage(true);
  }
}

function placeParagraph(
  paragraph: Paragraph,
  previous: Paragraph | null,
  pager: Pager,
  env: Env,
  next: Block | null,
) {
  if (paragraph.style.pageBreakBefore && !pager.empty) pager.newPage(false);
  env.page = pager.pageNumber;
  let gap = gapBetween(previous, paragraph);
  if (pager.empty && pager.natural) gap = 0;
  const box = paragraphBox(paragraph, pager.width, env, pager.contentHeight);
  // Keep with next: the paragraph and the first line of the next one go to a new page together.
  if (paragraph.style.keepNext && next?.kind === "paragraph" && !pager.empty) {
    const following = breakLines(next, pager.width, env, pager.contentHeight)[0];
    const needed = gap + box.height + gapBetween(paragraph, next) + (following?.height ?? 0);
    if (pager.y + needed > pager.bottom && needed <= pager.contentHeight) {
      pager.newPage(true);
      gap = 0;
    }
  }
  pager.y += gap;
  let shadeTop = pager.y;
  let shadeHeight = 0;
  const flushShade = () => {
    const shade = shadingMark(paragraph, pager.width, pager.left, shadeTop, shadeHeight);
    if (shade && shadeHeight > 0) pager.marks.unshift(shade);
  };
  for (const line of box.lines) {
    if (pager.y + line.height > pager.bottom + 0.01 && !pager.empty) {
      flushShade();
      pager.newPage(true);
      if (pager.cut) return;
      shadeTop = pager.y;
      shadeHeight = 0;
    }
    if (pager.cut) return;
    pager.marks.push(...lineMarks(line, paragraph, pager.width, pager.left, pager.y));
    pager.y += line.height;
    shadeHeight += line.height;
    if (line.pageBreakAfter) {
      flushShade();
      pager.newPage(false);
      shadeTop = pager.y;
      shadeHeight = 0;
    }
  }
  flushShade();
}

function placeTable(table: Table, pager: Pager, env: Env) {
  env.page = pager.pageNumber;
  const laid = tableRows(table, pager.width, env, pager.contentHeight);
  const headers: LaidRow[] = [];
  for (const row of laid.rows) {
    if (row.header && headers.length === laid.rows.indexOf(row)) headers.push(row);
  }
  laid.rows.forEach((row, index) => {
    if (pager.cut) return;
    if (pager.y + row.height > pager.bottom + 0.01 && !pager.empty) {
      pager.newPage(true);
      if (pager.cut) return;
      // Header rows repeat at the top of each page the table continues on.
      if (index >= headers.length) {
        for (const header of headers) {
          pager.marks.push(...translate(header.marks, pager.left + laid.left, pager.y));
          pager.y += header.height;
        }
      }
    }
    pager.marks.push(...translate(row.marks, pager.left + laid.left, pager.y));
    pager.y += row.height;
  });
}

function layoutOnce(
  document: WordDocument,
  measure: Measurer,
  options: LayoutOptions,
  pages: number,
): { result: LayoutResult; usedTotal: boolean } {
  const env: Env = {
    measure,
    defaultTab: document.defaultTab,
    page: 1,
    pages,
    missing: {},
    usedTotal: { value: false },
  };
  const pager = new Pager(options.maxPages);
  for (const section of document.sections) {
    if (pager.cut) break;
    pager.startSection(section);
    let previous: Paragraph | null = null;
    section.blocks.forEach((block, index) => {
      if (pager.cut) return;
      if (block.kind === "table") {
        if (previous && !pager.empty) pager.y += previous.style.spaceAfter;
        placeTable(block, pager, env);
        previous = null;
      } else {
        placeParagraph(block, previous, pager, env, section.blocks[index + 1] ?? null);
        previous = block;
      }
    });
  }
  const total = pager.records.length;
  // Headers and footers, now that every page and the total are known.
  pager.records.forEach((record, index) => {
    const { section, page, inSection } = record;
    const first = inSection === 0;
    const header = first && section.firstHeader ? section.firstHeader : section.header;
    const footer = first && section.firstFooter ? section.firstFooter : section.footer;
    const margins = section.page.margins;
    const width = Math.max(36, section.page.width - margins.left - margins.right);
    env.page = index + 1;
    env.pages = total;
    const extra: Mark[] = [];
    if (header && header.length > 0) {
      const box = stackBlocks(header, width, env, section.page.height / 3);
      extra.push(...translate(box.marks, margins.left, margins.header));
    }
    if (footer && footer.length > 0) {
      const box = stackBlocks(footer, width, env, section.page.height / 3);
      extra.push(
        ...translate(box.marks, margins.left, section.page.height - margins.footer - box.height),
      );
    }
    page.marks.unshift(...extra);
  });
  return {
    result: {
      pages: pager.records.map((record) => record.page),
      missing: env.missing,
      cut: pager.cut,
    },
    usedTotal: env.usedTotal.value,
  };
}

/** Lays the whole document out on pages. */
export function layoutDocument(
  document: WordDocument,
  measure: Measurer,
  options: LayoutOptions,
): LayoutResult {
  const first = layoutOnce(document, measure, options, 1);
  if (!first.usedTotal) return first.result;
  // A "page N of M" in the body needs M: lay out again with the total the first pass found.
  return layoutOnce(document, measure, options, first.result.pages.length).result;
}
