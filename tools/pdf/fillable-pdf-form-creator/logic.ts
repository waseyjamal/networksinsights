// Pure logic of "Fillable PDF Form Creator": the fields a visitor places, their names and checks, the
// order Tab follows, and the printed labels as marks (ADR 0092, ADR 0094). worker.ts writes the fields
// with pdf-lib. Places are fractions of the page as it is seen (pdf-page). No DOM, no network, no
// top-level statements.

import {
  cutPieces,
  drawPieces,
  lookOf,
  type PdfPage,
  type TextEnv,
} from "@networksinsights/tool-sdk/pdf-marks";
import {
  type Box,
  clampBox,
  type PageGeometry,
  seenSize,
  toPdfPoint,
} from "@networksinsights/tool-sdk/pdf-page";

export {
  type Box,
  clampBox,
  type PageGeometry,
  previewSize,
  seenSize,
  toPdfBox,
  toPdfPoint,
} from "@networksinsights/tool-sdk/pdf-page";

export const LIMITS = {
  maxInputBytes: 50 * 1024 * 1024,
  maxFiles: 1,
  maxPages: 100,
  maxItems: 1000,
  maxName: 100,
  maxText: 1000,
  maxOptions: 200,
} as const;

export const KINDS = ["text", "check", "choice", "list", "sign", "label"] as const;
export type Kind = (typeof KINDS)[number];
export const KIND_NAMES: Record<Kind, string> = {
  text: "Text box",
  check: "Tick box",
  choice: "Single choice",
  list: "Dropdown list",
  sign: "Signature",
  label: "Label",
};

export interface Item {
  id: string;
  kind: Kind;
  /** From 1. */
  page: number;
  box: Box;
  /** The field's name; for a single choice, the question all its circles belong to. */
  name: string;
  required: boolean;
  /** The answer a circle stands for, or the words of a label. */
  value: string;
  /** Dropdown: one answer on each line. */
  options: string;
  /** Text box: more than one line. */
  multiline: boolean;
  /** Text box: the most letters, or 0 for no limit. */
  maxLength: number;
  /** Draws an outline and a white ground: off when the page already has a printed box. */
  outline: boolean;
  /** Label: letter size in points. */
  size: number;
  bold: boolean;
}

export type Paper = "a4" | "letter";
export const PAPERS: Record<Paper, { name: string; width: number; height: number }> = {
  a4: { name: "A4", width: 595.28, height: 841.89 },
  letter: { name: "Letter", width: 612, height: 792 },
};

export interface PageView {
  page: number;
  blob: Blob;
  /** The page as it is seen, in points. */
  width: number;
  height: number;
}

export type Job =
  | { kind: "open"; file: Blob }
  /** A new PDF with one blank page, or a copy of `file` with one more at its end. */
  | { kind: "blank"; file: Blob | null; paper: Paper }
  | { kind: "render"; page: number }
  | { kind: "save"; file: Blob; items: Item[]; title: string };
export type JobResult =
  | { kind: "open"; pages: number; names: string[]; signed: boolean }
  | { kind: "blank"; blob: Blob }
  | { kind: "render"; view: PageView }
  | { kind: "save"; blob: Blob; fields: number };

export const MESSAGES = {
  notAPdf: "This file is not a PDF.",
  tooLarge: (limit: string) => `This file is larger than ${limit}.`,
  tooManyPages: (pages: number) =>
    `This PDF has ${pages} pages. This tool works with up to ${LIMITS.maxPages}: split it first.`,
  noPages: "This PDF has no pages.",
  unreadable: "This PDF could not be read. It may be damaged or not a real PDF.",
  encrypted: "This PDF is locked with a password. Remove it first with Unlock PDF.",
  xfa: "This PDF holds an Adobe XFA form, which only Adobe's own programs can change.",
  renderFailed: "This page could not be drawn.",
  noCanvas:
    "This browser cannot draw pages in the background, which this tool needs. Use a current version of Chrome, Edge, Firefox or Safari.",
  failed: "The form could not be made from this PDF.",
  notVerified:
    "The finished form did not pass the final check, so it was not given back. Try again with a simpler copy of the PDF.",
  scripts: (names: string) => `A label uses letters this tool has no font for: ${names}.`,
} as const;

export function checkFile(file: { name: string; type: string; size: number }): string | null {
  const isPdf = file.type === "application/pdf" || (file.type === "" && /\.pdf$/i.test(file.name));
  if (!isPdf) return MESSAGES.notAPdf;
  if (file.size > LIMITS.maxInputBytes) return MESSAGES.tooLarge(formatSize(LIMITS.maxInputBytes));
  return null;
}

export function checkPages(pages: number): string | null {
  if (pages < 1) return MESSAGES.noPages;
  return pages > LIMITS.maxPages ? MESSAGES.tooManyPages(pages) : null;
}

/** A size in points for a new field of each kind. */
const SIZES: Record<Kind, [width: number, height: number]> = {
  text: [220, 22],
  check: [14, 14],
  choice: [14, 14],
  list: [160, 22],
  sign: [200, 44],
  label: [200, 18],
};
const GAP = 12;

