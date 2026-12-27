import { decodeText } from "@networksinsights/tool-sdk/csv";
import {
  ancestors,
  blankPerson,
  type Family,
  fullName,
  LIMITS,
  lookup,
  type Person,
  type Tie,
  type Union,
} from "./family";

// GEDCOM, the file family tree programs exchange (ADR 0096): the 5.5.1 and 7.0 standards of
// FamilySearch. Reading takes names, sex, births, deaths, notes, couples and children, and counts the
// rest; writing makes a 5.5.1 file in UTF-8, which programs old and new read. A file is hostile input:
// it is only text here, its size and depth are limited, and people in a circle are untied. Pure.

export const GEDCOM_LIMITS = { bytes: 20 * 1024 * 1024, lines: 1_000_000, depth: 99 } as const;

export const GEDCOM_MESSAGES = {
  tooBig: "This file is larger than 20 MB. Export a smaller part of the tree.",
  notGedcom: "This is not a GEDCOM file. It should begin with a line that says 0 HEAD.",
  ansel:
    "This file uses the old ANSEL letters, and its accented letters would come out wrong. Export it again from your program as UTF-8.",
  empty: "There are no people in this file.",
} as const;

interface Node {
  tag: string;
  id: string;
  value: string;
  children: Node[];
}

const LINE = /^\s*(\d{1,2})\s+(?:@([^@]+)@\s+)?([A-Za-z0-9_]+)(?: (.*))?$/;

/** The records of a GEDCOM text, with the lines that go on (CONT, CONC) joined. */
function parse(text: string): Node[] {
  const top: Node[] = [];
  const open: Node[] = [];
  for (const line of text.split(/\r\n|\r|\n/)) {
    const found = LINE.exec(line);
    if (!found) {
      // A broken line belongs to the text before it, as some programs write it.
      const last = open.at(-1);
      if (last && line.trim() !== "") last.value += `\n${line.trim()}`;
      continue;
    }
    const level = Number(found[1]);
    const tag = (found[3] ?? "").toUpperCase();
    const value = (found[4] ?? "").replace(/@@/g, "@");
    const parent = level === 0 ? null : open[Math.min(level, open.length) - 1];
    if (parent && (tag === "CONT" || tag === "CONC")) {
      parent.value += (tag === "CONT" ? "\n" : "") + value;
      continue;
    }
    const node: Node = { tag, id: found[2]?.trim() ?? "", value, children: [] };
    if (parent) parent.children.push(node);
    else top.push(node);
    open.length = Math.min(level, open.length);
    open.push(node);
  }
  return top;
}

const child = (node: Node | null | undefined, tag: string) =>
  node?.children.find((one) => one.tag === tag) ?? null;
const all = (node: Node, tag: string) => node.children.filter((one) => one.tag === tag);
const pointer = (value: string) => value.replace(/^@|@$/g, "").trim();
const clean = (text: string, most: number) =>
  text.replace(/\s+/g, " ").trim().slice(0, most).trim();

// ---- Dates --------------------------------------------------------------------------------------

const MONTHS = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
const MONTH_NAMES = MONTHS.map((month) => month.charAt(0) + month.slice(1).toLowerCase());
const BEFORE: readonly (readonly [string, string])[] = [
  ["ABT", "about"],
  ["CAL", "about"],
  ["EST", "about"],
  ["BEF", "before"],
  ["AFT", "after"],
];

