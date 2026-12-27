// Reading an Excel workbook (.xlsx, .xlsm) (ADR 0090): its sheets, cells, styles, merged cells,
// column widths and print settings, from the parts `office.ts` unpacks. Compare Two Excel Files
// reads the values with it, Excel to PDF Converter everything. A formula is never run: a cell holds
// the value Excel saved with it. Rows are read one at a time, so a large sheet never becomes one
// large tree. Elements are matched by their local names, because files saved as "Strict Open XML"
// use other namespaces for the same elements. Pure: no DOM, no Node, no network.

import {
  type FormatOptions,
  type Formatted,
  formatCode,
  formatNumber,
  formatText,
  isDateFormat,
} from "./number-format";
import { parseXml, type XmlElement } from "./xml";

/** Gives a part of the package as text, or null when it is not there. */
export type PartReader = (path: string) => string | null;

export type XlsxProblem = "notExcel" | "damaged" | "tooManyCells";

/** Thrown while a workbook is read; the tool's worker turns it into its own message. */
export class XlsxError extends Error {
  readonly problem: XlsxProblem;
  constructor(problem: XlsxProblem) {
    super(problem);
    this.name = "XlsxError";
    this.problem = problem;
  }
}

/** The most cells with a value or a look read from one sheet. */
export const MAX_SHEET_CELLS = 600_000;

export interface Font {
  name: string;
  size: number;
  bold: boolean;
  italic: boolean;
  underline: boolean;
  strike: boolean;
  /** RRGGBB, or null for the automatic colour. */
  color: string | null;
}

export interface BorderLine {
  /** Points. */
  width: number;
  color: string;
  dash: "solid" | "dashed" | "dotted" | "double";
}

export type Side = "left" | "right" | "top" | "bottom";

export interface CellStyle {
  font: Font;
  /** RRGGBB of a filled cell. */
  fill: string | null;
  border: Partial<Record<Side, BorderLine>>;
  horizontal: "general" | "left" | "center" | "right" | "fill" | "justify" | "across";
  vertical: "top" | "center" | "bottom";
  wrap: boolean;
  shrink: boolean;
  indent: number;
  /** Degrees counter-clockwise, -90 to 90; 255 stacks the letters. */
  rotation: number;
  format: string;
}

/** A stretch of text inside a cell with a look of its own. */
export interface TextRun {
  text: string;
  font: Partial<Font>;
}

export type CellValue = string | number | boolean | { error: string } | null;

export interface SheetCell {
  col: number;
  value: CellValue;
  /** Index into `Workbook.styles`. */
  style: number;
  runs?: TextRun[];
  /** The cell has a formula, and the file holds no saved value for it. */
  unsaved?: true;
}

export interface SheetRow {
  row: number;
  /** Points, when the file says it. */
  height: number | null;
  hidden: boolean;
  cells: SheetCell[];
}

/** A block of cells, both corners included, counted from 0. */
export interface Range {
  top: number;
  left: number;
  bottom: number;
  right: number;
}

export interface TableLook {
  range: Range;
  style: string;
  headerRow: boolean;
  totalsRow: boolean;
  stripes: boolean;
}

/** A picture placed over the cells. */
export interface Picture {
  path: string;
  from: { col: number; colOffset: number; row: number; rowOffset: number };
  /** The other corner, or the size in points when the picture has one of its own. */
  to: { col: number; colOffset: number; row: number; rowOffset: number } | null;
  width: number;
  height: number;
}

export interface PageSetup {
  /** Excel's paper number: 1 Letter, 5 Legal, 8 A3, 9 A4, 11 A5. */
  paper: number;
  landscape: boolean;
  scale: number;
  /** Set when the sheet is made to fit this many pages; 0 leaves that direction free. */
  fit: { width: number; height: number } | null;
  /** Points. */
  margins: {
    left: number;
    right: number;
    top: number;
    bottom: number;
    header: number;
    footer: number;
  };
  gridLines: boolean;
  centerHorizontally: boolean;
  header: string;
  footer: string;
  /** Rows after which Excel starts a page. */
  rowBreaks: number[];
}

export interface Sheet {
  name: string;
  rows: SheetRow[];
  merges: Range[];
  /** Widths in characters, by column span. */
  columns: { from: number; to: number; width: number; hidden: boolean; style: number }[];
  defaultWidth: number;
  /** Points. */
  defaultHeight: number;
  setup: PageSetup;
  printArea: Range[];
  titleRows: { from: number; to: number } | null;
  tables: TableLook[];
  pictures: Picture[];
  /** What the sheet holds that these tools do not read. */
  skipped: { charts: number; shapes: number; conditional: boolean };
}

