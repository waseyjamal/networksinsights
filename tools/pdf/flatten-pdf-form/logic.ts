// Pure logic of "Flatten PDF Form": the file rules, how a field is described, where a field's
// appearance is drawn on the page and which fields are drawn at all, with no DOM, no network and
// no top-level statements (docs/tool-contract.md). worker.ts reads and writes the PDF with pdf-lib
// (ADR 0057).

export const LIMITS = {
  /** 50 MB, one PDF at a time. */
  maxInputBytes: 50 * 1024 * 1024,
  maxFiles: 1,
  /** How many fields the page lists; the rest are counted. */
  listedFields: 50,
} as const;

/** Kept for the manifest's input schema: the tool has no options. */
export type Input = Record<string, never>;

export const FIELD_KINDS = [
  "text",
  "checkbox",
  "radio",
  "dropdown",
  "list",
  "button",
  "signature",
  "other",
] as const;
export type FieldKind = (typeof FIELD_KINDS)[number];

export const KIND_LABELS: Record<FieldKind, string> = {
  text: "Text",
  checkbox: "Check box",
  radio: "Radio buttons",
  dropdown: "Drop-down list",
  list: "List",
  button: "Button",
  signature: "Signature",
  other: "Other",
};

export interface FieldInfo {
  name: string;
  kind: FieldKind;
  /** The value as words: the text, the choice, "Checked", or "" when empty. */
  value: string;
}

export interface Form {
  pages: number;
  fields: FieldInfo[];
  /** The PDF also holds an XFA form, which some readers show instead of the standard one. */
  hasXfa: boolean;
  /** A signature field holds a digital signature. */
  signed: boolean;
}

export interface Flattened {
  /** Fields turned into page content. */
  fields: number;
  /** Fields whose look was drawn anew because the PDF had none, or asked readers to draw it. */
  redrawn: number;
  /**
   * Fields whose text the built-in font has no letters for, so their look could not be drawn
   * anew: they keep the look the PDF last gave them.
   */
  oldLook: string[];
  /** The same, for fields the PDF gave no look at all: they come out empty. */
  empty: string[];
  xfaRemoved: boolean;
  signatureRemoved: boolean;
  /** Form fields and widgets left in the saved file, read back: 0 when it worked. */
  fieldsLeft: number;
}

export type Job = { kind: "open"; file: Blob } | { kind: "flatten"; file: Blob };

export type JobResult =
  | { kind: "open"; form: Form }
  | { kind: "flatten"; blob: Blob; result: Flattened };

export const MESSAGES = {
  notAPdf: "This file is not a PDF.",
  tooLarge: (limit: string) => `This file is larger than ${limit}.`,
  encrypted:
    "This PDF is protected with a password. Remove the password first, for example with Unlock PDF, then try again.",
  unreadable: "This PDF could not be read. It may be damaged or not a real PDF.",
  noFields: "This PDF has no form fields, so there is nothing to flatten.",
  failed: "The form could not be flattened.",
} as const;

export function isPdf(file: { name: string; type: string }): boolean {
  if (file.type === "application/pdf") return true;
  return file.type === "" && /[.]pdf$/i.test(file.name);
}

export function checkFile(file: { name: string; type: string; size: number }): string | null {
  if (!isPdf(file)) return MESSAGES.notAPdf;
  if (file.size > LIMITS.maxInputBytes) return MESSAGES.tooLarge(formatSize(LIMITS.maxInputBytes));
  return null;
}

/** `tax form.pdf` becomes `tax form-flattened.pdf`. */
export function outputName(inputName: string): string {
  const base = inputName.replace(/[.]pdf$/i, "").trim() || "form";
  return `${base}-flattened.pdf`;
}

/** A field's value as the page shows it. */
export function valueText(field: FieldInfo): string {
  if (field.kind === "checkbox") return field.value === "" ? "Not checked" : "Checked";
  if (field.kind === "signature") return field.value === "" ? "Not signed" : "Signed";
  if (field.kind === "button") return "No value";
  return field.value === "" ? "Empty" : field.value;
}

/** How many fields have a value, for the summary. */
export function filledCount(fields: readonly FieldInfo[]): number {
  return fields.filter((field) => field.value !== "" && field.kind !== "button").length;
}

/** The annotation flags that keep a widget off the screen (PDF 2.0, 12.5.3). */
const HIDDEN = 2;
const NO_VIEW = 32;

/**
 * Whether a widget is drawn when flattened: one a reader would not show (hidden, or not for the
 * screen) is removed without a trace, as qpdf's "screen" flattening does.
 */
export function isShown(flags: number): boolean {
  return (flags & HIDDEN) === 0 && (flags & NO_VIEW) === 0;
}

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** [a, b, c, d, e, f], as in a PDF `cm` operator. */
export type Matrix = [number, number, number, number, number, number];

/**
 * Where an appearance stream is drawn so it fills its widget, as a reader draws it (PDF 2.0,
 * 12.5.5): the stream's bounding box, taken through its own Matrix, is fitted to the widget's
 * rectangle. Returns the matrix to put before drawing the stream, which applies its own Matrix
 * itself, or null when either box has no area and nothing would show.
 */
export function placement(rect: Box, bbox: readonly number[], matrix: readonly number[]) {
  const [x1 = 0, y1 = 0, x2 = 0, y2 = 0] = bbox;
  const [a = 1, b = 0, c = 0, d = 1, e = 0, f = 0] = matrix.length === 6 ? matrix : [];
  const corners = [
    [x1, y1],
    [x1, y2],
    [x2, y1],
    [x2, y2],
  ].map(([x = 0, y = 0]) => [a * x + c * y + e, b * x + d * y + f] as const);
  const xs = corners.map(([x]) => x);
  const ys = corners.map(([, y]) => y);
  const minX = Math.min(...xs);
  const minY = Math.min(...ys);
  const boxWidth = Math.max(...xs) - minX;
  const boxHeight = Math.max(...ys) - minY;
  if (boxWidth <= 0 || boxHeight <= 0 || rect.width <= 0 || rect.height <= 0) return null;
  const scaleX = rect.width / boxWidth;
  const scaleY = rect.height / boxHeight;
  return [scaleX, 0, 0, scaleY, rect.x - minX * scaleX, rect.y - minY * scaleY] as Matrix;
}

/** A rectangle from a PDF array [x1 y1 x2 y2], whichever corners it names. */
export function boxOf(values: readonly number[]): Box {
  const [x1 = 0, y1 = 0, x2 = 0, y2 = 0] = values;
  return {
    x: Math.min(x1, x2),
    y: Math.min(y1, y2),
    width: Math.abs(x2 - x1),
    height: Math.abs(y2 - y1),
  };
}

export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} ${bytes === 1 ? "byte" : "bytes"}`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb < 10 ? kb.toFixed(1) : Math.round(kb)} KB`;
  const mb = kb / 1024;
  return `${mb < 10 ? mb.toFixed(1) : Math.round(mb)} MB`;
}

/** "3 fields", "1 field". */
export function plural(count: number, one: string, many: string): string {
  return `${String(count)} ${count === 1 ? one : many}`;
}
