// What the visitor says about a source, and the small pieces every citation style is built from:
// names, titles, dates and page ranges (ADR 0093). The styles themselves are styles.ts. Pure.

export const SOURCE_TYPES = [
  "book",
  "chapter",
  "article",
  "website",
  "news",
  "report",
  "thesis",
  "video",
] as const;
export type SourceType = (typeof SOURCE_TYPES)[number];

/** One source, as typed. Every field is text; an empty one is left out of the reference. */
export interface Source {
  type: SourceType;
  /** One name per line: "Smith, John", or an organisation as it is. */
  authors: string;
  /** One name per line, for a chapter's book. */
  editors: string;
  title: string;
  /** The journal, the book of a chapter, the website, the newspaper or the video site. */
  container: string;
  /** For a thesis, the university. */
  publisher: string;
  /** Only Harvard's 12th edition prints it. */
  place: string;
  year: string;
  /** "1" to "12". */
  month: string;
  day: string;
  edition: string;
  volume: string;
  issue: string;
  pages: string;
  /** A report's number. */
  number: string;
  thesis: "doctoral" | "masters";
  doi: string;
  url: string;
  /** "2026-12-24": the day the page was read. */
  accessed: string;
  /** The page or pages quoted, for the citation in the text. */
  cited: string;
}

export const EMPTY_SOURCE: Source = {
  type: "book",
  authors: "",
  editors: "",
  title: "",
  container: "",
  publisher: "",
  place: "",
  year: "",
  month: "",
  day: "",
  edition: "",
  volume: "",
  issue: "",
  pages: "",
  number: "",
  thesis: "doctoral",
  doi: "",
  url: "",
  accessed: "",
  cited: "",
};

export type TextField = Exclude<keyof Source, "type" | "month" | "thesis" | "accessed">;

/** The fields each kind of source has, in the order of the form, with their names. */
export const FIELDS: Readonly<Record<SourceType, ReadonlyArray<readonly [TextField, string]>>> = {
  book: [
    ["edition", "Edition"],
    ["publisher", "Publisher"],
  ],
  chapter: [
    ["container", "Title of the book"],
    ["edition", "Edition"],
    ["pages", "Pages of the chapter"],
    ["publisher", "Publisher"],
  ],
  article: [
    ["container", "Journal"],
    ["volume", "Volume"],
    ["issue", "Issue"],
    ["pages", "Pages or article number"],
  ],
  website: [["container", "Name of the website"]],
  news: [
    ["container", "Newspaper or magazine"],
    ["pages", "Pages"],
  ],
  report: [
    ["number", "Report number"],
    ["publisher", "Publisher"],
  ],
  thesis: [
    ["publisher", "University"],
    ["container", "Database or archive"],
  ],
  video: [["container", "Video site, such as YouTube"]],
};

/** Kinds that may have editors, and kinds whose exact day matters. */
export const hasEditors = (type: SourceType) => type === "book" || type === "chapter";
export const hasDay = (type: SourceType) =>
  type === "website" || type === "news" || type === "video";
export const hasMonth = (type: SourceType) => hasDay(type) || type === "article";
/** Only a book's or report's publisher ever had a place. */
export const hasPlace = (type: SourceType) =>
  type === "book" || type === "chapter" || type === "report";

/** A source with only what its kind has, so a value left over from another kind never shows. */
export function ownFields(source: Source): Source {
  const { type } = source;
  const own = new Set<keyof Source>(FIELDS[type].map(([field]) => field));
  for (const field of [
    "type",
    "authors",
    "title",
    "year",
    "thesis",
    "doi",
    "url",
    "accessed",
    "cited",
  ] as const)
    own.add(field);
  if (hasEditors(type)) own.add("editors");
  if (hasPlace(type)) own.add("place");
  if (hasMonth(type)) own.add("month");
  if (hasDay(type)) own.add("day");
  const out: Source = { ...source };
  for (const key of Object.keys(source) as Array<keyof Source>)
    if (key !== "type" && key !== "thesis" && !own.has(key)) out[key] = "";
  return out;
}