export interface SheetInfo {
  name: string;
  path: string;
  hidden: boolean;
}

export interface Workbook {
  sheets: SheetInfo[];
  styles: CellStyle[];
  strings: { text: string; runs?: TextRun[] }[];
  date1904: boolean;
  theme: string[];
  names: { name: string; sheet: number | null; value: string }[];
  part: PartReader;
}

// ---- Small XML helpers ------------------------------------------------------------------------

function kids(element: XmlElement | null | undefined, local?: string): XmlElement[] {
  const found: XmlElement[] = [];
  for (const child of element?.children ?? [])
    if (typeof child !== "string" && (local === undefined || child.local === local))
      found.push(child);
  return found;
}

function kid(element: XmlElement | null | undefined, local: string): XmlElement | null {
  for (const child of element?.children ?? [])
    if (typeof child !== "string" && child.local === local) return child;
  return null;
}

/** An attribute by its local name, whatever its prefix. */
function attr(element: XmlElement | null | undefined, local: string): string | null {
  if (!element) return null;
  const plain = element.attrs[local];
  if (plain !== undefined) return plain;
  for (const [key, value] of Object.entries(element.nsAttrs))
    if (key.endsWith(`|${local}`)) return value;
  return null;
}

const numberOf = (value: string | null, fallback: number) => {
  const parsed = value === null || value.trim() === "" ? Number.NaN : Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
};
const flag = (value: string | null, fallback = false) =>
  value === null ? fallback : value === "1" || value === "true" || value === "on";
/** An on/off element such as <b/>: on when it is there, unless its val says otherwise. */
const toggled = (element: XmlElement | null) =>
  element !== null && flag(attr(element, "val"), true);

function ownText(element: XmlElement | null): string {
  let text = "";
  for (const child of element?.children ?? []) if (typeof child === "string") text += child;
  return text;
}

/** Excel writes characters XML cannot hold as _x000D_. */
function unescapeText(text: string): string {
  if (!text.includes("_x")) return text;
  return text
    .replace(/_x([0-9A-Fa-f]{4})_/g, (_, hex: string) =>
      String.fromCharCode(Number.parseInt(hex, 16)),
    )
    .replace(/\r\n?/g, "\n");
}

function parsePart(part: PartReader, path: string): XmlElement | null {
  const text = part(path);
  if (text === null) return null;
  const parsed = parseXml(text);
  if (!parsed.ok) throw new XlsxError("damaged");
  return parsed.root;
}

/** A relationship's target as a path inside the package. */
function resolvePath(from: string, target: string): string {
  if (target.startsWith("/")) return target.slice(1);
  const parts = from.split("/").slice(0, -1);
  for (const step of target.split("/")) {
    if (step === "..") parts.pop();
    else if (step !== "." && step !== "") parts.push(step);
  }
  return parts.join("/");
}

interface Rel {
  type: string;
  target: string;
}

function relsOf(part: PartReader, path: string): Map<string, Rel> {
  const slash = path.lastIndexOf("/");
  const root = parsePart(part, `${path.slice(0, slash + 1)}_rels/${path.slice(slash + 1)}.rels`);
  const rels = new Map<string, Rel>();
  for (const rel of kids(root, "Relationship")) {
    if (attr(rel, "TargetMode") === "External") continue;
    const type = attr(rel, "Type") ?? "";
    rels.set(attr(rel, "Id") ?? "", {
      type: type.slice(type.lastIndexOf("/") + 1),
      target: resolvePath(path, attr(rel, "Target") ?? ""),
    });
  }
  return rels;
}

// ---- References -------------------------------------------------------------------------------

/** "C5" → row 4, column 2; null when it is not a cell's name. */
export function parseRef(ref: string): { row: number; col: number } | null {
  const match = /^\$?([A-Za-z]{1,3})\$?(\d{1,7})$/.exec(ref);
  if (!match) return null;
  let col = 0;
  for (const letter of (match[1] ?? "").toUpperCase()) col = col * 26 + letter.charCodeAt(0) - 64;
  const row = Number(match[2]);
  return row >= 1 && row <= 1_048_576 && col <= 16_384 ? { row: row - 1, col: col - 1 } : null;
}