/** "Text 3": a name no other field has. */
export function freeName(base: string, taken: Iterable<string>): string {
  const used = new Set([...taken].map((name) => name.toLowerCase()));
  const stem = base.replace(/ \d+$/, "");
  for (let number = 1; ; number++) {
    const name = `${stem} ${number}`;
    if (!used.has(name.toLowerCase())) return name;
  }
}

/** Under the last thing added to the page, or at its top when there is no room. */
function placeFor(items: readonly Item[], page: number, box: Box, height: number): Box {
  const last = items.filter((item) => item.page === page).at(-1);
  if (!last) return clampBox({ ...box, x: 0.1, y: 0.08 });
  const y = last.box.y + last.box.height + GAP / height;
  return clampBox({ ...box, x: last.box.x, y: y + box.height > 0.97 ? 0.08 : y });
}

export interface Placing {
  id: string;
  page: number;
  /** The page as it is seen, in points. */
  width: number;
  height: number;
  items: readonly Item[];
  /** Names the PDF has already. */
  names: readonly string[];
  /** The item chosen now: a new circle joins its question. */
  selected?: Item | null;
}

const namesIn = ({ items, names }: Pick<Placing, "items" | "names">) => [
  ...names,
  ...items.filter((item) => item.kind !== "label").map((item) => item.name),
];

/** The answers of a question so far. */
const answers = (items: readonly Item[], name: string) =>
  items.filter((item) => item.kind === "choice" && item.name === name).map((item) => item.value);

export function newItem(kind: Kind, place: Placing): Item {
  const { id, page, width, height, items, selected } = place;
  const [w, h] = SIZES[kind];
  const joins = kind === "choice" && selected?.kind === "choice" ? selected.name : null;
  const base: Record<Kind, string> = {
    text: "Text",
    check: "Tick",
    choice: "Question",
    list: "List",
    sign: "Signature",
    label: "",
  };
  const name = joins ?? (kind === "label" ? "" : freeName(base[kind], namesIn(place)));
  return {
    id,
    kind,
    page,
    box: placeFor(items, page, { x: 0, y: 0, width: w / width, height: h / height }, height),
    name,
    required: joins !== null && (selected?.required ?? false),
    value:
      kind === "choice"
        ? freeName("Answer", answers(items, name))
        : kind === "label"
          ? "Your label"
          : "",
    options: kind === "list" ? "First\nSecond\nThird" : "",
    multiline: false,
    maxLength: 0,
    outline: true,
    size: 11,
    bold: false,
  };
}

/** A copy just under the original: a new field, or one more answer to the same question. */
export function copyItem(item: Item, place: Placing): Item {
  const copy: Item = { ...item, id: place.id };
  const y = item.box.y + item.box.height + GAP / place.height;
  copy.box = clampBox({ ...item.box, y: y + item.box.height > 0.97 ? item.box.y : y });
  if (item.kind === "choice") copy.value = freeName(item.value, answers(place.items, item.name));
  else if (item.kind !== "label") copy.name = freeName(item.name, namesIn(place));
  return copy;
}

/** Letters every PDF reader can show in a dropdown: those of Windows-1252. */
export const isLatin = (text: string) =>
  /^[\x20-\x7e\u00a0-\u00ff\u20ac\u201a\u0192\u201e\u2026\u2020\u2021\u02c6\u2030\u0160\u2039\u0152\u017d\u2018\u2019\u201c\u201d\u2022\u2013\u2014\u02dc\u2122\u0161\u203a\u0153\u017e\u0178]*$/.test(
    text,
  );

export const optionsOf = (item: Pick<Item, "options">): string[] => [
  ...new Set(
    item.options
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line !== ""),
  ),
];

/** What has to change before the form can be saved: one line for each, with the item it is about. */
export function checkItems(
  items: readonly Item[],
  names: readonly string[],
): { id: string; page: number; text: string }[] {
  const problems: { id: string; page: number; text: string }[] = [];
  const existing = new Set(names);
  const seen = new Map<string, Item>();
  const asked = new Set<string>();
  for (const item of items) {
    const say = (text: string) => problems.push({ id: item.id, page: item.page, text });
    if (item.kind === "label") {
      if (item.value.trim() === "") say("A label is empty. Type its words or delete it.");
      continue;
    }
    const name = item.name.trim();
    const what = KIND_NAMES[item.kind].toLowerCase();
    if (name === "") {
      say(`A ${what} has no name.`);
      continue;
    }
    // In a PDF a dot makes a field a part of another one.
    if (name.includes(".")) say(`The name “${name}” has a dot, which a PDF does not allow.`);
    const twin = seen.get(name);
    if (existing.has(name)) say(`The PDF already has a field named “${name}”.`);
    else if (twin && !(twin.kind === "choice" && item.kind === "choice"))
      say(`Two fields are named “${name}”. Each needs its own name.`);
    seen.set(name, item);
    if (item.kind === "choice" && !asked.has(name)) {
      asked.add(name);
      const group = items.filter((one) => one.kind === "choice" && one.name.trim() === name);
      const values = group.map((one) => one.value.trim());
      if (group.length < 2) say(`“${name}” has one circle. Add another answer, or use a tick box.`);
      if (values.some((value) => value === "")) say(`An answer to “${name}” is empty.`);
      else if (new Set(values).size < values.length) say(`Two answers to “${name}” are the same.`);
    }
    if (item.kind === "list") {
      const options = optionsOf(item);
      if (options.length === 0) say(`“${name}” has no answers to choose from.`);
      if (options.length > LIMITS.maxOptions)
        say(`“${name}” has more than ${LIMITS.maxOptions} answers.`);
      const odd = options.find((option) => !isLatin(option));
      if (odd) say(`“${odd}” in “${name}”: a dropdown takes only Latin letters.`);
    }
  }
  return problems;
}

