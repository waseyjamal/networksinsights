import {
  type GlyphCommand,
  pathData,
  type ShapingFont,
} from "@networksinsights/tool-sdk/glyph-outlines";
import { isDevanagari, joins, scriptName } from "@networksinsights/tool-sdk/pdf-fonts";
import {
  cutPieces,
  drawPieces,
  lookOf,
  type Mark,
  type PdfPage,
  type TextEnv,
  widthOf,
} from "@networksinsights/tool-sdk/pdf-marks";
import { type GlyphStrokes, glyphStrokes, type Round } from "./strokes";

// The rules of "Handwriting Worksheet Maker" (ADR 0092): rows of ruled lines with words to trace on
// them, and empty rows to write on. strokes.ts finds the lines a pen follows; this file lays them out
// as dots, grey lines or outlines. Pure: no DOM, no network, no top-level statements.

export const LIMITS = {
  maxPages: 20,
  /** Characters of the words, and of the heading. */
  maxText: 5000,
  maxTitle: 100,
} as const;

export const MESSAGES = {
  failed: "The worksheet could not be made. Try again, or use fewer words.",
  nothing: "None of these words can be put on a worksheet.",
} as const;

export const HANDS = { print: "Print letters", joined: "Joined letters" } as const;
export type HandId = keyof typeof HANDS;
export const TRACES = { dots: "Dots", grey: "Grey lines", outline: "Outlines" } as const;
export type Trace = keyof typeof TRACES;
export const RULINGS = { four: "Four lines", three: "Three lines", none: "No lines" } as const;
export type Ruling = keyof typeof RULINGS;
export const HEIGHTS = [8, 10, 12, 15, 20, 25] as const;
export const PAPERS = {
  a4: { label: "A4", width: 210, height: 297 },
  letter: { label: "US Letter", width: 215.9, height: 279.4 },
} as const;
export type PaperId = keyof typeof PAPERS;

/** Words to start from. */
export const PRESETS = {
  pairs: {
    label: "A a to Z z",
    text: () => alphabet((upper, lower) => `${upper} ${lower}`),
  },
  upper: { label: "Capital letters", text: () => alphabet((upper) => upper) },
  lower: { label: "Small letters", text: () => alphabet((_, lower) => lower) },
  numbers: { label: "Numbers 0 to 9", text: () => [..."0123456789"].join("\n") },
  vowels: { label: "Hindi vowels (अ आ इ)", text: () => "अ आ इ\nई उ ऊ\nऋ ए ऐ\nओ औ\nअं अः" },
  consonants: {
    label: "Hindi consonants (क to ज्ञ)",
    text: () =>
      "क ख ग\nघ ङ\nच छ ज\nझ ञ\nट ठ ड\nढ ण\nत थ द\nध न\nप फ ब\nभ म\nय र ल व\nश ष स ह\nक्ष त्र ज्ञ",
  },
  signs: {
    label: "Hindi vowel signs with क",
    text: () => "क का कि\nकी कु कू\nकृ के कै\nको कौ\nकं कः",
  },
} as const;
export type PresetId = keyof typeof PRESETS;

function alphabet(line: (upper: string, lower: string) => string): string {
  return Array.from({ length: 26 }, (_, index) =>
    line(String.fromCharCode(65 + index), String.fromCharCode(97 + index)),
  ).join("\n");
}

export interface Settings {
  text: string;
  hand: HandId;
  trace: Trace;
  ruling: Ruling;
  /** From the base line to the top line, or to the head line of Hindi, in millimetres. */
  height: number;
  /** The first of the words in full, to look at. */
  model: boolean;
  /** The words as often as they fit across the row. */
  repeat: boolean;
  /** Rows to trace, and empty rows after them, for each line of words. */
  traces: number;
  blanks: number;
  paper: PaperId;
  landscape: boolean;
  title: string;
  /** A line for the name and the date at the top of each page. */
  nameLine: boolean;
}

// ---- Letters ------------------------------------------------------------------------------------

/** A font to write with, and the pen lines found in it so far. */
export interface Hand {
  font: ShapingFont;
  /** Devanagari, whose letters end in small knobs. */
  hindi: boolean;
  found: Map<number, GlyphStrokes>;
}

export interface Hands {
  latin: Hand | null;
  hindi: Hand | null;
}