/** "A1:C5" or "B2" as a block of cells. */
export function parseRange(text: string): Range | null {
  const [first = "", second = first] = text.split(":");
  const a = parseRef(first);
  const b = parseRef(second);
  if (!a || !b) return null;
  return {
    top: Math.min(a.row, b.row),
    left: Math.min(a.col, b.col),
    bottom: Math.max(a.row, b.row),
    right: Math.max(a.col, b.col),
  };
}

// ---- Colours ----------------------------------------------------------------------------------

const OFFICE_THEME = [
  "FFFFFF",
  "000000",
  "E7E6E6",
  "44546A",
  "4472C4",
  "ED7D31",
  "A5A5A5",
  "FFC000",
  "5B9BD5",
  "70AD47",
  "0563C1",
  "954F72",
];

/** The default palette behind indexed colours 0 to 63. */
const INDEXED =
  "000000FFFFFFFF000000FF000000FFFFFF00FF00FF00FFFF000000FFFFFFFF000000FF000000FFFFFF00FF00FF00FFFF800000008000000080808000800080008080C0C0C08080809999FF993366FFFFCCCCFFFF660066FF80800066CCCCCCFF000080FF00FFFFFF0000FFFF800080800000008080" +
  "0000FF00CCFFCCFFFFCCFFCCFFFF9999CCFFFF99CCCC99FFFFCC993366FF33CCCC99CC00FFCC00FF9900FF6600666699969696003366339966003300333300993300993366333399333333";

function readTheme(root: XmlElement | null): string[] {
  const scheme = kid(kid(root, "themeElements"), "clrScheme");
  if (!scheme) return OFFICE_THEME;
  const named = (name: string, fallback: number) => {
    const choice = kids(kid(scheme, name))[0];
    const value = attr(choice, "lastClr") ?? attr(choice, "val") ?? "";
    return /^[0-9a-fA-F]{6}$/.test(value) ? value.toUpperCase() : (OFFICE_THEME[fallback] ?? "");
  };
  // Excel numbers the two light and dark pairs the other way round from the theme's own order.
  return ["lt1", "dk1", "lt2", "dk2", "accent1", "accent2", "accent3", "accent4", "accent5"]
    .concat("accent6", "hlink", "folHlink")
    .map(named);
}

/** A colour made lighter (tint above 0) or darker, as Excel does it: by its HLS lightness. */
export function tinted(hex: string, tint: number): string {
  if (tint === 0) return hex;
  const value = Number.parseInt(hex, 16);
  const r = ((value >> 16) & 255) / 255;
  const g = ((value >> 8) & 255) / 255;
  const b = (value & 255) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  let light = (max + min) / 2;
  const spread = max - min;
  const saturation = spread === 0 ? 0 : spread / (1 - Math.abs(2 * light - 1));
  let hue = 0;
  if (spread !== 0) {
    if (max === r) hue = ((g - b) / spread + 6) % 6;
    else if (max === g) hue = (b - r) / spread + 2;
    else hue = (r - g) / spread + 4;
  }
  light = tint < 0 ? light * (1 + tint) : light * (1 - tint) + tint;
  const chroma = (1 - Math.abs(2 * light - 1)) * saturation;
  const channel = (n: number) => {
    const k = (n + hue * 2) % 12;
    const level = light - (chroma / 2) * Math.max(-1, Math.min(k - 3, 9 - k, 1));
    return Math.round(Math.max(0, Math.min(1, level)) * 255)
      .toString(16)
      .padStart(2, "0");
  };
  return `${channel(0)}${channel(8)}${channel(4)}`.toUpperCase();
}

function readColor(element: XmlElement | null, theme: readonly string[]): string | null {
  if (!element) return null;
  const tint = numberOf(attr(element, "tint"), 0);
  const rgb = attr(element, "rgb");
  if (rgb && /^[0-9a-fA-F]{6,8}$/.test(rgb)) return tinted(rgb.slice(-6).toUpperCase(), tint);
  const themed = attr(element, "theme");
  if (themed !== null) return tinted(theme[Number(themed)] ?? "000000", tint);
  const indexed = attr(element, "indexed");
  if (indexed !== null) {
    const at = Number(indexed);
    if (at >= 0 && at < 64) return INDEXED.slice(at * 6, at * 6 + 6);
  }
  return null;
}

// ---- Styles -----------------------------------------------------------------------------------

