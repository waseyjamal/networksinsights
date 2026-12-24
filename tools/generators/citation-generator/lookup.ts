// Filling a source in from a DOI or an ISBN (ADR 0093). This file only writes the address to ask and
// reads the answer (by hand: Zod would more than double the page's JavaScript); ui.tsx asks, through the one fetch of @ui. A DOI goes to Crossref and an ISBN to
// Open Library: nothing else the visitor types is ever part of an address. Pure.

import { cleanDoi, EMPTY_SOURCE, type Source, type SourceType } from "./source";

export type Query = { kind: "doi"; value: string } | { kind: "isbn"; value: string };

/** An ISBN with its hyphens and spaces gone, or "" when its check digit is wrong. */
export function cleanIsbn(text: string): string {
  const bare = text
    .replace(/^\s*isbn(?:-1[03])?:?/i, "")
    .replace(/[\s‐‑–-]/g, "")
    .toUpperCase();
  if (/^\d{9}[\dX]$/.test(bare)) {
    const sum = [...bare].reduce(
      (total, char, at) => total + (char === "X" ? 10 : Number(char)) * (10 - at),
      0,
    );
    return sum % 11 === 0 ? bare : "";
  }
  if (/^97[89]\d{10}$/.test(bare)) {
    const sum = [...bare].reduce((total, char, at) => total + Number(char) * (at % 2 ? 3 : 1), 0);
    return sum % 10 === 0 ? bare : "";
  }
  return "";
}

/** What was typed in the look-up box, or null when it is neither. */
export function readQuery(text: string): Query | null {
  const doi = cleanDoi(text);
  if (doi) return { kind: "doi", value: doi };
  const isbn = cleanIsbn(text);
  return isbn ? { kind: "isbn", value: isbn } : null;
}

/** The address to ask, with the number and nothing else in it. */
export function queryUrl({ kind, value }: Query): string {
  return kind === "doi"
    ? `https://api.crossref.org/works/${encodeURIComponent(value)}`
    : `https://openlibrary.org/api/books?bibkeys=ISBN:${value}&format=json&jscmd=data`;
}

// An answer comes from another server, so nothing in it is trusted to be there or to be text.

/** The fields asked for of an object, each unknown, or null for anything else. */
const fieldsOf = <Field extends string>(
  value: unknown,
): Readonly<Partial<Record<Field, unknown>>> | null =>
  typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Partial<Record<Field, unknown>>)
    : null;
const listIn = (value: unknown): readonly unknown[] => (Array.isArray(value) ? value : []);
const textIn = (value: unknown): string => (typeof value === "string" ? plain(value) : "");
/** The `name` of each object in a list. */
const namesIn = (value: unknown): string[] =>
  listIn(value)
    .map((item) => textIn(fieldsOf<"name">(item)?.name))
    .filter(Boolean);
/** A whole number above 0 as text, or "". */
const numberIn = (value: unknown): string =>
  typeof value === "number" && Number.isInteger(value) && value > 0 ? String(value) : "";

const ENTITIES: Readonly<Record<string, string>> = {
  "&amp;": "&",
  "&lt;": "<",
  "&gt;": ">",
  "&quot;": '"',
  "&apos;": "'",
  "&nbsp;": " ",
};

/** Crossref's titles may hold tags such as <i> and entities; the form shows plain text. */
export function plain(text: string): string {
  return text
    .replace(/<[^>]*>/g, "")
    .replace(/&(?:amp|lt|gt|quot|apos|nbsp);/g, (entity) => ENTITIES[entity] ?? entity)
    .replace(/\s+/g, " ")
    .trim();
}

/** "Smith, John" for a person, the name as it is for an organisation. */
function nameLines(people: unknown): string {
  return listIn(people)
    .map((item) => {
      const person = fieldsOf<"family" | "given" | "name">(item) ?? {};
      const [family, given] = [textIn(person.family), textIn(person.given)];
      if (family) return given ? `${family}, ${given}` : family;
      const whole = textIn(person.name);
      return whole.includes(",") ? `"${whole}"` : whole;
    })
    .filter(Boolean)
    .join("\n");
}