/** Which of the two a text needs. */
export function handsFor(text: string): { latin: boolean; hindi: boolean } {
  const codes = [...text].map((char) => char.codePointAt(0) ?? 0).filter((code) => code > 32);
  return {
    hindi: codes.some(isDevanagari),
    latin: codes.some((code) => !isDevanagari(code) && !joins(code)),
  };
}

const strokesOf = (
  hand: Hand,
  glyph: { id: number; path: { commands: readonly GlyphCommand[] } },
) => {
  let found = hand.found.get(glyph.id);
  if (!found) {
    found = glyphStrokes(glyph.path.commands, hand.font.unitsPerEm, hand.hindi);
    hand.found.set(glyph.id, found);
  }
  return found;
};

/** How far the ink of a text goes down and up from its base line, in ems. */
function reachOf(font: ShapingFont, text: string): { low: number; high: number } {
  const { glyphs, positions } = font.layout(text);
  let [low, high] = [0, 0];
  glyphs.forEach((glyph, index) => {
    const lift = positions[index]?.yOffset ?? 0;
    for (const { args } of glyph.path.commands)
      for (let i = 1; i < args.length; i += 2) {
        low = Math.min(low, (args[i] ?? 0) + lift);
        high = Math.max(high, (args[i] ?? 0) + lift);
      }
  });
  return { low: low / font.unitsPerEm, high: high / font.unitsPerEm };
}

/** Where the lines of a row lie, in ems of its font: up from the base line, and down. */
export interface Lines {
  /** The height the visitor chose: the tall letters, or the head line of Hindi. */
  top: number;
  /** The small letters; the head line again in Hindi. */
  middle: number;
  /** The lowest and the highest that letters go. */
  low: number;
  high: number;
}

export function linesOf({ font, hindi }: Hand): Lines {
  if (hindi) {
    const head = reachOf(font, "क").high;
    return { top: head, middle: head, low: reachOf(font, "कू").low, high: reachOf(font, "की").high };
  }
  const top = reachOf(font, "l").high;
  return { top, middle: reachOf(font, "x").high, low: reachOf(font, "p").low, high: top };
}

interface Run {
  hand: Hand;
  text: string;
}

/** A text cut into Hindi and the rest; spaces and joined marks go with what is before them. */
function runsOf(text: string, hands: Hands): Run[] {
  const runs: Run[] = [];
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0;
    const last = runs.at(-1);
    const hand = isDevanagari(code) ? hands.hindi : hands.latin;
    if (last && (char === " " || joins(code) || last.hand === hand)) last.text += char;
    else if (hand) runs.push({ hand, text: char });
  }
  return runs;
}

/** The characters of a text that its font has no letter for. */
function missingIn(text: string, hands: Hands): string[] {
  return [...new Set(text)].filter((char) => {
    const code = char.codePointAt(0) ?? 0;
    if (code <= 32 || joins(code)) return false;
    const hand = isDevanagari(code) ? hands.hindi : hands.latin;
    return !hand?.font.hasGlyphForCodePoint(code);
  });
}

/** One em of a font on the page, in points, when its top line is `height` points up. */
const emOf = (hand: Hand, height: number) => height / linesOf(hand).top;

const widthOfText = (text: string, hands: Hands, height: number) =>
  runsOf(text, hands).reduce(
    (sum, run) =>
      sum +
      (run.hand.font.layout(run.text).advanceWidth / run.hand.font.unitsPerEm) *
        emOf(run.hand, height),
    0,
  );

// ---- Drawing ------------------------------------------------------------------------------------

const POINTS_PER_MM = 72 / 25.4;
const n = (value: number) => String(Math.round(value * 100) / 100);
const DARK = "1A1A1A";
const DOT = "707070";
const GREY = "C4C4C4";

const circle = ({ x, y, r }: Round) =>
  `M${n(x - r)} ${n(y)}a${n(r)} ${n(r)} 0 1 0 ${n(2 * r)} 0a${n(r)} ${n(r)} 0 1 0 ${n(-2 * r)} 0Z`;

