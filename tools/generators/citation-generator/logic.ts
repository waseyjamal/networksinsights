// Pure logic of "Citation Generator": the list of sources, sorted and lettered as its style wants, and
// the list as text, as HTML for the clipboard and as a file for Word (ADR 0093). A source is
// source.ts, the styles are styles.ts, and filling one in from a DOI or ISBN is lookup.ts.

import {
  hasEditors,
  plainText,
  readNames,
  type Source,
  type SourceType,
  type Span,
  sortTitle,
} from "./source";
import { type Citation, cite, citedAs, LIST_NAMES, type Style } from "./styles";

export {
  cleanIsbn,
  fromCrossref,
  fromOpenLibrary,
  queryUrl,
  readAnswer,
  readQuery,
} from "./lookup";
export {
  EMPTY_SOURCE,
  FIELDS,
  hasDay,
  hasEditors,
  hasMonth,
  hasPlace,
  MONTHS,
  plainText,
  readNames,
  SOURCE_TYPES,
  type Source,
  type SourceType,
  type Span,
  sentenceCase,
  type TextField,
} from "./source";
export { type Citation, cite, LIST_NAMES, STYLE_NAMES, STYLES, type Style } from "./styles";

export const LIMITS = {
  /** Sources in one list. */
  maxSources: 300,
  maxField: 2000,
} as const;

export const TYPE_NAMES: Readonly<Record<SourceType, string>> = {
  book: "Book",
  chapter: "Chapter in an edited book",
  article: "Journal article",
  website: "Web page",
  news: "Newspaper or magazine article",
  report: "Report",
  thesis: "Thesis or dissertation",
  video: "Online video",
};

export interface Entry {
  id: number;
  source: Source;
}

export interface Listed extends Entry {
  citation: Citation;
}

/** Names first, then year, then title; a source with no author goes by its title. */
function sortKey(source: Source): string[] {
  const names = readNames(source.authors || (hasEditors(source.type) ? source.editors : ""));
  const title = sortTitle(source.title);
  if (names.length === 0) return [title, source.year, ""];
  return [names.map(({ family, given }) => `${family} ${given}`).join(" "), source.year, title];
}

function compare(a: Source, b: Source): number {
  const [left, right] = [sortKey(a), sortKey(b)];
  for (let at = 0; at < left.length; at++) {
    const order = (left[at] ?? "").localeCompare(right[at] ?? "", "en", { sensitivity: "base" });
    if (order !== 0) return order;
  }
  return 0;
}

/**
 * The list in order, each entry in its style. Works that would be cited alike get "a", "b" after the
 * year where the style cites by year; in MLA a repeated author becomes three hyphens.
 */
export function makeList(entries: readonly Entry[], style: Style): Listed[] {
  const sorted = [...entries].sort((a, b) => compare(a.source, b.source));
  const byYear = style === "apa" || style === "harvard" || style === "chicagoDate";
  const alike = new Map<string, number>();
  if (byYear)
    for (const { source } of sorted) {
      const key = citedAs(source, style);
      alike.set(key, (alike.get(key) ?? 0) + 1);
    }
  const used = new Map<string, number>();
  let before = "";
  return sorted.map(({ id, source }) => {
    let suffix = "";
    if (byYear) {
      const key = citedAs(source, style);
      if ((alike.get(key) ?? 0) > 1) {
        const index = used.get(key) ?? 0;
        used.set(key, index + 1);
        // After "z" comes "aa"; no list reaches it, but nothing breaks if one does.
        suffix =
          (index >= 26 ? String.fromCharCode(96 + Math.floor(index / 26)) : "") +
          String.fromCharCode(97 + (index % 26));
      }
    }
    const citation = cite(source, style, suffix);
    if (style === "mla") {
      const names =
        source.type === "video"
          ? ""
          : readNames(source.authors)
              .map((n) => `${n.family}|${n.given}`)
              .join("\n");
      if (names !== "" && names === before) citation.reference = hyphened(citation.reference);
      before = names;
    }
    return { id, source, citation };
  });
}

/** "Smith, John. Title" as "---. Title". */
function hyphened(spans: readonly Span[]): Span[] {
  const [first, ...rest] = spans;
  if (!first || first.italic) return [...spans];
  // The names end at the first stop before a title: an italic one, or one in quotes.
  const quote = first.text.indexOf("“");
  const tail = quote === -1 ? "" : first.text.slice(quote);
  return [{ text: `---. ${tail}`, italic: false }, ...rest];
}

// ---------------------------------------------------------------------------------------------
// The list, ready to leave the page

export const listText = (list: readonly Listed[]) =>
  list.map(({ citation }) => plainText(citation.reference)).join("\n");

const escapeHtml = (text: string) =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** One reference as HTML, for the clipboard only: Word and Google Docs keep its italics. */
export const spansHtml = (spans: readonly Span[]) =>
  spans
    .map(({ text, italic }) => (italic ? `<i>${escapeHtml(text)}</i>` : escapeHtml(text)))
    .join("");

export const listHtml = (list: readonly Listed[]) =>
  list
    .map(
      ({ citation }) =>
        `<p style="margin-left:0.5in;text-indent:-0.5in">${spansHtml(citation.reference)}</p>`,
    )
    .join("");

/** Text inside an RTF file: its three special characters escaped, others as their numbers. */
export function rtfText(text: string): string {
  let out = "";
  for (let at = 0; at < text.length; at++) {
    const code = text.charCodeAt(at);
    const char = text[at] ?? "";
    if (char === "\\" || char === "{" || char === "}") out += `\\${char}`;
    else if (code < 128) out += char;
    // RTF numbers UTF-16 units from -32768 to 32767; "?" is for readers that know none.
    else out += `\\u${code > 32767 ? code - 65536 : code}?`;
  }
  return out;
}

/** The list as an RTF file, which Word, Pages and Google Docs open: a title, then hanging indents. */
export function listRtf(list: readonly Listed[], style: Style): string {
  const paragraphs = list.map(
    ({ citation }) =>
      `\\pard\\li720\\fi-720\\sl480\\slmult1 ${citation.reference
        .map(({ text, italic }) => (italic ? `{\\i ${rtfText(text)}}` : rtfText(text)))
        .join("")}\\par`,
  );
  const bold = style === "apa" ? (text: string) => `{\\b ${text}}` : (text: string) => text;
  return [
    "{\\rtf1\\ansi\\ansicpg1252\\deff0{\\fonttbl{\\f0\\froman Times New Roman;}}\\f0\\fs24",
    `\\pard\\qc\\sl480\\slmult1 ${bold(LIST_NAMES[style])}\\par`,
    ...paragraphs,
    "}",
  ].join("\n");
}

/** Names read as organisations though they look like people, so the page can ask about the comma. */
export function withoutComma(authors: string): string[] {
  return readNames(authors)
    .filter(
      ({ family, given }) =>
        given === "" &&
        /^\p{Lu}\p{Ll}+(?:\s\p{Lu}\.?)*\s\p{Lu}[\p{Ll}’'-]+$/u.test(family) &&
        !/\b(?:University|Institute|Press|Bank|Group|Society|Council|Agency|Google|Nations|Office|Department|Ministry|Foundation|Association|Library|Museum|Company|Trust|Union|India|Kingdom|States|College|School|Health|News|Times|Fund)\b/.test(
          family,
        ),
    )
    .map(({ family }) => family);
}