const TYPES: Readonly<Record<string, SourceType>> = {
  "journal-article": "article",
  "book-chapter": "chapter",
  "book-section": "chapter",
  "book-part": "chapter",
  "reference-entry": "chapter",
  "proceedings-article": "chapter",
  book: "book",
  monograph: "book",
  "edited-book": "book",
  "reference-book": "book",
  proceedings: "book",
  report: "report",
  "report-component": "report",
  dissertation: "thesis",
  "posted-content": "website",
};

/** The fields of a Crossref record that a citation needs. */
type WorkField =
  | "type"
  | "title"
  | "subtitle"
  | "container-title"
  | "publisher"
  | "institution"
  | "page"
  | "article-number"
  | "volume"
  | "issue"
  | "edition-number"
  | "issued"
  | "author"
  | "editor";

/** Crossref's answer as a source, or null when it is not in the form expected. */
export function fromCrossref(answer: unknown, doi: string): Source | null {
  const work = fieldsOf<WorkField>(fieldsOf<"message">(answer)?.message);
  if (!work) return null;
  const first = (field: WorkField) => textIn(listIn(work[field])[0]);
  const type = TYPES[textIn(work.type)] ?? "article";
  const date = listIn(listIn(fieldsOf<"date-parts">(work.issued)?.["date-parts"])[0]);
  const [title, subtitle] = [first("title"), first("subtitle")];
  const published = type === "book" || type === "chapter" || type === "report" || type === "thesis";
  return {
    ...EMPTY_SOURCE,
    type,
    authors: nameLines(work.author),
    editors: nameLines(work.editor),
    title: subtitle && !title.includes(subtitle) ? `${title}: ${subtitle}` : title,
    container: first("container-title"),
    publisher: published ? (namesIn(work.institution)[0] ?? textIn(work.publisher)) : "",
    year: numberIn(date[0]),
    month: numberIn(date[1]),
    day: numberIn(date[2]),
    edition: textIn(work["edition-number"]),
    volume: textIn(work.volume),
    issue: textIn(work.issue),
    pages: textIn(work.page) || textIn(work["article-number"]),
    doi,
  };
}

/** Open Library gives "Roald Dahl": the last word is taken as the family name. */
function turned(name: string): string {
  const words = plain(name).split(" ");
  if (words.length < 2 || name.includes(",")) return plain(name);
  let from = words.length - 1;
  while (
    from > 1 &&
    /^(?:de|da|del|della|der|den|di|du|la|le|van|von|bin|ibn|al)$/i.test(words[from - 1] ?? "")
  )
    from--;
  return `${words.slice(from).join(" ")}, ${words.slice(0, from).join(" ")}`;
}

/** Open Library's answer as a book, or null when it knows no book of that number. */
export function fromOpenLibrary(answer: unknown, isbn: string): Source | null {
  const book = fieldsOf<"title" | "subtitle" | "authors" | "publishers" | "publish_date">(
    fieldsOf<string>(answer)?.[`ISBN:${isbn}`],
  );
  const title = textIn(book?.title);
  if (!book || !title) return null;
  const subtitle = textIn(book.subtitle);
  return {
    ...EMPTY_SOURCE,
    type: "book",
    authors: namesIn(book.authors).map(turned).join("\n"),
    title: subtitle ? `${title}: ${subtitle}` : title,
    publisher: namesIn(book.publishers)[0] ?? "",
    year: /\b(1[4-9]\d\d|20\d\d)\b/.exec(textIn(book.publish_date))?.[1] ?? "",
  };
}

export const readAnswer = (query: Query, answer: unknown): Source | null =>
  query.kind === "doi" ? fromCrossref(answer, query.value) : fromOpenLibrary(answer, query.value);
