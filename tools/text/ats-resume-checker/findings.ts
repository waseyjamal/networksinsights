// What a program may miss in a resume, as plain findings and never as a score: no two hiring systems
// read alike, so a number would be made up (ADR 0093). Pure.

import type { Reading } from "./reading";

export type Tone = "problem" | "check" | "good";

export interface Finding {
  id: string;
  tone: Tone;
  title: string;
  detail: string;
}

export interface Contact {
  email: string;
  phone: string;
}

const EMAIL = /[\p{L}\p{N}._%+-]+@[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)*\.\p{L}{2,}/u;
const YEAR = /^(?:19|20)\d\d$/;

/** The first phone number in a line, or "": dates and ranges of years are not one. */
export function phoneIn(line: string): string {
  for (const [match] of line.matchAll(/(?:\+\s?)?\(?\d[\d\s().\u2010-\u2013-]{6,}\d/g)) {
    const groups = match.match(/\d+/g) ?? [];
    const digits = groups.join("").length;
    if (digits < 8 || digits > 15) continue;
    if (
      groups.some((group) => YEAR.test(group)) &&
      groups.every((group) => YEAR.test(group) || group.length <= 2)
    )
      continue;
    return match.trim();
  }
  return "";
}

export function contactIn(lines: readonly string[]): Contact {
  let email = "";
  let phone = "";
  for (const line of lines) {
    email ||= EMAIL.exec(line)?.[0] ?? "";
    phone ||= phoneIn(line);
  }
  return { email, phone };
}

export type SectionName = "experience" | "education" | "skills";

const HEADINGS: Readonly<Record<SectionName, RegExp>> = {
  experience:
    /^(?:[\p{L}&]+ ){0,3}(?:experience|employment|internships?)(?: (?:history|summary|details|record))?$|^(?:work|career|job|professional) (?:history|background)$/u,
  education:
    /^(?:[\p{L}&]+ ){0,3}(?:education|qualifications?|academics)(?: (?:and|&) [\p{L} ]+| (?:background|details|history))?$|^(?:educational|academic) (?:background|details|history|record|profile)$/u,
  skills:
    /^(?:[\p{L}&]+ ){0,4}(?:skills|competenc(?:y|ies)|expertise|proficienc(?:y|ies))(?: (?:and|&) [\p{L} ]+| (?:summary|set))?$|^(?:tools|technologies)(?: (?:and|&) [\p{L} ]+)?$/u,
};

/** The section a line opens, when it is a short line of the usual words. */
export function sectionOf(line: string): SectionName | null {
  const text = line
    .toLowerCase()
    .replace(/^[^\p{L}]+|[^\p{L}]+$/gu, "")
    .replace(/\s+/g, " ");
  if (text === "" || text.split(" ").length > 6) return null;
  // "Skills: Python, SQL" opens the section on the same line as its first words.
  const head = /^[^:]{4,40}(?=:)/.exec(line)?.[0].toLowerCase().trim() ?? text;
  for (const name of ["experience", "education", "skills"] as const)
    if (HEADINGS[name].test(text) || HEADINGS[name].test(head)) return name;
  return null;
}

/** "E X P E R I E N C E": letters set apart with spaces are read as single letters. */
export const spacedOut = (line: string) => /(?:^|\s)(?:\p{L}\s){4,}\p{L}(?=\s|$)/u.test(line);

/** Characters with no meaning outside their font: icons, and letters a PDF gives no names for. */
const nameless = (text: string) => [...text].filter((char) => /[\ufffd\p{Co}]/u.test(char)).length;

const LATIN = /\p{Script=Latin}/gu;
const count = (text: string, pattern: RegExp) => text.match(pattern)?.length ?? 0;

const listed = (numbers: readonly number[]) => numbers.join(", ");
const quoted = (texts: readonly string[]) => {
  const text = texts.join(" / ");
  return `“${text.length > 120 ? `${text.slice(0, 117).trimEnd()}…` : text}”`;
};
const several = (amount: number, one: string, many = `${one}s`) =>
  `${amount} ${amount === 1 ? one : many}`;

export function findingsOf(reading: Reading): Finding[] {
  const { lines, empty, columns, tables, boxes, margins, pictures, pages } = reading;
  const found: Finding[] = [];
  const add = (tone: Tone, id: string, title: string, detail: string) =>
    found.push({ id, tone, title, detail });
  const text = lines.join("\n");
  if (text.trim() === "" && boxes.length + margins.length === 0) {
    add(
      "problem",
      "no-text",
      "There is no text to read",
      reading.file === "pdf"
        ? "The pages are pictures, as from a scanner or a design app that draws its letters. Export the resume again from the program it was written in, as a PDF with selectable text."
        : "This Word file holds no typed text.",
    );
    return found;
  }

  if (empty.length > 0)
    add(
      "problem",
      "empty-pages",
      `No text on ${empty.length === 1 ? "page" : "pages"} ${listed(empty)} of ${pages}`,
      "A blank page does no harm. If you see words there, they are a picture, and a program reads none of them.",
    );

  const letters = count(text, /\p{L}/gu);
  const lost = nameless(text);
  if (lost > 0.1 * (letters + lost))
    add(
      "problem",
      "unreadable",
      "Many letters have lost their meaning",
      "The PDF draws them but does not say which letters they are, so copied text is garbled too. Export it again with another font, or send a Word file.",
    );
  else if (lost > 0)
    add(
      "check",
      "icons",
      `${several(lost, "symbol")} with no meaning as text`,
      "Icons for a phone or an email come out as unknown characters. Write the word next to them, such as Phone.",
    );
  const spaced = lines.filter(spacedOut);
  if (spaced.length > 0)
    add(
      "problem",
      "spaced",
      "Words with spaces between their letters",
      `${quoted(spaced.slice(0, 3))} is read as single letters, not as a word. Remove the spaces, and use letter spacing in the font settings if you like the look.`,
    );

  if (columns.length > 0)
    add(
      "check",
      "columns",
      reading.file === "pdf"
        ? `Columns on ${columns.length === 1 ? "page" : "pages"} ${listed(columns)}`
        : "Part of the document is set in columns",
      reading.file === "pdf"
        ? "Some programs read straight across the page and mix the two sides line by line. Below you can see the text both ways. One column is the safe choice."
        : "The text is stored in the right order here, but the columns can mix when the file is turned into a PDF. One column is the safe choice.",
    );
  if (tables > 0)
    add(
      "check",
      "tables",
      `${several(tables, "table")} in the document`,
      "Cells are read one after the other, so a date can end up far from its job. Read the text below and see whether it still makes sense.",
    );
  if (boxes.length > 0)
    add(
      "problem",
      "boxes",
      `Text in ${several(boxes.length, "text box", "text boxes")}`,
      `Many programs skip text boxes: ${quoted(boxes)}. Move this text into the page itself. It is not in the text below.`,
    );

  const body = contactIn(lines);
  const outside = contactIn([...margins, ...boxes]);
  const missing = (["email", "phone"] as const).filter((key) => !body[key]);
  const names = { email: "email address", phone: "phone number" } as const;
  if (margins.length > 0)
    add(
      "check",
      "margins",
      "Text in the header or footer",
      `Some programs skip it: ${quoted(margins)}. It is not in the text below.`,
    );
  for (const key of missing)
    add(
      "problem",
      key,
      outside[key] ? `The ${names[key]} is outside the page's own text` : `No ${names[key]} found`,
      outside[key]
        ? `“${outside[key]}” stands in a header, a footer or a text box. Put it in the first lines of the page.`
        : `Write it as plain text near your name, not as an icon, a picture or a link behind a word.`,
    );
  if (missing.length < 2)
    add(
      "good",
      "contact",
      "Contact details that can be read",
      [body.email, body.phone].filter(Boolean).join(", "),
    );

  const latin = count(text, LATIN);
  if (latin < 0.5 * letters)
    add(
      "check",
      "language",
      "Headings were not checked",
      "Section headings are recognised in English only, and most of this resume is in another script.",
    );
  else {
    const seen = new Set(lines.map(sectionOf));
    const absent = (["experience", "education", "skills"] as const).filter(
      (name) => !seen.has(name),
    );
    const present = lines
      .filter((line) => sectionOf(line) !== null)
      .map((line) => line.split(":")[0] ?? "");
    if (absent.length > 0)
      add(
        "check",
        "headings",
        `No usual heading for ${absent.join(", ")}`,
        "Programs sort a resume by its headings. Put each on a line of its own, in common words such as Work Experience, Education and Skills.",
      );
    if (present.length > 0)
      add("good", "sections", "Headings that can be recognised", [...new Set(present)].join(", "));
  }
  if (pictures > 0)
    add(
      "check",
      "pictures",
      several(pictures, "picture"),
      "Nothing inside a picture is read. That is fine for a photo or a logo, but not for skill bars, charts or certificates.",
    );
  const order: readonly Tone[] = ["problem", "check", "good"];
  return found.sort((a, b) => order.indexOf(a.tone) - order.indexOf(b.tone));
}

/** The text as the page shows it: an unknown character as a box, so it can be seen. */
export const shownText = (lines: readonly string[]) =>
  lines.join("\n").replace(/[\ufffd\p{Co}]/gu, "□");