const DEFAULT_FONT: Font = {
  name: "Calibri",
  size: 11,
  bold: false,
  italic: false,
  underline: false,
  strike: false,
  color: null,
};

function readFont(element: XmlElement | null, theme: readonly string[]): Partial<Font> {
  const font: Partial<Font> = {};
  if (!element) return font;
  const name = attr(kid(element, "name") ?? kid(element, "rFont"), "val");
  if (name) font.name = name;
  const size = numberOf(attr(kid(element, "sz"), "val"), 0);
  if (size > 0 && size < 500) font.size = size;
  if (kid(element, "b")) font.bold = toggled(kid(element, "b"));
  if (kid(element, "i")) font.italic = toggled(kid(element, "i"));
  if (kid(element, "strike")) font.strike = toggled(kid(element, "strike"));
  const underline = kid(element, "u");
  if (underline) font.underline = attr(underline, "val") !== "none";
  const color = readColor(kid(element, "color"), theme);
  if (color) font.color = color;
  return font;
}

/** Patterned fills as one colour: how much of the pattern's own colour covers the background. */
const PATTERNS: Readonly<Record<string, number>> = {
  darkGray: 0.75,
  mediumGray: 0.5,
  lightGray: 0.25,
  gray125: 0.125,
  gray0625: 0.0625,
};

function mix(front: string, back: string, share: number): string {
  let out = "";
  for (let i = 0; i < 6; i += 2) {
    const a = Number.parseInt(front.slice(i, i + 2), 16);
    const b = Number.parseInt(back.slice(i, i + 2), 16);
    out += Math.round(a * share + b * (1 - share))
      .toString(16)
      .padStart(2, "0");
  }
  return out.toUpperCase();
}

function readFill(element: XmlElement, theme: readonly string[]): string | null {
  const gradient = kid(element, "gradientFill");
  if (gradient) return readColor(kid(kid(gradient, "stop"), "color"), theme);
  const pattern = kid(element, "patternFill");
  const type = attr(pattern, "patternType") ?? "none";
  if (!pattern || type === "none") return null;
  const front = readColor(kid(pattern, "fgColor"), theme);
  if (type === "solid") return front;
  return mix(
    front ?? "000000",
    readColor(kid(pattern, "bgColor"), theme) ?? "FFFFFF",
    PATTERNS[type] ?? 0.3,
  );
}

const LINES: Readonly<Record<string, [number, BorderLine["dash"]]>> = {
  hair: [0.25, "dotted"],
  thin: [0.6, "solid"],
  dotted: [0.6, "dotted"],
  dashed: [0.6, "dashed"],
  dashDot: [0.6, "dashed"],
  dashDotDot: [0.6, "dashed"],
  medium: [1.4, "solid"],
  mediumDashed: [1.4, "dashed"],
  mediumDashDot: [1.4, "dashed"],
  mediumDashDotDot: [1.4, "dashed"],
  slantDashDot: [1.4, "dashed"],
  thick: [2.2, "solid"],
  double: [0.6, "double"],
};

function readBorder(element: XmlElement, theme: readonly string[]): CellStyle["border"] {
  const border: CellStyle["border"] = {};
  for (const [side, other] of [
    ["left", "start"],
    ["right", "end"],
    ["top", "top"],
    ["bottom", "bottom"],
  ] as const) {
    const line = kid(element, side) ?? kid(element, other);
    const known = LINES[attr(line, "style") ?? ""];
    if (!known) continue;
    border[side] = {
      width: known[0],
      dash: known[1],
      color: readColor(kid(line, "color"), theme) ?? "000000",
    };
  }
  return border;
}

const HORIZONTAL: Readonly<Record<string, CellStyle["horizontal"]>> = {
  left: "left",
  center: "center",
  right: "right",
  fill: "fill",
  justify: "justify",
  distributed: "justify",
  centerContinuous: "across",
};