// ---------------------------------------------------------------------------------------------
// Text with italics

export interface Span {
  text: string;
  italic: boolean;
}

export const plainText = (spans: readonly Span[]) => spans.map((span) => span.text).join("");

/** Text put together piece by piece, with no mark written twice. */
export interface Line {
  add(text: string): Line;
  italic(text: string): Line;
  /** Adds a mark, unless the text already ends in one that takes its place. */
  mark(mark: "." | ","): Line;
  spans(): Span[];
}

export function line(): Line {
  const out: Span[] = [];
  const push = (text: string, italic: boolean) => {
    if (text === "") return;
    const last = out.at(-1);
    if (last && last.italic === italic) last.text += text;
    else out.push({ text, italic });
  };
  const made: Line = {
    add(text) {
      push(text, false);
      return made;
    },
    italic(text) {
      push(text, true);
      return made;
    },
    mark(mark) {
      const text = plainText(out);
      const ended = mark === "." ? /[.?!…][”’]?$/ : /[,?!…][”’]?$/;
      if (text !== "" && !ended.test(text)) push(mark, false);
      return made;
    },
    spans: () => out,
  };
  return made;
}

// ---------------------------------------------------------------------------------------------
// Names

export interface Name {
  family: string;
  /** Empty for an organisation. */
  given: string;
}

/** The names in a box, one per line. A name in quotes, or with no comma, is kept whole. */
export function readNames(text: string): Name[] {
  const names: Name[] = [];
  for (const raw of text.split("\n")) {
    const row = raw.replace(/\s+/g, " ").trim();
    if (row === "") continue;
    const whole = /^["“](.+)["”]$/.exec(row)?.[1];
    const comma = row.indexOf(",");
    if (whole || comma <= 0) names.push({ family: whole ?? row.replace(/^,\s*/, ""), given: "" });
    else names.push({ family: row.slice(0, comma).trim(), given: row.slice(comma + 1).trim() });
  }
  return names;
}

/** "John Ronald" with a space between initials is "J. R.", without one "J.R."; "Jean-Paul" is "J.-P.". */
export function initials(given: string, space: boolean): string {
  const parts = given.replace(/\./g, ". ").split(/\s+/).filter(Boolean);
  return parts
    .map((part) =>
      part
        .split(/[-‐‑]/)
        .filter(Boolean)
        .map((piece) => `${[...piece][0]?.toUpperCase() ?? ""}.`)
        .join("-"),
    )
    .join(space ? " " : "");
}

/** "Smith, John". */
export const lastFirst = ({ family, given }: Name) => (given ? `${family}, ${given}` : family);
/** "John Smith". */
export const firstLast = ({ family, given }: Name) => (given ? `${given} ${family}` : family);

/** "A", "A and B", "A, B and C" or, with `serial`, "A, B, and C". */
export function listOf(items: readonly string[], and: string, serial: boolean): string {
  if (items.length < 2) return items[0] ?? "";
  const last = items.at(-1) ?? "";
  const comma = serial && items.length > 2 ? "," : "";
  return `${items.slice(0, -1).join(", ")}${comma} ${and} ${last}`;
}

// ---------------------------------------------------------------------------------------------
// Titles

