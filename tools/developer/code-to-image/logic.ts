// Pure logic of "Code to Image Converter" (ADR 0099): the languages, the settings, the coloured pieces
// of each line and how large the picture gets, with no DOM, no network and no top-level statements
// (docs/tool-contract.md). worker.ts runs highlight.js and draws; the library never comes in here.

import type { BackdropChoice } from "@networksinsights/tool-sdk/backdrop";
import { type Ink, inkOf, type ThemeId } from "./themes";

/** The languages of highlight.js that are loaded, by its own names. */
export const LANGUAGES = {
  bash: "Bash and shell",
  c: "C",
  cpp: "C++",
  csharp: "C#",
  css: "CSS",
  dart: "Dart",
  diff: "Diff",
  dockerfile: "Dockerfile",
  go: "Go",
  graphql: "GraphQL",
  xml: "HTML and XML",
  ini: "INI and TOML",
  java: "Java",
  javascript: "JavaScript",
  json: "JSON",
  kotlin: "Kotlin",
  lua: "Lua",
  makefile: "Makefile",
  markdown: "Markdown",
  objectivec: "Objective-C",
  perl: "Perl",
  php: "PHP",
  plaintext: "Plain text",
  powershell: "PowerShell",
  python: "Python",
  r: "R",
  ruby: "Ruby",
  rust: "Rust",
  scala: "Scala",
  sql: "SQL",
  swift: "Swift",
  typescript: "TypeScript",
  vbnet: "Visual Basic .NET",
  yaml: "YAML",
} as const;
export type LanguageId = keyof typeof LANGUAGES;
export const LANGUAGE_IDS = Object.keys(LANGUAGES) as [LanguageId, ...LanguageId[]];

export const LIMITS = { maxCharacters: 20_000, maxLines: 400, minWrap: 20, maxWrap: 200 } as const;

export const SIZES = { small: "Small letters", normal: "Normal letters", large: "Large letters" };
export type SizeId = keyof typeof SIZES;
/** Pixels of one letter's height at a scale of 1. */
const LETTERS: Readonly<Record<SizeId, number>> = { small: 14, normal: 18, large: 24 };
/** Every picture is drawn at twice its size, so it stays sharp on a phone. */
export const SHARPNESS = 2;

export interface Settings {
  code: string;
  language: LanguageId | "auto";
  theme: ThemeId;
  size: SizeId;
  numbers: boolean;
  /** Lines to mark, such as "2, 4-6". */
  marked: string;
  /** Letters in a line before it is broken; null leaves lines as they are. */
  wrap: number | null;
  tab: number;
  backdrop: BackdropChoice;
}

export type Job = Settings;
export interface JobResult {
  picture: Blob;
  width: number;
  height: number;
  language: LanguageId;
  /** True when a very large picture was drawn smaller than twice its size. */
  reduced: boolean;
}

export const MESSAGES = {
  empty: "Paste some code first.",
  long: (count: number) =>
    `This is ${count.toLocaleString("en")} characters; the most is ${LIMITS.maxCharacters.toLocaleString("en")}.`,
  tall: (count: number) =>
    `This is ${count.toLocaleString("en")} lines; the most is ${LIMITS.maxLines}. A picture of more could not be read.`,
  marked: "Write line numbers with commas, such as 2, 4-6.",
  noLine: (line: number, count: number) =>
    `There is no line ${line}: the code has ${count} ${count === 1 ? "line" : "lines"}.`,
  wrap: `Break lines after ${LIMITS.minWrap} to ${LIMITS.maxWrap} letters.`,
  noPicture: "This browser cannot draw the picture. Try a newer version of it.",
  failed: "The picture could not be made. Try again.",
} as const;

/** The code as it is drawn: one kind of line end, no empty lines around it, tabs as spaces. */
export function cleanCode(code: string, tab: number): string {
  const lines = code
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => {
      let out = "";
      for (const letter of line)
        out += letter === "\t" ? " ".repeat(tab - ([...out].length % tab)) : letter;
      return out.trimEnd();
    });
  while (lines.length > 0 && lines[0] === "") lines.shift();
  while (lines.length > 0 && lines.at(-1) === "") lines.pop();
  return lines.join("\n");
}

/** The numbers in "2, 4-6", or what is wrong with them. */
export function markedLines(
  text: string,
  count: number,
): { ok: true; lines: Set<number> } | { ok: false; error: string } {
  const lines = new Set<number>();
  for (const part of text
    .replace(/\s*[-–]\s*/g, "-")
    .split(/[,;\s]+/)
    .filter((one) => one !== "")) {
    const match = /^(\d{1,5})(?:-(\d{1,5}))?$/.exec(part);
    if (!match) return { ok: false, error: MESSAGES.marked };
    const from = Number(match[1]);
    const to = Number(match[2] ?? match[1]);
    if (from < 1 || to < from) return { ok: false, error: MESSAGES.marked };
    if (to > count) return { ok: false, error: MESSAGES.noLine(to, count) };
    for (let line = from; line <= to; line++) lines.add(line);
  }
  return { ok: true, lines };
}