function readStyles(root: XmlElement | null, theme: readonly string[]): CellStyle[] {
  const custom = new Map<number, string>();
  for (const entry of kids(kid(root, "numFmts"), "numFmt"))
    custom.set(numberOf(attr(entry, "numFmtId"), -1), attr(entry, "formatCode") ?? "General");
  const fonts = kids(kid(root, "fonts"), "font").map((font) => ({
    ...DEFAULT_FONT,
    ...readFont(font, theme),
  }));
  const fills = kids(kid(root, "fills"), "fill").map((fill) => readFill(fill, theme));
  const borders = kids(kid(root, "borders"), "border").map((border) => readBorder(border, theme));
  const styles = kids(kid(root, "cellXfs"), "xf").map((xf): CellStyle => {
    const align = kid(xf, "alignment");
    const turn = numberOf(attr(align, "textRotation"), 0);
    const vertical = attr(align, "vertical");
    return {
      font: fonts[numberOf(attr(xf, "fontId"), 0)] ?? fonts[0] ?? DEFAULT_FONT,
      fill: fills[numberOf(attr(xf, "fillId"), 0)] ?? null,
      border: borders[numberOf(attr(xf, "borderId"), 0)] ?? {},
      horizontal: HORIZONTAL[attr(align, "horizontal") ?? ""] ?? "general",
      vertical:
        vertical === "top"
          ? "top"
          : vertical === "center" || vertical === "justify" || vertical === "distributed"
            ? "center"
            : "bottom",
      wrap: flag(attr(align, "wrapText")),
      shrink: flag(attr(align, "shrinkToFit")),
      indent: Math.max(0, Math.min(250, numberOf(attr(align, "indent"), 0))),
      rotation: turn === 255 ? 255 : turn > 90 ? 90 - turn : turn,
      format: formatCode(numberOf(attr(xf, "numFmtId"), 0), custom),
    };
  });
  if (styles.length > 0) return styles;
  return [
    {
      font: DEFAULT_FONT,
      fill: null,
      border: {},
      horizontal: "general",
      vertical: "bottom",
      wrap: false,
      shrink: false,
      indent: 0,
      rotation: 0,
      format: "General",
    },
  ];
}

// ---- Rows and shared strings, one at a time ------------------------------------------------------