/** Points along a line, `gap` apart as nearly as its ends allow. */
export function dotsAlong(line: readonly number[], gap: number): [number, number][] {
  const at = [0];
  for (let i = 2; i < line.length; i += 2)
    at.push(
      (at.at(-1) ?? 0) +
        Math.hypot((line[i] ?? 0) - (line[i - 2] ?? 0), (line[i + 1] ?? 0) - (line[i - 1] ?? 0)),
    );
  const length = at.at(-1) ?? 0;
  const count = Math.max(1, Math.round(length / gap));
  const out: [number, number][] = [];
  let part = 0;
  for (let k = 0; k <= count; k++) {
    const want = (length * k) / count;
    while (part < at.length - 2 && (at[part + 1] ?? 0) < want) part++;
    const [from = 0, to = 0] = [at[part], at[part + 1]];
    const share = to > from ? (want - from) / (to - from) : 0;
    const [x0 = 0, y0 = 0, x1 = 0, y1 = 0] = line.slice(2 * part, 2 * part + 4);
    out.push([x0 + (x1 - x0) * share, y0 + (y1 - y0) * share]);
  }
  return out;
}

/** The outlines of a word, in points from the start of its base line with y going down. */
interface Drawn {
  width: number;
  /** Pen lines as SVG path data, and as dots. */
  lines: string;
  dots: string;
  /** The knobs of Hindi letters, which are in `lines` and `dots` too. */
  rings: string;
  /** Round dots, filled. */
  rounds: string;
  /** Letters whose pen lines were not all found, as filled outlines. */
  solid: string;
}

/** The size of what is drawn, in points, for letters `height` points high. */
function pens(height: number) {
  const mm = POINTS_PER_MM;
  const pen = Math.min(1.3 * mm, Math.max(0.45 * mm, height * 0.055));
  const dot = Math.min(0.95 * mm, Math.max(0.5 * mm, height * 0.042));
  return { pen, dot, gap: dot * 2.3 };
}

function drawWord(text: string, hands: Hands, height: number): Drawn {
  const { gap } = pens(height);
  const drawn: Drawn = { width: 0, lines: "", dots: "", rings: "", rounds: "", solid: "" };
  for (const { hand, text: part } of runsOf(text, hands)) {
    const em = emOf(hand, height);
    const { unitsPerEm } = hand.font;
    const { glyphs, positions, advanceWidth } = hand.font.layout(part);
    let pen = 0;
    glyphs.forEach((glyph, index) => {
      const place = positions[index];
      const x0 = drawn.width + ((pen + (place?.xOffset ?? 0)) / unitsPerEm) * em;
      const y0 = -((place?.yOffset ?? 0) / unitsPerEm) * em;
      pen += place?.xAdvance ?? 0;
      const found = strokesOf(hand, glyph);
      if (!found.whole) {
        const scale = em / unitsPerEm;
        drawn.solid += pathData(
          glyph.path.commands.map(({ command, args }) => ({
            command,
            args: args.map((value, at) => (at % 2 === 0 ? x0 + value * scale : y0 - value * scale)),
          })),
          2,
        );
        return;
      }
      const onPage = (round: Round): Round => ({
        x: x0 + round.x * em,
        y: y0 - round.y * em,
        r: round.r * em,
      });
      const spot = ([x, y]: [number, number]) => `M${n(x)} ${n(y)}h.01`;
      for (const line of found.lines) {
        const points = line.map((value, at) => (at % 2 === 0 ? x0 + value * em : y0 - value * em));
        for (let i = 0; i < points.length; i += 2)
          drawn.lines += `${i === 0 ? "M" : "L"}${n(points[i] ?? 0)} ${n(points[i + 1] ?? 0)}`;
        const along = dotsAlong(points, gap);
        // A tip shorter than half a gap adds nothing but a blot.
        const [first, last] = [along[0], along.at(-1)];
        const tiny =
          first &&
          last &&
          along.length === 2 &&
          Math.hypot(first[0] - last[0], first[1] - last[1]) < gap / 2;
        if (!tiny || found.lines.length === 1) drawn.dots += along.map(spot).join("");
      }
      for (const ring of found.rings.map(onPage)) {
        drawn.lines += circle(ring);
        drawn.rings += circle(ring);
        const count = Math.max(5, Math.round((2 * Math.PI * ring.r) / gap));
        drawn.dots += Array.from({ length: count }, (_, k): [number, number] => {
          const turn = (2 * Math.PI * k) / count;
          return [ring.x + ring.r * Math.cos(turn), ring.y + ring.r * Math.sin(turn)];
        })
          .map(spot)
          .join("");
      }
      for (const round of found.dots.map(onPage)) drawn.rounds += circle(round);
    });
    drawn.width += (advanceWidth / unitsPerEm) * em;
  }
  return drawn;
}