/** Straight quotes as the curly ones printed text has. */
export function curl(text: string): string {
  return text
    .replace(/\s+/g, " ")
    .trim()
    .replace(/(^|[\s([{—–-])"/g, "$1“")
    .replace(/"/g, "”")
    .replace(/(^|[\s([{—–“-])'(?=\S)/g, "$1‘")
    .replace(/'/g, "’");
}

/** A title inside double quotes: quotes in it become single ones. The mark goes inside. */
export function doubleQuoted(title: string, mark: "" | "." | ","): string {
  const inner = title.replace(/“([^”]*)”/g, "‘$1’");
  return `“${inner}${mark !== "" && /[.?!…]’?$/.test(inner) ? "" : mark}”`;
}

export const singleQuoted = (title: string) => `‘${title}’`;

const ARTICLES = "a an the and but or nor for as at by in of on to up via vs per off";
const SHORT_PREPOSITIONS = "from into like near over with onto upon than";
const LONG_PREPOSITIONS =
  "about above across after against along among around before behind below beneath beside between beyond during except inside outside since through throughout toward towards under until within without";

const wordSet = (...lists: string[]) => new Set(lists.join(" ").split(" "));

export type TitleCase = "mla" | "chicago";

/**
 * A title with its main words capitalised. MLA leaves every preposition small, Chicago only those of
 * up to four letters. A word with a capital in it already (iPhone, DNA) is left alone.
 */
export function titleCase(title: string, style: TitleCase): string {
  const small =
    style === "mla"
      ? wordSet(ARTICLES, "so yet", SHORT_PREPOSITIONS, LONG_PREPOSITIONS)
      : wordSet(ARTICLES, SHORT_PREPOSITIONS);
  const words = title.split(" ");
  const raise = (word: string) =>
    word.replace(
      /^([^\p{L}\p{N}]*)(\p{Ll})/u,
      (_, before: string, letter: string) => before + letter.toUpperCase(),
    );
  return words
    .map((word, index) => {
      if (/\p{Lu}/u.test(word.slice(1)) && !/-/.test(word)) return word;
      const first = index === 0 || /[:?!.—–]["”’)]*$/.test(words[index - 1] ?? "");
      const edge = first || index === words.length - 1;
      return word
        .split("-")
        .map((part, at) => {
          const bare = part.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
          return (edge && at === 0) || !small.has(bare) ? raise(part) : part;
        })
        .join("-");
    })
    .join(" ");
}

/**
 * A title in small letters, with a capital for its first word and the first after a colon. A word with
 * a capital inside, such as DNA or iPhone, is kept. It cannot know a name, so "India" becomes "india":
 * the page asks the visitor to put such capitals back.
 */
export function sentenceCase(title: string): string {
  const words = title.trim().split(/\s+/);
  const shouting = !/\p{Ll}/u.test(title);
  return words
    .map((word, index) => {
      const first = index === 0 || /[:?!]["”’)]*$/.test(words[index - 1] ?? "");
      const letters = word.replace(/[^\p{L}]/gu, "");
      // DNA, iPhone and McDonald keep their capitals; "I" does too.
      if (!shouting && (/\p{Lu}/u.test(letters.slice(1)) || letters === "I")) return word;
      const lower = word.toLowerCase();
      return first ? lower.replace(/\p{Ll}/u, (letter) => letter.toUpperCase()) : lower;
    })
    .join(" ");
}

/** The first words of a title, for a citation of a source with no author. */
export function shortTitle(title: string): string {
  const main = title.split(/[:?!.—–](?:\s|$)/)[0]?.trim() || title;
  const words = main.split(" ");
  if (words.length <= 5) return main;
  const kept = words.slice(0, 4);
  const small = wordSet(ARTICLES, SHORT_PREPOSITIONS, LONG_PREPOSITIONS);
  while (kept.length > 1 && small.has((kept.at(-1) ?? "").toLowerCase())) kept.pop();
  return kept.join(" ").replace(/[,;]$/, "");
}

/** The word a source with no author is sorted by: "The" and "A" do not count. */
export const sortTitle = (title: string) => title.replace(/^(?:the|an?)\s+/i, "");

// ---------------------------------------------------------------------------------------------
// Dates, editions and pages

export const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
] as const;
const MLA_MONTHS = "Jan. Feb. Mar. Apr. May June July Aug. Sept. Oct. Nov. Dec.".split(" ");

export interface DateParts {
  year: string;
  /** 1 to 12, or 0. */
  month: number;
  /** 1 to 31, or 0. */
  day: number;
}

export function dateOf({ year, month, day }: Pick<Source, "year" | "month" | "day">): DateParts {
  const number = (text: string, most: number) => {
    const value = Number(text);
    return Number.isInteger(value) && value >= 1 && value <= most ? value : 0;
  };
  const months = number(month, 12);
  return { year: year.trim(), month: months, day: months ? number(day, 31) : 0 };
}

/** "2026-12-24" as parts, or null. */
export function isoDate(text: string): DateParts | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (!match) return null;
  return dateOf({ year: match[1] ?? "", month: match[2] ?? "", day: match[3] ?? "" });
}

/** "May 24", "May" or "". */
export const monthDay = ({ month, day }: DateParts) =>
  month ? `${MONTHS[month - 1]}${day ? ` ${day}` : ""}` : "";
/** "24 May", "May" or "". */
export const dayMonth = ({ month, day }: DateParts) =>
  month ? `${day ? `${day} ` : ""}${MONTHS[month - 1]}` : "";
/** "May 24, 2018", "May 2018" or "2018". */
export function american(date: DateParts): string {
  const start = monthDay(date);
  return start ? `${start}${date.day ? "," : ""} ${date.year}`.trim() : date.year;
}
/** "24 May 2018". */
export const british = (date: DateParts) => `${dayMonth(date)} ${date.year}`.trim();
/** "24 Sept. 2018", as MLA shortens months. */
export const mlaDate = ({ year, month, day }: DateParts) =>
  [month && day ? String(day) : "", month ? (MLA_MONTHS[month - 1] ?? "") : "", year]
    .filter(Boolean)
    .join(" ");

export function ordinal(value: number): string {
  const tens = value % 100;
  if (tens >= 11 && tens <= 13) return `${value}th`;
  return `${value}${["th", "st", "nd", "rd"][value % 10] ?? "th"}`;
}

/** "2", "2nd" and "2nd edition" as "2nd"; "Revised" as "Rev."; the first edition as nothing. */
export function editionOf(text: string): string {
  const bare = text.trim().replace(/\s*\b(?:edition|edn|ed)\b\.?$/i, "");
  const number = /^(\d+)(?:st|nd|rd|th)?$/i.exec(bare)?.[1];
  if (number) return Number(number) > 1 ? ordinal(Number(number)) : "";
  if (/^first$/i.test(bare)) return "";
  return /^rev(?:ised)?\.?$/i.test(bare) ? "Rev." : bare;
}

export type RangeStyle = "full" | "mla" | "chicago";

/** A page range with an en dash; MLA and Chicago shorten the second number ("444–46"). */
export function pageRange(text: string, style: RangeStyle): string {
  return text
    .trim()
    .replace(/^pp?\.\s*/i, "")
    .replace(/(\d+)\s*[-‐‑–—]+\s*(\d+)/g, (_, from: string, to: string) => {
      const start = Number(from);
      if (style === "full" || from.length !== to.length || start < 100 || Number(to) <= start)
        return `${from}–${to}`;
      // The digits that change, at least two of them.
      let same = 0;
      while (from[same] === to[same]) same++;
      let keep = Math.min(same, to.length - 2);
      if (style === "chicago") {
        if (start % 100 === 0) keep = 0;
        else if (start % 100 < 10 && same === to.length - 1) keep = same;
      }
      return `${from}–${to.slice(keep)}`;
    });
}

export const isRange = (pages: string) => /[-–,]/.test(pages);

/** "10.1038/nature12373" out of anything a DOI is written as, or "". */
export function cleanDoi(text: string): string {
  const found = /\b10\.\d{4,9}\/\S+/.exec(text.trim())?.[0] ?? "";
  let doi = found.replace(/[.,;:'"”’\]}>]+$/, "");
  // A DOI may have brackets of its own; only one that was never opened is not part of it.
  while (doi.endsWith(")") && doi.split(")").length > doi.split("(").length)
    doi = doi.slice(0, -1).replace(/[.,;:]+$/, "");
  return doi;
}

/** Where the source is found online: its DOI before any other address. */
export function linkOf({ doi, url }: Pick<Source, "doi" | "url">): string {
  const clean = cleanDoi(doi);
  return clean ? `https://doi.org/${clean}` : url.trim();
}