/** The attributes of a document's root tag that declare namespaces, so a fragment of it parses. */
function namespaces(xml: string): string {
  const start = xml.search(/<[A-Za-z_]/);
  const end = start === -1 ? -1 : xml.indexOf(">", start);
  if (end === -1) throw new XlsxError("damaged");
  return (
    xml.slice(start, end).match(/\sxmlns(?::[\w.-]+)?\s*=\s*(?:"[^"]*"|'[^']*')/g) ?? []
  ).join("");
}

/**
 * Calls `visit` with each element of the given name in turn, parsed on its own. The elements must
 * not nest in themselves, which rows and shared strings never do.
 */
function eachElement(
  xml: string,
  local: string,
  declared: string,
  visit: (element: XmlElement) => void,
): void {
  const opening = new RegExp(`<((?:[\\w.-]+:)?${local})(?=[\\s/>])`, "g");
  let match = opening.exec(xml);
  while (match) {
    const tagEnd = xml.indexOf(">", match.index);
    if (tagEnd === -1) throw new XlsxError("damaged");
    let end = tagEnd + 1;
    if (xml[tagEnd - 1] !== "/") {
      const close = `</${match[1]}>`;
      const at = xml.indexOf(close, tagEnd);
      if (at === -1) throw new XlsxError("damaged");
      end = at + close.length;
    }
    const parsed = parseXml(`<x${declared}>${xml.slice(match.index, end)}</x>`);
    const element = parsed.ok ? kids(parsed.root)[0] : undefined;
    if (!element) throw new XlsxError("damaged");
    visit(element);
    opening.lastIndex = end;
    match = opening.exec(xml);
  }
}

function readRich(element: XmlElement, theme: readonly string[]) {
  const runs = kids(element, "r");
  if (runs.length === 0) return { text: unescapeText(ownText(kid(element, "t"))) };
  const read = runs.map((run) => ({
    text: unescapeText(ownText(kid(run, "t"))),
    font: readFont(kid(run, "rPr"), theme),
  }));
  return { text: read.map((run) => run.text).join(""), runs: read };
}

/** A DOCTYPE could declare entities; parseXml refuses one, and so does the row-by-row reading. */
function refuseDoctype(xml: string): void {
  if (/<!DOCTYPE/i.test(xml.slice(0, 4096)) || xml.includes("<!ENTITY"))
    throw new XlsxError("damaged");
}

// ---- Workbook ---------------------------------------------------------------------------------

/** Reads the workbook itself: its sheets' names, its styles and its shared text. */
export function openWorkbook(part: PartReader): Workbook {
  const packageRels = parsePart(part, "_rels/.rels");
  const main = kids(packageRels, "Relationship").find((rel) =>
    (attr(rel, "Type") ?? "").endsWith("/officeDocument"),
  );
  const path = (attr(main, "Target") ?? "xl/workbook.xml").replace(/^\//, "");
  const root = parsePart(part, path);
  if (root?.local !== "workbook") throw new XlsxError("notExcel");
  const rels = relsOf(part, path);
  const byType = (type: string) => [...rels.values()].find((rel) => rel.type === type)?.target;
  const themePath = byType("theme");
  const theme = readTheme(themePath ? parsePart(part, themePath) : null);
  const stylesPath = byType("styles");
  const styles = readStyles(stylesPath ? parsePart(part, stylesPath) : null, theme);

  const strings: Workbook["strings"] = [];
  const stringsPath = byType("sharedStrings");
  const stringsXml = stringsPath ? part(stringsPath) : null;
  if (stringsXml !== null) {
    refuseDoctype(stringsXml);
    eachElement(stringsXml, "si", namespaces(stringsXml), (item) =>
      strings.push(readRich(item, theme)),
    );
  }

  const sheets: SheetInfo[] = [];
  for (const sheet of kids(kid(root, "sheets"), "sheet")) {
    // The relationship id is the one attribute with a namespace of its own.
    const id = Object.entries(sheet.nsAttrs).find(([key]) => /relationships\|id$/.test(key))?.[1];
    const rel = id === undefined ? undefined : rels.get(id);
    if (rel?.type !== "worksheet") continue;
    sheets.push({
      name: attr(sheet, "name") ?? `Sheet ${sheets.length + 1}`,
      path: rel.target,
      hidden: (attr(sheet, "state") ?? "visible") !== "visible",
    });
  }
  if (sheets.length === 0) throw new XlsxError("notExcel");
  return {
    sheets,
    styles,
    strings,
    theme,
    part,
    date1904: flag(attr(kid(root, "workbookPr"), "date1904")),
    names: kids(kid(root, "definedNames"), "definedName").map((name) => {
      const sheet = attr(name, "localSheetId");
      return {
        name: attr(name, "name") ?? "",
        sheet: sheet === null ? null : Number(sheet),
        value: ownText(name),
      };
    }),
  };
}

function readValue(
  cell: XmlElement,
  book: Workbook,
): Pick<SheetCell, "value" | "runs" | "unsaved"> {
  const type = attr(cell, "t") ?? "n";
  if (type === "inlineStr") {
    const inline = kid(cell, "is");
    if (!inline) return { value: null };
    const { text, runs } = readRich(inline, book.theme) as { text: string; runs?: TextRun[] };
    return runs ? { value: text, runs } : { value: text };
  }
  const saved = kid(cell, "v");
  const raw = ownText(saved);
  if (!saved || (raw === "" && type !== "str"))
    return kid(cell, "f") ? { value: null, unsaved: true } : { value: null };
  if (type === "s") {
    const shared = book.strings[Number(raw)];
    if (!shared) throw new XlsxError("damaged");
    return shared.runs ? { value: shared.text, runs: shared.runs } : { value: shared.text };
  }
  if (type === "str") return { value: unescapeText(raw) };
  if (type === "b") return { value: raw.trim() === "1" || raw.trim() === "true" };
  if (type === "e") return { value: { error: raw } };
  if (type === "d") {
    const time = Date.parse(/[zZ]$|[+-]\d\d:\d\d$/.test(raw) ? raw : `${raw}Z`);
    return { value: Number.isNaN(time) ? raw : (time - Date.UTC(1899, 11, 30)) / 86_400_000 };
  }
  const value = Number(raw);
  return { value: Number.isFinite(value) ? value : raw };
}

const points = (inches: string | null, fallback: number) =>
  Math.max(0, Math.min(10, numberOf(inches, fallback))) * 72;

function readSetup(root: XmlElement): PageSetup {
  const page = kid(root, "pageSetup");
  const margins = kid(root, "pageMargins");
  const print = kid(root, "printOptions");
  const headers = kid(root, "headerFooter");
  const fits = flag(attr(kid(kid(root, "sheetPr"), "pageSetUpPr"), "fitToPage"));
  return {
    paper: numberOf(attr(page, "paperSize"), 0),
    landscape: attr(page, "orientation") === "landscape",
    scale: Math.max(10, Math.min(400, numberOf(attr(page, "scale"), 100))) / 100,
    fit: fits
      ? {
          width: numberOf(attr(page, "fitToWidth"), 1),
          height: numberOf(attr(page, "fitToHeight"), 1),
        }
      : null,
    margins: {
      left: points(attr(margins, "left"), 0.7),
      right: points(attr(margins, "right"), 0.7),
      top: points(attr(margins, "top"), 0.75),
      bottom: points(attr(margins, "bottom"), 0.75),
      header: points(attr(margins, "header"), 0.3),
      footer: points(attr(margins, "footer"), 0.3),
    },
    gridLines: flag(attr(print, "gridLines")),
    centerHorizontally: flag(attr(print, "horizontalCentered")),
    header: ownText(kid(headers, "oddHeader")),
    footer: ownText(kid(headers, "oddFooter")),
    rowBreaks: kids(kid(root, "rowBreaks"), "brk")
      .map((entry) => numberOf(attr(entry, "id"), 0))
      .filter((id) => id > 0),
  };
}

const EMU = 12_700;

function readDrawing(book: Workbook, path: string, sheet: Sheet): void {
  const root = parsePart(book.part, path);
  const rels = relsOf(book.part, path);
  const corner = (element: XmlElement | null) => ({
    col: numberOf(ownText(kid(element, "col")), 0),
    colOffset: numberOf(ownText(kid(element, "colOff")), 0) / EMU,
    row: numberOf(ownText(kid(element, "row")), 0),
    rowOffset: numberOf(ownText(kid(element, "rowOff")), 0) / EMU,
  });
  for (const anchor of kids(root)) {
    // A drawing for newer Excel comes with an older one to fall back on.
    const holder = kid(kid(anchor, "AlternateContent"), "Fallback") ?? anchor;
    const picture = kid(holder, "pic");
    if (!picture) {
      const frame = kid(holder, "graphicFrame");
      const data = kid(kid(frame, "graphic"), "graphicData");
      if (frame && /chart/i.test(attr(data, "uri") ?? "")) sheet.skipped.charts++;
      else sheet.skipped.shapes++;
      continue;
    }
    const target = rels.get(attr(kid(kid(picture, "blipFill"), "blip"), "embed") ?? "");
    if (!target || sheet.pictures.length >= 500) {
      sheet.skipped.shapes++;
      continue;
    }
    const size = kid(anchor, "ext") ?? kid(kid(kid(picture, "spPr"), "xfrm"), "ext");
    const at = kid(anchor, "pos");
    sheet.pictures.push({
      path: target.target,
      from:
        anchor.local === "absoluteAnchor"
          ? {
              col: 0,
              row: 0,
              colOffset: numberOf(attr(at, "x"), 0) / EMU,
              rowOffset: numberOf(attr(at, "y"), 0) / EMU,
            }
          : corner(kid(anchor, "from")),
      to: anchor.local === "twoCellAnchor" ? corner(kid(anchor, "to")) : null,
      width: numberOf(attr(size, "cx"), 0) / EMU,
      height: numberOf(attr(size, "cy"), 0) / EMU,
    });
  }
}

/** The blocks of a defined name such as 'My sheet'!$A$1:$D$20,'My sheet'!$F$1:$G$9. */
function namedRanges(value: string): Range[] {
  const ranges: Range[] = [];
  for (const part of value.match(/(?:'(?:[^']|'')*'|[^,'])+/g) ?? []) {
    const range = parseRange(part.slice(part.lastIndexOf("!") + 1).trim());
    if (range) ranges.push(range);
  }
  return ranges;
}