/** A GEDCOM date as people write it: "ABT 12 JAN 1950" is "about 12 Jan 1950". */
export function dateFromGedcom(value: string): string {
  let text = value.trim().replace(/^@#D(?:GREGORIAN)?@\s*/i, "");
  // Words in brackets are a date nobody could put in numbers.
  const phrase = /^(?:INT .*)?\((.*)\)$/i.exec(text);
  if (phrase) return clean(phrase[1] ?? "", LIMITS.date);
  text = text.replace(/\b[A-Z]{3}\b/gi, (word) => {
    const month = MONTHS.indexOf(word.toUpperCase());
    return month < 0 ? word : (MONTH_NAMES[month] ?? word);
  });
  for (const [tag, word] of BEFORE)
    if (text.toUpperCase().startsWith(`${tag} `)) return clean(word + text.slice(3), LIMITS.date);
  return clean(
    text
      .replace(/^BET /i, "between ")
      .replace(/ AND /i, " and ")
      .replace(/^FROM /i, "from ")
      .replace(/ TO /i, " to ")
      .replace(/^TO /i, "until "),
    LIMITS.date,
  );
}

/** One day, month or year as GEDCOM writes it, or null when it is not certain what is meant. */
function plainDate(text: string): string | null {
  const iso = /^(\d{4})-(\d{1,2})(?:-(\d{1,2}))?$/.exec(text);
  const words = /^(?:(\d{1,2})(?:st|nd|rd|th)?\s+)?([a-z]{3,9})\.?,?\s+(\d{3,4})$/i.exec(text);
  const american = /^([a-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{3,4})$/i.exec(text);
  let day = "";
  let month = -1;
  let year = "";
  if (/^\d{3,4}$/.test(text)) return text;
  if (iso) {
    [year, month, day] = [iso[1] ?? "", Number(iso[2]) - 1, iso[3] ?? ""];
  } else {
    const [name, date, last] = american
      ? [american[1], american[2], american[3]]
      : words
        ? [words[2], words[1], words[3]]
        : ["", "", ""];
    const full = [
      "january",
      "february",
      "march",
      "april",
      "may",
      "june",
      "july",
      "august",
      "september",
      "october",
      "november",
      "december",
    ];
    const lower = (name ?? "").toLowerCase();
    month =
      lower.length < 3
        ? -1
        : full.findIndex(
            (one) => one.startsWith(lower) || (lower === "sept" && one === "september"),
          );
    [day, year] = [date ?? "", last ?? ""];
  }
  const tag = MONTHS[month];
  if (!tag || (day !== "" && (Number(day) < 1 || Number(day) > 31))) return null;
  return `${day === "" ? "" : `${Number(day)} `}${tag} ${year}`;
}

/** A date as typed in GEDCOM's words; what cannot be, such as 3/4/1950, stays as a phrase. */
export function dateToGedcom(typed: string): string {
  const text = typed.replace(/[()\s]+/g, " ").trim();
  if (text === "") return "";
  const between = /^between (.+) and (.+)$/i.exec(text);
  if (between) {
    const [from, to] = [plainDate(between[1] ?? ""), plainDate(between[2] ?? "")];
    if (from && to) return `BET ${from} AND ${to}`;
  }
  const span = /^from (.+) to (.+)$/i.exec(text);
  if (span) {
    const [from, to] = [plainDate(span[1] ?? ""), plainDate(span[2] ?? "")];
    if (from && to) return `FROM ${from} TO ${to}`;
  }
  const near = /^(about|around|circa|ca\.?|c\.|before|after)\s*(.+)$/i.exec(text);
  if (near) {
    const date = plainDate(near[2] ?? "");
    const word = (near[1] ?? "").toLowerCase();
    if (date) return `${word === "before" ? "BEF" : word === "after" ? "AFT" : "ABT"} ${date}`;
  }
  return plainDate(text) ?? `(${text})`;
}

// ---- Reading ------------------------------------------------------------------------------------

export interface Read {
  people: Person[];
  unions: Union[];
  /** What was left out or changed. */
  notes: string[];
}

/** The text of a file, or why it cannot be read without harm. */
export function gedcomText(bytes: Uint8Array): { text: string } | { error: string } {
  if (bytes.length > GEDCOM_LIMITS.bytes) return { error: GEDCOM_MESSAGES.tooBig };
  const text = decodeText(bytes).replace(/^\uFEFF/, "");
  if (!/^\s*0\s+HEAD\b/.test(text)) return { error: GEDCOM_MESSAGES.notGedcom };
  const ansel = /^\s*1\s+CHAR\s+ANSEL/im.test(text.slice(0, 20_000));
  if (ansel && bytes.some((byte) => byte > 127)) return { error: GEDCOM_MESSAGES.ansel };
  return { text };
}

const PEDIGREE: Readonly<Record<string, Tie>> = {
  adopted: "adopted",
  foster: "foster",
  step: "step",
  sealing: "birth",
};

const count = (number: number, one: string, many: string) =>
  `${number.toLocaleString("en")} ${number === 1 ? one : many}`;

export function readGedcom(text: string): Read | { error: string } {
  if (text.split("\n", GEDCOM_LIMITS.lines + 1).length > GEDCOM_LIMITS.lines)
    return { error: GEDCOM_MESSAGES.tooBig };
  const records = parse(text);
  const notes: string[] = [];
  const individuals = records.filter((record) => record.tag === "INDI");
  if (individuals.length === 0) return { error: GEDCOM_MESSAGES.empty };
  if (individuals.length > LIMITS.people)
    notes.push(
      `The file has ${count(individuals.length, "person", "people")}. The first ${LIMITS.people.toLocaleString("en")} are in the tree.`,
    );
  const shared = new Map(
    records
      .filter((record) => /^S?NOTE$/.test(record.tag))
      .map((record) => [record.id, record.value]),
  );
  const ids = new Map<string, number>();
  const ties = new Map<string, Tie>();
  let photos = 0;
  const people = individuals.slice(0, LIMITS.people).map((record, index): Person => {
    const id = index + 1;
    if (record.id !== "") ids.set(record.id, id);
    const name = child(record, "NAME");
    const parts = /^([^/]*)(?:\/([^/]*)\/?(.*))?$/.exec(name?.value ?? "");
    // A suffix after the surname, such as "Jr", goes with the given name.
    const given = `${child(name, "GIVN")?.value || (parts?.[1] ?? "")} ${parts?.[3] ?? ""}`;
    const surname = child(name, "SURN")?.value || (parts?.[2] ?? "");
    const birth = child(record, "BIRT") ?? child(record, "BAPM") ?? child(record, "CHR");
    const death = child(record, "DEAT") ?? child(record, "BURI") ?? child(record, "CREM");
    for (const tie of all(record, "FAMC")) {
      const kind = PEDIGREE[(child(tie, "PEDI")?.value ?? "").toLowerCase()];
      if (kind) ties.set(`${pointer(tie.value)}:${id}`, kind);
    }
    if (child(record, "OBJE")) photos++;
    const note = all(record, "NOTE")
      .concat(all(record, "SNOTE"))
      .map((one) => shared.get(pointer(one.value)) ?? one.value)
      .filter((one) => one.trim() !== "")
      .join("\n");
    const sex = (child(record, "SEX")?.value ?? "").trim().toUpperCase();
    return {
      ...blankPerson(id),
      given: clean(given, LIMITS.name),
      surname: clean(surname, LIMITS.name),
      sex: sex === "F" ? "female" : sex === "M" ? "male" : "other",
      birth: dateFromGedcom(child(birth, "DATE")?.value ?? ""),
      birthPlace: clean(child(birth, "PLAC")?.value ?? "", LIMITS.place),
      died: death !== null,
      death: dateFromGedcom(child(death, "DATE")?.value ?? ""),
      note: note.trim().slice(0, LIMITS.note),
    };
  });

  let unions: Union[] = [];
  for (const record of records) {
    if (record.tag !== "FAM") continue;
    const known = (tag: string) =>
      all(record, tag).flatMap((one) => ids.get(pointer(one.value)) ?? []);
    const partners = [...new Set([...known("HUSB"), ...known("WIFE")])];
    const children = [...new Set(known("CHIL"))]
      .filter((id) => !partners.includes(id))
      .map((id) => ({ id, tie: ties.get(`${record.id}:${id}`) ?? ("birth" as const) }));
    const [a, b = null] = partners;
    if (typeof a === "undefined" || (b === null && children.length === 0)) continue;
    const wedding = child(record, "MARR");
    unions.push({
      id: unions.length + 1,
      a,
      b,
      kind: child(record, "DIV") ? "divorced" : wedding ? "married" : "partners",
      date: dateFromGedcom(child(wedding, "DATE")?.value ?? ""),
      children,
    });
  }

  // Families without a parent in the file still make brothers and sisters, but there is nobody to
  // hang them on; and a person in a circle is untied from the parents that close it.
  let cut = 0;
  const kept: Union[] = [];
  for (const union of unions) {
    const find = lookup({ people, unions: kept });
    const above = new Set<number>();
    for (const parent of [union.a, union.b])
      if (parent !== null) for (const id of [parent, ...ancestors(find, parent)]) above.add(id);
    const children = union.children.filter((one) => !above.has(one.id));
    cut += union.children.length - children.length;
    kept.push({ ...union, children });
  }
  unions = kept.filter((union) => union.b !== null || union.children.length > 0);
  if (cut > 0)
    notes.push(
      `${count(cut, "person was", "people were")} their own ancestor in the file, so that tie was left out.`,
    );
  if (photos > 0)
    notes.push(
      `The file names photos of ${count(photos, "person", "people")}, but does not hold them. Add them here if you like.`,
    );
  const skipped = records.filter((record) => /^(?:SOUR|REPO|OBJE)$/.test(record.tag)).length;
  if (skipped > 0)
    notes.push(
      `${count(skipped, "source or picture record", "source and picture records")} cannot be shown and were left out.`,
    );
  return { people, unions, notes };
}

// ---- Writing ------------------------------------------------------------------------------------

/** GEDCOM lines are at most 255 characters; a value is cut before that, never inside a letter. */
const LONGEST = 200;

export function writeGedcom(family: Pick<Family, "people" | "unions">): string {
  const lines: string[] = [];
  const put = (level: number, tag: string, value = "") => {
    // An @ that is not a pointer is written twice.
    const safe = value.replace(/@/g, "@@");
    const rows = safe.split("\n");
    rows.forEach((row, index) => {
      let letters = [...row];
      let first = true;
      do {
        let part = letters.slice(0, LONGEST);
        // A space at the end of a line is lost by many programs, so it goes to the next one.
        while (
          part.length < letters.length &&
          part.length > 1 &&
          (part.at(-1) === " " || part.at(-1) === "@")
        )
          part = part.slice(0, -1);
        letters = letters.slice(part.length);
        const text = part.join("");
        const [depth, name] =
          index === 0 && first ? [level, tag] : [level + 1, first ? "CONT" : "CONC"];
        lines.push(`${depth} ${name}${text === "" ? "" : ` ${text}`}`);
        first = false;
      } while (letters.length > 0);
    });
  };
  const raw = (line: string) => lines.push(line);
  put(0, "HEAD");
  put(1, "SOUR", "NetworksInsights");
  put(2, "NAME", "Family Tree Maker");
  put(1, "GEDC");
  put(2, "VERS", "5.5.1");
  put(2, "FORM", "LINEAGE-LINKED");
  put(1, "CHAR", "UTF-8");
  raw("1 SUBM @U1@");
  raw("0 @U1@ SUBM");
  put(1, "NAME", "Not given");
  const find = lookup(family);
  for (const person of family.people) {
    raw(`0 @I${person.id}@ INDI`);
    const slash = (text: string) => text.replace(/\//g, "-").trim();
    if (fullName(person) !== "") {
      put(1, "NAME", `${slash(person.given)} /${slash(person.surname)}/`.trim());
      if (person.given.trim()) put(2, "GIVN", slash(person.given));
      if (person.surname.trim()) put(2, "SURN", slash(person.surname));
    }
    put(1, "SEX", person.sex === "female" ? "F" : person.sex === "male" ? "M" : "U");
    if (person.birth.trim() || person.birthPlace.trim()) {
      put(1, "BIRT");
      if (person.birth.trim()) put(2, "DATE", dateToGedcom(person.birth));
      if (person.birthPlace.trim()) put(2, "PLAC", person.birthPlace.trim());
    }
    if (person.died || person.death.trim()) {
      put(1, "DEAT", person.death.trim() ? "" : "Y");
      if (person.death.trim()) put(2, "DATE", dateToGedcom(person.death));
    }
    if (person.note.trim()) put(1, "NOTE", person.note.trim());
    for (const union of find.parentsOf(person.id)) {
      raw(`1 FAMC @F${union.id}@`);
      const tie = union.children.find((one) => one.id === person.id)?.tie;
      // 5.5.1 has no word for a stepchild; programs that know "step" read it, and others skip it.
      if (tie && tie !== "birth") put(2, "PEDI", tie);
    }
    for (const union of find.unionsOf(person.id)) raw(`1 FAMS @F${union.id}@`);
  }
  for (const union of family.unions) {
    raw(`0 @F${union.id}@ FAM`);
    const [first, second] = [find.person(union.a), find.person(union.b)];
    // HUSB and WIFE are only places in the file; the sex of each person is written with them.
    const swap = first?.sex === "female" && second?.sex !== "female";
    const [husband, wife] = swap ? [second, first] : [first, second];
    if (husband) raw(`1 HUSB @I${husband.id}@`);
    if (wife) raw(`1 WIFE @I${wife.id}@`);
    if (union.kind !== "partners") {
      put(1, "MARR", union.date.trim() ? "" : "Y");
      if (union.date.trim()) put(2, "DATE", dateToGedcom(union.date));
    }
    if (union.kind === "divorced") put(1, "DIV", "Y");
    for (const { id } of union.children) raw(`1 CHIL @I${id}@`);
  }
  put(0, "TRLR");
  // The mark at the start tells older Windows programs that the letters are UTF-8.
  return `\uFEFF${lines.join("\r\n")}\r\n`;
}