/** The order the Tab key follows: page by page, line by line, left to right. */
export function tabOrder(items: readonly Item[]): Item[] {
  const middle = (item: Item) => item.box.y + item.box.height / 2;
  const left = [...items].sort((a, b) => a.page - b.page || middle(a) - middle(b));
  const out: Item[] = [];
  while (left.length > 0) {
    const first = left[0];
    if (!first) break;
    // One line: every field whose middle is beside the first one.
    const line = left.filter(
      (item) =>
        item.page === first.page && middle(item) <= first.box.y + Math.max(first.box.height, 0.012),
    );
    const row = line.length > 0 ? line : [first];
    out.push(...row.sort((a, b) => a.box.x - b.box.x));
    for (const item of row) left.splice(left.indexOf(item), 1);
  }
  return out;
}

/** The size of the letters typed into a text box: they fit its height and stay readable. */
export const typedSize = (height: number, multiline: boolean) =>
  multiline ? 11 : Math.round(Math.min(12, Math.max(6, height * 0.6)) * 2) / 2;

/** How far a label's first baseline is under its top, and one line under another, in sizes. */
export const LABEL_LINE = 1.35;
const BASELINE = 1.02;

/** The printed words and signature lines of a page, in points from the top left as it is seen. */
export function printedMarks(
  items: readonly Item[],
  size: { width: number; height: number },
  env: TextEnv,
): PdfPage {
  const page: PdfPage = { ...size, marks: [] };
  for (const item of items) {
    const x = item.box.x * size.width;
    const y = item.box.y * size.height;
    if (item.kind === "label") {
      const look = lookOf(item.bold ? "sans-bold" : "sans", item.size, "000000", item.bold);
      item.value.split(/\r?\n/).forEach((line, index) => {
        const pieces = cutPieces(line, look, env);
        const baseline = y + item.size * (BASELINE + index * LABEL_LINE);
        drawPieces(pieces, x, baseline, 1, 0, page.marks);
      });
    } else if (item.kind === "sign") {
      const bottom = y + item.box.height * size.height;
      page.marks.push({
        kind: "line",
        x1: x,
        y1: bottom,
        x2: x + item.box.width * size.width,
        y2: bottom,
        width: 0.75,
        color: "000000",
        dash: "solid",
      });
    }
  }
  return page;
}

/** The matrix that turns points of the page as seen (up from its bottom left) into the PDF's own. */
export function seenMatrix(
  page: PageGeometry,
): [a: number, b: number, c: number, d: number, e: number, f: number] {
  const { width, height } = seenSize(page);
  const origin = toPdfPoint(0, 1, page);
  const right = toPdfPoint(1, 1, page);
  const up = toPdfPoint(0, 0, page);
  return [
    (right.x - origin.x) / width,
    (right.y - origin.y) / width,
    (up.x - origin.x) / height,
    (up.y - origin.y) / height,
    origin.x,
    origin.y,
  ];
}

/** A box of the page as seen, as the two corners a PDF field is given. */
export function fieldRect(box: Box, page: PageGeometry) {
  const a = toPdfPoint(box.x, box.y, page);
  const b = toPdfPoint(box.x + box.width, box.y + box.height, page);
  return {
    x: Math.min(a.x, b.x),
    y: Math.min(a.y, b.y),
    width: Math.abs(a.x - b.x),
    height: Math.abs(a.y - b.y),
  };
}

const POINTS_PER_MM = 72 / 25.4;
/** A part of the page in whole and half millimetres, for the number boxes, and back. */
export const toMm = (part: number, points: number) =>
  Math.round(((part * points) / POINTS_PER_MM) * 2) / 2;
export const fromMm = (mm: number, points: number) => (mm * POINTS_PER_MM) / points;

/** `form.pdf` becomes `form-fillable.pdf`. */
export const outputName = (name: string) =>
  `${name.replace(/\.pdf$/i, "").trim() || "form"}-fillable.pdf`;

export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} ${bytes === 1 ? "byte" : "bytes"}`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb < 10 ? kb.toFixed(1) : Math.round(kb)} KB`;
  const mb = kb / 1024;
  return `${mb < 10 ? mb.toFixed(1) : Math.round(mb)} MB`;
}