/** Reads one sheet. `values` leaves out what only its look needs: tables, pictures, empty cells. */
export function readSheet(book: Workbook, index: number, values = false): Sheet {
  const info = book.sheets[index];
  const xml = info ? book.part(info.path) : null;
  if (!info || xml === null) throw new XlsxError("damaged");
  refuseDoctype(xml);
  // The rows are cut out and read one by one; the rest of the sheet is small enough to read whole.
  const open = /<(?:[\w.-]+:)?sheetData(?=[\s/>])[^>]*>/.exec(xml);
  let body = "";
  let frame = xml;
  if (open && !open[0].endsWith("/>")) {
    const from = open.index + open[0].length;
    const to = xml.indexOf("</", xml.lastIndexOf("sheetData>") - 12);
    const end = /<\/(?:[\w.-]+:)?sheetData>/.exec(xml.slice(Math.max(from, to - 40)));
    if (!end) throw new XlsxError("damaged");
    const close = Math.max(from, to - 40) + end.index;
    body = xml.slice(from, close);
    frame = xml.slice(0, from) + xml.slice(close);
  }
  const parsed = parseXml(frame);
  if (!parsed.ok) throw new XlsxError("damaged");
  const root = parsed.root;
  const format = kid(root, "sheetFormatPr");
  const sheet: Sheet = {
    name: info.name,
    rows: [],
    merges: kids(kid(root, "mergeCells"), "mergeCell")
      .map((merge) => parseRange(attr(merge, "ref") ?? ""))
      .filter((range) => range !== null),
    columns: kids(kid(root, "cols"), "col").map((col) => ({
      from: numberOf(attr(col, "min"), 1) - 1,
      to: numberOf(attr(col, "max"), 1) - 1,
      width: Math.max(0, Math.min(255, numberOf(attr(col, "width"), 8.43))),
      hidden: flag(attr(col, "hidden")),
      style: numberOf(attr(col, "style"), 0),
    })),
    defaultWidth: numberOf(
      attr(format, "defaultColWidth"),
      // Excel's own default: the digits and 5 pixels, rounded up to a multiple of 8 pixels.
      (Math.ceil((numberOf(attr(format, "baseColWidth"), 8) * 7 + 5) / 8) * 8) / 7,
    ),
    defaultHeight: Math.max(1, Math.min(409, numberOf(attr(format, "defaultRowHeight"), 15))),
    setup: readSetup(root),
    printArea: [],
    titleRows: null,
    tables: [],
    pictures: [],
    skipped: { charts: 0, shapes: 0, conditional: kid(root, "conditionalFormatting") !== null },
  };

  let cells = 0;
  let nextRow = 0;
  eachElement(body, "row", namespaces(xml), (element) => {
    const row = numberOf(attr(element, "r"), nextRow + 1) - 1;
    nextRow = row + 1;
    const height = attr(element, "ht");
    const read: SheetRow = {
      row,
      height: height === null ? null : Math.max(0, Math.min(409, numberOf(height, 15))),
      hidden: flag(attr(element, "hidden")),
      cells: [],
    };
    let nextCol = 0;
    for (const cell of kids(element, "c")) {
      const ref = parseRef(attr(cell, "r") ?? "");
      const col = ref ? ref.col : nextCol;
      nextCol = col + 1;
      const value = readValue(cell, book);
      const style = numberOf(attr(cell, "s"), 0);
      if (value.value === null && !value.unsaved && (values || style === 0)) continue;
      cells++;
      if (cells > MAX_SHEET_CELLS) throw new XlsxError("tooManyCells");
      read.cells.push({ col, style, ...value });
    }
    if (read.cells.length > 0 || read.height !== null || read.hidden) sheet.rows.push(read);
  });
  sheet.rows.sort((a, b) => a.row - b.row);
  if (values) return sheet;

  for (const name of book.names) {
    if (name.sheet !== index) continue;
    if (name.name === "_xlnm.Print_Area") sheet.printArea = namedRanges(name.value);
    if (name.name === "_xlnm.Print_Titles") {
      const rows = /\$(\d+):\$(\d+)/.exec(name.value);
      if (rows) sheet.titleRows = { from: Number(rows[1]) - 1, to: Number(rows[2]) - 1 };
    }
  }
  const rels = relsOf(book.part, info.path);
  for (const rel of rels.values()) {
    if (rel.type === "drawing") readDrawing(book, rel.target, sheet);
    if (rel.type !== "table") continue;
    const table = parsePart(book.part, rel.target);
    const look = kid(table, "tableStyleInfo");
    const range = parseRange(attr(table, "ref") ?? "");
    if (range)
      sheet.tables.push({
        range,
        style: attr(look, "name") ?? "",
        headerRow: numberOf(attr(table, "headerRowCount"), 1) > 0,
        totalsRow: numberOf(attr(table, "totalsRowCount"), 0) > 0,
        stripes: flag(attr(look, "showRowStripes")),
      });
  }
  return sheet;
}

/** A cell's value as Excel would show it. */
export function showValue(value: CellValue, format: string, options: FormatOptions): Formatted {
  if (value === null) return { text: "" };
  if (typeof value === "number") return formatNumber(value, format, options);
  if (typeof value === "boolean") return { text: value ? "TRUE" : "FALSE" };
  if (typeof value === "string") return formatText(value, format);
  return { text: value.error };
}

export { isDateFormat };