/** The marks of one word at a place: written in full, or to trace. */
function wordMarks(word: Drawn, x: number, y: number, how: Trace | "full", height: number): Mark[] {
  const { pen, dot } = pens(height);
  const marks: Mark[] = [];
  const path = (d: string, style: Pick<Extract<Mark, { kind: "path" }>, "fill" | "stroke">) => {
    if (d !== "") marks.push({ kind: "path", d, x, y, scale: 1, ...style });
  };
  const stroke = (color: string, width: number) => ({ stroke: { color, width, round: true } });
  if (how === "full") {
    path(word.lines, stroke(DARK, pen));
    path(word.rounds + word.solid, { fill: DARK });
    return marks;
  }
  path(word.solid, { fill: GREY });
  if (how === "grey") {
    path(word.lines, stroke(GREY, pen * 1.25));
    path(word.rounds, { fill: GREY });
  } else if (how === "dots") {
    path(word.dots, stroke(DOT, dot));
    path(word.rounds, { fill: DOT });
  } else {
    // A wide dark line with a narrower white one on it leaves its two edges.
    path(word.lines, stroke(DOT, pen * 2.2));
    path(word.lines, stroke("FFFFFF", pen * 2.2 - 1.3));
    path(word.rings, { fill: "FFFFFF" });
    path(word.rounds, { stroke: { color: DOT, width: 0.65 } });
  }
  return marks;
}

const BLUE = "8FB0DC";
const RED = "E3A3A3";

/** The ruled lines of one row, its base line at `base`. */
function ruleMarks(
  lines: Lines,
  ruling: Ruling,
  hindi: boolean,
  em: number,
  box: { left: number; right: number; base: number },
): Mark[] {
  if (ruling === "none") return [];
  const line = (up: number, color: string, dash: "solid" | "dashed" = "solid"): Mark => {
    const y = box.base - up * em;
    return { kind: "line", x1: box.left, y1: y, x2: box.right, y2: y, width: 0.6, color, dash };
  };
  const inner = [line(lines.middle, BLUE), line(0, BLUE)];
  if (hindi)
    return ruling === "four" ? [line(lines.high, RED), ...inner, line(lines.low, RED)] : inner;
  return ruling === "four"
    ? [line(lines.top, RED), ...inner, line(lines.low, RED)]
    : [line(lines.top, BLUE), line(lines.middle, BLUE, "dashed"), line(0, BLUE)];
}

// ---- Pages --------------------------------------------------------------------------------------

export interface Problem {
  text: string;
  error: string;
}

export interface Sheet {
  pages: PdfPage[];
  /** All pages these words need, which may be more than are made. */
  needed: number;
  problems: Problem[];
}

/** Words as lines that fit across a page: broken at spaces, never inside a word. */
function wrap(line: string, width: (text: string) => number, room: number) {
  const out: string[] = [];
  const tooWide: string[] = [];
  let now = "";
  for (const word of line.split(" ")) {
    const next = now === "" ? word : `${now} ${word}`;
    if (width(next) <= room) {
      now = next;
      continue;
    }
    if (now !== "") out.push(now);
    now = "";
    if (width(word) <= room) now = word;
    else tooWide.push(word);
  }
  if (now !== "") out.push(now);
  return { lines: out, tooWide };
}

/** The heading and the lines for the name and the date; gives where the rows may begin. */
function header(
  settings: Settings,
  page: { width: number; margin: number; top: number },
  measurer: TextEnv["measurer"],
): { marks: Mark[]; below: number; missing: string[] } {
  const missing: Record<string, number> = {};
  const env: TextEnv = { measurer, tally: { missing } };
  const marks: Mark[] = [];
  const room = page.width - 2 * page.margin;
  let y = page.top;
  const title = settings.title.trim().slice(0, LIMITS.maxTitle);
  if (title !== "") {
    const cut = (size: number) => cutPieces(title, lookOf("sans-bold", size, DARK, true), env);
    const wide = widthOf(cut(16));
    const pieces = cut(Math.max(6, Math.min(16, (16 * room) / wide)));
    if (Object.keys(missing).length === 0) {
      drawPieces(pieces, page.margin + (room - widthOf(pieces)) / 2, y + 14, 1, 0, marks);
      y += 28;
    }
  }
  if (settings.nameLine) {
    const label = (text: string, x: number, until: number) => {
      const pieces = cutPieces(text, lookOf("sans", 11, DARK), env);
      drawPieces(pieces, x, y + 11, 1, 0, marks);
      const from = x + widthOf(pieces) + 5;
      marks.push({
        kind: "line",
        x1: from,
        y1: y + 13,
        x2: until,
        y2: y + 13,
        width: 0.7,
        color: DOT,
        dash: "solid",
      });
    };
    const right = page.width - page.margin;
    label("Name", page.margin, right - 0.36 * room);
    label("Date", right - 0.32 * room, right);
    y += 30;
  }
  return { marks, below: y, missing: Object.keys(missing) };
}