export function checkSettings(
  settings: Settings,
): Partial<Record<"code" | "marked" | "wrap", string>> {
  const code = cleanCode(settings.code, settings.tab);
  if (code === "") return { code: MESSAGES.empty };
  if (code.length > LIMITS.maxCharacters) return { code: MESSAGES.long(code.length) };
  const count = code.split("\n").length;
  if (count > LIMITS.maxLines) return { code: MESSAGES.tall(count) };
  const problems: ReturnType<typeof checkSettings> = {};
  const marked = markedLines(settings.marked, count);
  if (!marked.ok) problems.marked = marked.error;
  const { wrap } = settings;
  if (wrap !== null && (!Number.isInteger(wrap) || wrap < LIMITS.minWrap || wrap > LIMITS.maxWrap))
    problems.wrap = MESSAGES.wrap;
  return problems;
}

/** Letters of one colour next to one another. */
export interface Piece {
  text: string;
  ink: Ink;
}

const ENTITIES: Readonly<Record<string, string>> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  "#x27": "'",
  "#39": "'",
};

/**
 * What highlight.js wrote, as lines of coloured pieces. It writes nothing but text with five escaped
 * characters, `<span class="…">` and `</span>`: anything else is taken as text, never as markup.
 */
export function readPieces(marked: string): Piece[][] {
  const lines: Piece[][] = [[]];
  const inks: Ink[] = ["text"];
  const put = (text: string) => {
    const ink = inks.at(-1) ?? "text";
    text.split("\n").forEach((part, index) => {
      if (index > 0) lines.push([]);
      if (part === "") return;
      const line = lines.at(-1);
      const last = line?.at(-1);
      if (last?.ink === ink) last.text += part;
      else line?.push({ text: part, ink });
    });
  };
  for (const [token] of marked.matchAll(
    /<span class="[^"<>]*">|<\/span>|&[#a-z0-9]{2,5};|[^<&]+|[<&]/g,
  )) {
    if (token === "</span>") {
      if (inks.length > 1) inks.pop();
    } else if (token.startsWith("<span")) {
      const kind = /"(?:[^"]*\s)?hljs-([\w-]+)/.exec(token)?.[1] ?? "";
      inks.push(inkOf(kind) ?? inks.at(-1) ?? "text");
    } else if (token.startsWith("&") && token.length > 1)
      put(ENTITIES[token.slice(1, -1)] ?? token);
    else put(token);
  }
  return lines;
}

/** One row of the picture: a line of the code, or the rest of one that was broken. */
export interface Row {
  /** The number of the line; null on the rest of a broken one. */
  number: number | null;
  marked: boolean;
  pieces: Piece[];
}

export function rowsOf(
  lines: readonly (readonly Piece[])[],
  marked: ReadonlySet<number>,
  wrap: number | null,
): Row[] {
  return lines.flatMap((pieces, index) => {
    const mark = marked.has(index + 1);
    const parts: Piece[][] = [[]];
    let used = 0;
    for (const { text, ink } of pieces) {
      let rest = [...text];
      while (wrap !== null && used + rest.length > wrap) {
        const cut = wrap - used;
        if (cut > 0) parts.at(-1)?.push({ text: rest.slice(0, cut).join(""), ink });
        rest = rest.slice(cut);
        parts.push([]);
        used = 0;
      }
      if (rest.length > 0) parts.at(-1)?.push({ text: rest.join(""), ink });
      used += rest.length;
    }
    if (parts.length > 1 && parts.at(-1)?.length === 0) parts.pop();
    return parts.map((part, at) => ({
      number: at === 0 ? index + 1 : null,
      marked: mark,
      pieces: part,
    }));
  });
}

/** The measures of the code inside its window, in pixels at a scale of 1. */
export function codeBox(
  rows: readonly Row[],
  widest: number,
  settings: Pick<Settings, "size" | "numbers">,
) {
  const letter = LETTERS[settings.size];
  const line = Math.round(letter * 1.55);
  const edge = Math.round(letter * 1.3);
  const digits = String(rows.filter(({ number }) => number !== null).length).length;
  // A letter of Noto Sans Mono is 0.6 of its size wide.
  const gutter = settings.numbers ? Math.ceil(digits * letter * 0.6 + letter * 1.2) : 0;
  return {
    letter,
    line,
    edge,
    gutter,
    width: Math.max(letter * 16, Math.ceil(widest) + gutter + 2 * edge),
    height: rows.length * line + 2 * edge,
  };
}

/** Edges and bars follow the letters here, not the size of the picture. */
export const unitFor = (size: SizeId) => LETTERS[size] * 0.62;