/** The pages of a worksheet. */
export function layOutSheet(
  settings: Settings,
  hands: Hands,
  measurer: TextEnv["measurer"],
): Sheet {
  const mm = POINTS_PER_MM;
  const paper = PAPERS[settings.paper];
  const [wide, high] = settings.landscape
    ? [paper.height, paper.width]
    : [paper.width, paper.height];
  const page = { width: wide * mm, height: high * mm, margin: 14 * mm, top: 12 * mm };
  const room = page.width - 2 * page.margin;
  const height = settings.height * mm;
  const width = (text: string) => widthOfText(text, hands, height);
  const top = header(settings, page, measurer);
  const problems: Problem[] = top.missing.map((script) => ({
    text: settings.title.trim(),
    error: `This heading is left out: the tool has no font for its ${script} letters.`,
  }));
  const pages: PdfPage[] = [];
  let needed = 0;
  let y = Number.POSITIVE_INFINITY;

  /** Makes room for a row and gives its base line, or null on a page that is not made. */
  const nextRow = (up: number, down: number): { base: number; marks: Mark[] | null } => {
    if (y + up + down > page.height - 10 * mm) {
      needed++;
      if (pages.length < LIMITS.maxPages)
        pages.push({ width: page.width, height: page.height, marks: [...top.marks] });
      y = top.below;
    }
    const base = y + up;
    y = base + down + Math.max(2 * mm, height * 0.16);
    return { base, marks: needed <= LIMITS.maxPages ? (pages.at(-1)?.marks ?? null) : null };
  };

  for (const typed of settings.text.slice(0, LIMITS.maxText).split("\n")) {
    const text = typed.replace(/\s+/g, " ").trim();
    if (text === "") continue;
    const missing = missingIn(text, hands);
    if (missing.length > 0) {
      const scripts = [...new Set(missing.map((char) => scriptName(char.codePointAt(0) ?? 0)))];
      problems.push({
        text,
        error: `There are no letters to trace for ${missing.slice(0, 5).join(" ")} (${scripts.join(", ")}).`,
      });
      continue;
    }
    const { lines, tooWide } = wrap(text, width, room);
    for (const word of tooWide)
      problems.push({
        text: word,
        error: "It is wider than the page. Choose lower letters or turn the page sideways.",
      });
    for (const line of lines) {
      const hindi = handsFor(line).hindi;
      const hand = hindi ? hands.hindi : hands.latin;
      if (!hand) continue;
      const ruled = linesOf(hand);
      const em = emOf(hand, height);
      const word = drawWord(line, hands, height);
      const apart = Math.max(5 * mm, height * 0.45);
      const fits = settings.repeat
        ? Math.max(1, Math.floor((room + apart) / (word.width + apart)))
        : 1;
      // With one to a row, the one to look at gets a row of its own.
      const alone = settings.model && fits === 1;
      const rows = settings.traces + (alone ? 1 : 0) + settings.blanks;
      for (let row = 0; row < rows; row++) {
        const { base, marks } = nextRow(ruled.high * em, -ruled.low * em);
        if (!marks) continue;
        const box = { left: page.margin, right: page.width - page.margin, base };
        marks.push(...ruleMarks(ruled, settings.ruling, hindi, em, box));
        if (row >= rows - settings.blanks) continue;
        for (let copy = 0; copy < fits; copy++)
          marks.push(
            ...wordMarks(
              word,
              page.margin + copy * (word.width + apart),
              base,
              settings.model && row === 0 && copy === 0 ? "full" : settings.trace,
              height,
            ),
          );
      }
    }
  }
  return { pages, needed, problems };
}

// ---- Jobs ---------------------------------------------------------------------------------------

export type Job =
  | { kind: "preview"; settings: Settings; page: number }
  | { kind: "make"; settings: Settings };

export type JobResult =
  | { kind: "preview"; picture: Blob | null; pages: number; needed: number; problems: Problem[] }
  | { kind: "make"; bytes: Uint8Array<ArrayBuffer>; pages: number };
