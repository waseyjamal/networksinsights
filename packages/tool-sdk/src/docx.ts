// Reading a Word document (ADR 0087, ADR 0093): the parts of a .docx (WordprocessingML, ECMA-376)
// become a plain document model, with every style already resolved. Word to PDF Converter lays the
// model out, ATS Resume Checker reads its text, and Kruti Dev to Unicode Converter asks which font
// each run is really set in (`openStyles`, `eachRun`). Pure: it takes the parts' text and parses it
// with the SDK's XML reader, which refuses a DOCTYPE and so any entity expansion.

import { attribute, childElement, childElements, parseXml, type XmlElement } from "./xml";

export const W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const WP = "http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing";
const A = "http://schemas.openxmlformats.org/drawingml/2006/main";
const PKG_RELS = "http://schemas.openxmlformats.org/package/2006/relationships";
const MC = "http://schemas.openxmlformats.org/markup-compatibility/2006";
const VML = "urn:schemas-microsoft-com:vml";
const MATH = "http://schemas.openxmlformats.org/officeDocument/2006/math";
const REL_TYPE = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/";

// ---------------------------------------------------------------------------------------------
// The model

export interface RunStyle {
  bold: boolean;
  italic: boolean;
  underline: boolean;
  strike: boolean;
  /** "RRGGBB", or null for automatic (black). */
  color: string | null;
  /** A fill behind the text, "RRGGBB". */
  highlight: string | null;
  /** Points. */
  size: number;
  /** The font named in Word, such as "Calibri". */
  family: string;
  /**
   * Bold, italic and size for complex scripts such as Hindi, which Word keeps apart; null when
   * nothing in the document sets them, and then the plain ones apply.
   */
  csBold: boolean | null;
  csItalic: boolean | null;
  csSize: number | null;
  caps: boolean;
  vertAlign: "baseline" | "superscript" | "subscript";
  /** Where the words lead: "#…" is a place in the document, anything else an address (ADR 0094). */
  link?: string | undefined;
}

export type Inline =
  | { kind: "text"; text: string; style: RunStyle }
  | { kind: "tab"; style: RunStyle }
  | { kind: "break"; type: "line" | "page" }
  | { kind: "image"; target: string; width: number; height: number }
  | { kind: "field"; field: "page" | "pages"; style: RunStyle };

export type Align = "left" | "center" | "right" | "both";

export interface LineRule {
  rule: "auto" | "exact" | "atLeast";
  /** A multiple of single spacing for "auto", otherwise points. */
  value: number;
}

export interface ParagraphStyle {
  align: Align;
  /** Points. */
  indentLeft: number;
  indentRight: number;
  /** The first line's offset from indentLeft; negative is a hanging indent. */
  firstLine: number;
  spaceBefore: number;
  spaceAfter: number;
  line: LineRule;
  keepNext: boolean;
  pageBreakBefore: boolean;
  /** Tab stops, in points from the left margin. */
  tabs: number[];
  shading: string | null;
  contextualSpacing: boolean;
  /** Its shading also fills the space after a paragraph above with the same shading (ADR 0094). */
  joinShading?: boolean;
}

export interface Label {
  text: string;
  style: RunStyle;
  /** What follows the label: a tab to the text, a space, or nothing. */
  suffix: "tab" | "space" | "nothing";
}

export interface Paragraph {
  kind: "paragraph";
  inlines: Inline[];
  style: ParagraphStyle;
  styleId: string;
  /** The run style of the paragraph mark: an empty paragraph's height comes from it. */
  markStyle: RunStyle;
  label: Label | null;
  /** The places links can go to that start here (ADR 0094). */
  places?: readonly string[];
}

export interface Border {
  /** Points. */
  width: number;
  color: string;
}

export interface Edges<T> {
  top: T;
  left: T;
  bottom: T;
  right: T;
}

export interface Cell {
  blocks: Block[];
  span: number;
  merge: "none" | "restart" | "continue";
  shading: string | null;
  borders: Edges<Border | null>;
  margins: Edges<number>;
  vAlign: "top" | "center" | "bottom";
}

export interface Row {
  cells: Cell[];
  /** Points, with whether it is a minimum or exact. */
  height: { value: number; exact: boolean } | null;
  header: boolean;
}

export interface Table {
  kind: "table";
  /** Column widths, points. */
  columns: number[];
  rows: Row[];
  indent: number;
  align: "left" | "center" | "right";
}

export type Block = Paragraph | Table;

export interface PageSetup {
  width: number;
  height: number;
  margins: {
    top: number;
    right: number;
    bottom: number;
    left: number;
    header: number;
    footer: number;
  };
}

export interface Section {
  page: PageSetup;
  blocks: Block[];
  header: Block[] | null;
  footer: Block[] | null;
  firstHeader: Block[] | null;
  firstFooter: Block[] | null;
  /** True when the section starts on the same page as the one before. */
  continuous: boolean;
}

/** What the document holds that the PDF cannot show, counted. */
export interface Skipped {
  /** Text boxes, shapes, charts and diagrams. */
  shapes: number;
  equations: number;
  /** Pictures in a format the PDF cannot hold. */
  pictures: number;
}

export interface WordDocument {
  sections: Section[];
  /** Points between default tab stops. */
  defaultTab: number;
  title: string;
  skipped: Skipped;
  /** Every picture the document shows, by its path in the package. */
  images: string[];
}

// ---------------------------------------------------------------------------------------------
// Units and small readers

/** Twentieths of a point (twips) to points. */
const fromTwips = (value: number) => value / 20;
/** English Metric Units to points. */
const fromEmu = (value: number) => value / 12_700;

function numberOf(value: string | null): number | null {
  if (value === null) return null;
  const parsed = Number.parseFloat(value);
  return Number.isFinite(parsed) ? parsed : null;
}

const val = (el: XmlElement | null) => (el ? attribute(el, W, "val") : null);

/** An on/off property: present with no value, or "true", "1", "on". */
function onOff(el: XmlElement | null): boolean | null {
  if (!el) return null;
  const value = attribute(el, W, "val");
  if (value === null) return true;
  return !["false", "0", "off", "none"].includes(value);
}

const w = (el: XmlElement | null, local: string) => (el ? childElement(el, W, local) : null);

/** A colour as "RRGGBB", or null for "auto" or anything else. */
function colorOf(value: string | null): string | null {
  if (!value || !/^[0-9a-fA-F]{6}$/.test(value)) return null;
  return value.toUpperCase();
}

const HIGHLIGHTS: Record<string, string> = {
  yellow: "FFFF00",
  green: "00FF00",
  cyan: "00FFFF",
  magenta: "FF00FF",
  blue: "0000FF",
  red: "FF0000",
  darkBlue: "000080",
  darkCyan: "008080",
  darkGreen: "008000",
  darkMagenta: "800080",
  darkRed: "800000",
  darkYellow: "808000",
  darkGray: "808080",
  lightGray: "C0C0C0",
  black: "000000",
  white: "FFFFFF",
};

// ---------------------------------------------------------------------------------------------
// Properties as written: every field may be missing, so styles can be layered

export interface RunProps {
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strike?: boolean;
  color?: string | null;
  highlight?: string | null;
  size?: number;
  family?: string;
  csBold?: boolean;
  csItalic?: boolean;
  csSize?: number;
  caps?: boolean;
  vertAlign?: RunStyle["vertAlign"];
  hidden?: boolean;
  /** A character style named by the run. */
  styleId?: string;
}

export interface ParagraphProps {
  align?: Align;
  indentLeft?: number;
  indentRight?: number;
  firstLine?: number;
  spaceBefore?: number;
  spaceAfter?: number;
  line?: LineRule;
  keepNext?: boolean;
  pageBreakBefore?: boolean;
  tabs?: number[];
  shading?: string | null;
  contextualSpacing?: boolean;
  numId?: string;
  level?: number;
}

export interface Theme {
  major: string;
  minor: string;
}

function readRunProps(rPr: XmlElement | null, theme: Theme): RunProps {
  const props: RunProps = {};
  if (!rPr) return props;
  const set = <K extends keyof RunProps>(key: K, value: RunProps[K] | null) => {
    if (value !== null) props[key] = value as RunProps[K];
  };
  set("bold", onOff(w(rPr, "b")));
  set("italic", onOff(w(rPr, "i")));
  set("csBold", onOff(w(rPr, "bCs")));
  set("csItalic", onOff(w(rPr, "iCs")));
  const underline = w(rPr, "u");
  if (underline) props.underline = val(underline) !== "none";
  const strike = onOff(w(rPr, "strike")) ?? onOff(w(rPr, "dstrike"));
  set("strike", strike);
  set("caps", onOff(w(rPr, "caps")) ?? onOff(w(rPr, "smallCaps")));
  set("hidden", onOff(w(rPr, "vanish")));
  const color = w(rPr, "color");
  if (color) props.color = colorOf(val(color));
  const highlight = val(w(rPr, "highlight"));
  if (highlight) props.highlight = HIGHLIGHTS[highlight] ?? null;
  const shading = w(rPr, "shd");
  if (shading && !props.highlight) {
    const fill = colorOf(attribute(shading, W, "fill"));
    if (fill) props.highlight = fill;
  }
  const size = numberOf(val(w(rPr, "sz")));
  if (size !== null && size > 0) props.size = size / 2;
  const csSize = numberOf(val(w(rPr, "szCs")));
  if (csSize !== null && csSize > 0) props.csSize = csSize / 2;
  const fonts = w(rPr, "rFonts");
  if (fonts) {
    const family =
      attribute(fonts, W, "ascii") ??
      attribute(fonts, W, "hAnsi") ??
      themeFont(attribute(fonts, W, "asciiTheme") ?? attribute(fonts, W, "hAnsiTheme"), theme);
    if (family) props.family = family;
  }
  const vertAlign = val(w(rPr, "vertAlign"));
  if (vertAlign === "superscript" || vertAlign === "subscript") props.vertAlign = vertAlign;
  else if (vertAlign === "baseline") props.vertAlign = "baseline";
  const styleId = val(w(rPr, "rStyle"));
  if (styleId) props.styleId = styleId;
  return props;
}

function themeFont(name: string | null, theme: Theme): string | null {
  if (!name) return null;
  return name.startsWith("major") ? theme.major : theme.minor;
}

function readParagraphProps(pPr: XmlElement | null): ParagraphProps {
  const props: ParagraphProps = {};
  if (!pPr) return props;
  const jc = val(w(pPr, "jc"));
  if (jc) {
    props.align =
      jc === "center"
        ? "center"
        : jc === "right" || jc === "end"
          ? "right"
          : jc === "both" || jc === "distribute"
            ? "both"
            : "left";
  }
  const ind = w(pPr, "ind");
  if (ind) {
    const left = numberOf(attribute(ind, W, "left") ?? attribute(ind, W, "start"));
    const right = numberOf(attribute(ind, W, "right") ?? attribute(ind, W, "end"));
    const first = numberOf(attribute(ind, W, "firstLine"));
    const hanging = numberOf(attribute(ind, W, "hanging"));
    if (left !== null) props.indentLeft = fromTwips(left);
    if (right !== null) props.indentRight = fromTwips(right);
    if (hanging !== null) props.firstLine = -fromTwips(hanging);
    else if (first !== null) props.firstLine = fromTwips(first);
  }
  const spacing = w(pPr, "spacing");
  if (spacing) {
    const before = numberOf(attribute(spacing, W, "before"));
    const after = numberOf(attribute(spacing, W, "after"));
    // "Auto" spacing is the 14 points a web browser puts around a paragraph.
    const auto = (name: string) => ["1", "true", "on"].includes(attribute(spacing, W, name) ?? "");
    if (auto("beforeAutospacing")) props.spaceBefore = 14;
    else if (before !== null) props.spaceBefore = fromTwips(before);
    if (auto("afterAutospacing")) props.spaceAfter = 14;
    else if (after !== null) props.spaceAfter = fromTwips(after);
    const line = numberOf(attribute(spacing, W, "line"));
    if (line !== null && line > 0) {
      const rule = attribute(spacing, W, "lineRule");
      props.line =
        rule === "exact"
          ? { rule: "exact", value: fromTwips(line) }
          : rule === "atLeast"
            ? { rule: "atLeast", value: fromTwips(line) }
            : { rule: "auto", value: line / 240 };
    }
  }
  const keepNext = onOff(w(pPr, "keepNext"));
  if (keepNext !== null) props.keepNext = keepNext;
  const pageBreak = onOff(w(pPr, "pageBreakBefore"));
  if (pageBreak !== null) props.pageBreakBefore = pageBreak;
  const contextual = onOff(w(pPr, "contextualSpacing"));
  if (contextual !== null) props.contextualSpacing = contextual;
  const tabs = w(pPr, "tabs");
  if (tabs) {
    props.tabs = childElements(tabs, W, "tab")
      .filter((tab) => attribute(tab, W, "val") !== "clear")
      .map((tab) => fromTwips(numberOf(attribute(tab, W, "pos")) ?? 0))
      .filter((pos) => pos > 0)
      .sort((a, b) => a - b);
  }
  const shading = w(pPr, "shd");
  if (shading) props.shading = colorOf(attribute(shading, W, "fill"));
  const numPr = w(pPr, "numPr");
  if (numPr) {
    const numId = val(w(numPr, "numId"));
    const level = numberOf(val(w(numPr, "ilvl")));
    if (numId !== null) props.numId = numId;
    if (level !== null) props.level = Math.max(0, Math.min(8, Math.trunc(level)));
  }
  return props;
}

// ---------------------------------------------------------------------------------------------
// Styles

interface StyleDef {
  type: string;
  basedOn: string | null;
  paragraph: ParagraphProps;
  run: RunProps;
  tableBorders: TableBorders | null;
  cellMargins: Partial<Edges<number>> | null;
}

interface TableBorders extends Partial<Edges<Border | null>> {
  insideH?: Border | null;
  insideV?: Border | null;
}

export interface Styles {
  defaults: { paragraph: ParagraphProps; run: RunProps };
  byId: Map<string, StyleDef>;
  defaultParagraph: string | null;
  defaultTable: string | null;
  defaultCharacter: string | null;
}

function readBorder(el: XmlElement | null): Border | null | "unset" {
  if (!el) return "unset";
  const kind = attribute(el, W, "val");
  if (!kind || kind === "none" || kind === "nil") return null;
  const size = numberOf(attribute(el, W, "sz")) ?? 4;
  return { width: Math.max(0.25, size / 8), color: colorOf(attribute(el, W, "color")) ?? "000000" };
}

function readTableBorders(el: XmlElement | null): TableBorders | null {
  if (!el) return null;
  const borders: TableBorders = {};
  const sides: Array<[keyof TableBorders, string[]]> = [
    ["top", ["top"]],
    ["left", ["left", "start"]],
    ["bottom", ["bottom"]],
    ["right", ["right", "end"]],
    ["insideH", ["insideH"]],
    ["insideV", ["insideV"]],
  ];
  for (const [key, names] of sides) {
    for (const name of names) {
      const border = readBorder(w(el, name));
      if (border !== "unset") {
        borders[key] = border;
        break;
      }
    }
  }
  return borders;
}

function readMargins(el: XmlElement | null): Partial<Edges<number>> | null {
  if (!el) return null;
  const margins: Partial<Edges<number>> = {};
  const sides: Array<[keyof Edges<number>, string[]]> = [
    ["top", ["top"]],
    ["left", ["left", "start"]],
    ["bottom", ["bottom"]],
    ["right", ["right", "end"]],
  ];
  for (const [key, names] of sides) {
    for (const name of names) {
      const side = w(el, name);
      const width = side ? numberOf(attribute(side, W, "w")) : null;
      if (width !== null && attribute(side as XmlElement, W, "type") !== "pct") {
        margins[key] = fromTwips(width);
        break;
      }
    }
  }
  return margins;
}

export function readStyles(root: XmlElement | null, theme: Theme): Styles {
  const styles: Styles = {
    defaults: { paragraph: {}, run: {} },
    byId: new Map(),
    defaultParagraph: null,
    defaultTable: null,
    defaultCharacter: null,
  };
  if (!root) return styles;
  const docDefaults = w(root, "docDefaults");
  styles.defaults.run = readRunProps(w(w(docDefaults, "rPrDefault"), "rPr"), theme);
  styles.defaults.paragraph = readParagraphProps(w(w(docDefaults, "pPrDefault"), "pPr"));
  for (const style of childElements(root, W, "style")) {
    const id = attribute(style, W, "styleId");
    if (!id) continue;
    const type = attribute(style, W, "type") ?? "paragraph";
    const tblPr = w(style, "tblPr");
    styles.byId.set(id, {
      type,
      basedOn: val(w(style, "basedOn")),
      paragraph: readParagraphProps(w(style, "pPr")),
      run: readRunProps(w(style, "rPr"), theme),
      tableBorders: readTableBorders(w(tblPr, "tblBorders")),
      cellMargins: readMargins(w(tblPr, "tblCellMar")),
    });
    if (["1", "true", "on"].includes(attribute(style, W, "default") ?? "")) {
      if (type === "paragraph") styles.defaultParagraph = id;
      if (type === "table") styles.defaultTable = id;
      if (type === "character") styles.defaultCharacter = id;
    }
  }
  return styles;
}

/** A style and the styles it is based on, base first; a loop in basedOn stops the chain. */
function chain(styles: Styles, id: string | null): StyleDef[] {
  const found: StyleDef[] = [];
  const seen = new Set<string>();
  let current = id;
  while (current !== null && !seen.has(current) && found.length < 20) {
    seen.add(current);
    const style = styles.byId.get(current);
    if (!style) break;
    found.unshift(style);
    current = style.basedOn;
  }
  return found;
}

export function readTheme(root: XmlElement | null): Theme {
  const fallback = { major: "Calibri Light", minor: "Calibri" };
  if (!root) return fallback;
  const elements = childElement(root, A, "themeElements");
  const scheme = elements ? childElement(elements, A, "fontScheme") : null;
  const face = (which: string) => {
    const font = scheme ? childElement(scheme, A, which) : null;
    const latin = font ? childElement(font, A, "latin") : null;
    return latin ? attribute(latin, "", "typeface") : null;
  };
  return { major: face("majorFont") || fallback.major, minor: face("minorFont") || fallback.minor };
}

// ---------------------------------------------------------------------------------------------
// Numbering

interface Level {
  start: number;
  format: string;
  text: string;
  suffix: Label["suffix"];
  paragraph: ParagraphProps;
  run: RunProps;
}

export interface Numbering {
  /** numId → levels (with overrides applied), and the abstract list it counts in. */
  lists: Map<string, { abstract: string; levels: Level[] }>;
}

export function readNumbering(root: XmlElement | null, theme: Theme): Numbering {
  const lists = new Map<string, { abstract: string; levels: Level[] }>();
  if (!root) return { lists };
  const abstracts = new Map<string, Level[]>();
  const readLevels = (parent: XmlElement, into: Level[]) => {
    for (const lvl of childElements(parent, W, "lvl")) {
      const index = numberOf(attribute(lvl, W, "ilvl")) ?? 0;
      if (index < 0 || index > 8) continue;
      const suffix = val(w(lvl, "suff"));
      into[index] = {
        start: numberOf(val(w(lvl, "start"))) ?? 1,
        format: val(w(lvl, "numFmt")) ?? "decimal",
        text: val(w(lvl, "lvlText")) ?? "",
        suffix: suffix === "space" ? "space" : suffix === "nothing" ? "nothing" : "tab",
        paragraph: readParagraphProps(w(lvl, "pPr")),
        run: readRunProps(w(lvl, "rPr"), theme),
      };
    }
  };
  for (const abstract of childElements(root, W, "abstractNum")) {
    const id = attribute(abstract, W, "abstractNumId");
    if (id === null) continue;
    const levels: Level[] = [];
    readLevels(abstract, levels);
    abstracts.set(id, levels);
  }
  for (const num of childElements(root, W, "num")) {
    const id = attribute(num, W, "numId");
    const abstract = val(w(num, "abstractNumId"));
    if (id === null || abstract === null) continue;
    const levels = [...(abstracts.get(abstract) ?? [])];
    for (const override of childElements(num, W, "lvlOverride")) {
      const index = numberOf(attribute(override, W, "ilvl")) ?? -1;
      const base = levels[index];
      if (!base) continue;
      const replaced: Level[] = [];
      readLevels(override, replaced);
      const start = numberOf(val(w(override, "startOverride")));
      levels[index] = { ...(replaced[index] ?? base), ...(start !== null ? { start } : {}) };
    }
    lists.set(id, { abstract: `${abstract}:${id}`, levels });
  }
  return { lists };
}

const ROMAN: Array<[number, string]> = [
  [1000, "m"],
  [900, "cm"],
  [500, "d"],
  [400, "cd"],
  [100, "c"],
  [90, "xc"],
  [50, "l"],
  [40, "xl"],
  [10, "x"],
  [9, "ix"],
  [5, "v"],
  [4, "iv"],
  [1, "i"],
];

/** A list counter in one of Word's number formats. */
export function formatNumber(value: number, format: string): string {
  switch (format) {
    case "lowerLetter":
    case "upperLetter": {
      if (value < 1) return String(value);
      // Word repeats the letter past z: a … z, aa … zz, aaa …
      const letter = String.fromCharCode(97 + ((value - 1) % 26)).repeat(
        Math.floor((value - 1) / 26) + 1,
      );
      return format === "upperLetter" ? letter.toUpperCase() : letter;
    }
    case "lowerRoman":
    case "upperRoman": {
      if (value < 1 || value > 3999) return String(value);
      let left = value;
      let roman = "";
      for (const [amount, digits] of ROMAN) {
        while (left >= amount) {
          roman += digits;
          left -= amount;
        }
      }
      return format === "upperRoman" ? roman.toUpperCase() : roman;
    }
    case "decimalZero":
      return value < 10 ? `0${value}` : String(value);
    case "none":
      return "";
    default:
      return String(value);
  }
}

/**
 * The bullet a list shows. Word's bullets are often letters of the Symbol or Wingdings fonts at
 * private code points; these become the Unicode characters that look the same.
 */
export function bulletOf(text: string): string {
  const code = text.codePointAt(0) ?? 0x2022;
  if (code === 0xf0b7 || code === 0xf0b0 || code === 0xb7) return "•";
  if (code === 0xf0a7 || code === 0xf0a8 || code === 0xf06e) return "▪";
  if (code === 0xf0d8 || code === 0xf0e8 || code === 0xf0e0) return "•";
  if (code === 0xf0fc) return "•";
  if (text === "o") return "◦";
  if (code >= 0xf000 && code <= 0xf0ff) return "•";
  return text === "" ? "" : text;
}

// ---------------------------------------------------------------------------------------------
// The document

/** What reading needs besides the part itself. */
export interface Context {
  styles: Styles;
  numbering: Numbering;
  theme: Theme;
  /** Relationship id → package path, for the part being read. */
  rels: Map<string, string>;
  skipped: Skipped;
  images: Set<string>;
  /** List counters: abstract list → counters by level. */
  counters: Map<string, number[]>;
  /** The table style around the paragraph being read, if any. */
  tableStyle: string | null;
}

const BASE_RUN: RunStyle = {
  bold: false,
  italic: false,
  underline: false,
  strike: false,
  color: null,
  highlight: null,
  size: 10,
  family: "Times New Roman",
  csBold: null,
  csItalic: null,
  csSize: null,
  caps: false,
  vertAlign: "baseline",
};

const BASE_PARAGRAPH: ParagraphStyle = {
  align: "left",
  indentLeft: 0,
  indentRight: 0,
  firstLine: 0,
  spaceBefore: 0,
  spaceAfter: 0,
  line: { rule: "auto", value: 1 },
  keepNext: false,
  pageBreakBefore: false,
  tabs: [],
  shading: null,
  contextualSpacing: false,
};

function applyRun(style: RunStyle, props: RunProps): RunStyle {
  const next = { ...style };
  if (props.bold !== undefined) next.bold = props.bold;
  if (props.italic !== undefined) next.italic = props.italic;
  if (props.underline !== undefined) next.underline = props.underline;
  if (props.strike !== undefined) next.strike = props.strike;
  if (props.color !== undefined) next.color = props.color;
  if (props.highlight !== undefined) next.highlight = props.highlight;
  if (props.size !== undefined) next.size = props.size;
  if (props.family !== undefined) next.family = props.family;
  if (props.csBold !== undefined) next.csBold = props.csBold;
  if (props.csItalic !== undefined) next.csItalic = props.csItalic;
  if (props.csSize !== undefined) next.csSize = props.csSize;
  if (props.caps !== undefined) next.caps = props.caps;
  if (props.vertAlign !== undefined) next.vertAlign = props.vertAlign;
  return next;
}

function applyParagraph(style: ParagraphStyle, props: ParagraphProps): ParagraphStyle {
  const next = { ...style };
  if (props.align !== undefined) next.align = props.align;
  if (props.indentLeft !== undefined) next.indentLeft = props.indentLeft;
  if (props.indentRight !== undefined) next.indentRight = props.indentRight;
  if (props.firstLine !== undefined) next.firstLine = props.firstLine;
  if (props.spaceBefore !== undefined) next.spaceBefore = props.spaceBefore;
  if (props.spaceAfter !== undefined) next.spaceAfter = props.spaceAfter;
  if (props.line !== undefined) next.line = props.line;
  if (props.keepNext !== undefined) next.keepNext = props.keepNext;
  if (props.pageBreakBefore !== undefined) next.pageBreakBefore = props.pageBreakBefore;
  if (props.tabs !== undefined) next.tabs = props.tabs;
  if (props.shading !== undefined) next.shading = props.shading;
  if (props.contextualSpacing !== undefined) next.contextualSpacing = props.contextualSpacing;
  return next;
}

/** The paragraph's own style, its numbering and the run style its text starts from. */
function paragraphStyles(
  pPr: XmlElement | null,
  ctx: Context,
): {
  styleId: string;
  style: ParagraphStyle;
  run: RunStyle;
  markRun: RunStyle;
  numId: string | null;
  level: number;
} {
  const direct = readParagraphProps(pPr);
  const styleId = val(w(pPr, "pStyle")) ?? ctx.styles.defaultParagraph ?? "";
  const styleChain = chain(ctx.styles, styleId);
  const tableChain = ctx.tableStyle ? chain(ctx.styles, ctx.tableStyle) : [];
  // Word's order: document defaults, table style, numbering, paragraph style, direct formatting.
  let numId: string | null = null;
  let level = 0;
  for (const props of [...styleChain.map((s) => s.paragraph), direct]) {
    if (props.numId !== undefined) numId = props.numId;
    if (props.level !== undefined) level = props.level;
  }
  const list = numId !== null && numId !== "0" ? ctx.numbering.lists.get(numId) : null;
  const listLevel = list?.levels[level] ?? null;
  let style = applyParagraph(BASE_PARAGRAPH, ctx.styles.defaults.paragraph);
  for (const table of tableChain) style = applyParagraph(style, table.paragraph);
  if (listLevel) style = applyParagraph(style, listLevel.paragraph);
  for (const def of styleChain) style = applyParagraph(style, def.paragraph);
  style = applyParagraph(style, direct);
  // Indents written on the paragraph itself win; else a list level's indents beat the style's.
  if (listLevel && direct.indentLeft === undefined && listLevel.paragraph.indentLeft !== undefined)
    style.indentLeft = listLevel.paragraph.indentLeft;
  if (listLevel && direct.firstLine === undefined && listLevel.paragraph.firstLine !== undefined)
    style.firstLine = listLevel.paragraph.firstLine;

  let run = applyRun(BASE_RUN, ctx.styles.defaults.run);
  for (const table of tableChain) run = applyRun(run, table.run);
  for (const def of styleChain) run = applyRun(run, def.run);
  const markRun = applyRun(run, readRunProps(w(pPr, "rPr"), ctx.theme));
  return { styleId, style, run, markRun, numId: list ? numId : null, level };
}

function runStyleOf(
  base: RunStyle,
  rPr: XmlElement | null,
  ctx: Context,
): { style: RunStyle; hidden: boolean } {
  const direct = readRunProps(rPr, ctx.theme);
  let style = base;
  const characterStyle = direct.styleId ?? null;
  if (characterStyle)
    for (const def of chain(ctx.styles, characterStyle)) style = applyRun(style, def.run);
  style = applyRun(style, direct);
  return { style, hidden: direct.hidden === true };
}

function labelFor(numId: string, level: number, run: RunStyle, ctx: Context): Label | null {
  const list = ctx.numbering.lists.get(numId);
  const def = list?.levels[level];
  if (!list || !def) return null;
  const counters = ctx.counters.get(list.abstract) ?? [];
  for (let index = 0; index <= level; index++) {
    if (counters[index] === undefined) counters[index] = (list.levels[index]?.start ?? 1) - 1;
  }
  counters[level] = (counters[level] ?? def.start - 1) + 1;
  // A deeper level starts again after a shallower one counts on.
  counters.length = level + 1;
  ctx.counters.set(list.abstract, counters);
  const style = applyRun(run, { ...def.run, underline: false });
  let text: string;
  if (def.format === "bullet") {
    text = bulletOf(def.text);
    // Bullets drawn from symbol fonts are shown in the body font, not the symbol font.
    style.family = run.family;
  } else {
    text = def.text.replace(/%([1-9])/g, (_, digit: string) => {
      const index = Number(digit) - 1;
      const levelDef = list.levels[index];
      return formatNumber(counters[index] ?? levelDef?.start ?? 1, levelDef?.format ?? "decimal");
    });
  }
  if (text === "") return null;
  return { text, style, suffix: def.suffix };
}

interface FieldState {
  instruction: string;
  /** True once the field's result begins. */
  result: boolean;
  /** True when its result is replaced by a page number. */
  replaced: boolean;
}

function fieldKind(instruction: string): "page" | "pages" | null {
  const word = instruction.trim().split(/\s+/)[0]?.toUpperCase();
  if (word === "PAGE") return "page";
  if (word === "NUMPAGES" || word === "SECTIONPAGES") return "pages";
  return null;
}

function readImage(drawing: XmlElement, ctx: Context): Inline | null {
  const frame = childElement(drawing, WP, "inline") ?? childElement(drawing, WP, "anchor");
  if (!frame) return null;
  const extent = childElement(frame, WP, "extent");
  const width = fromEmu(numberOf(extent ? attribute(extent, "", "cx") : null) ?? 0);
  const height = fromEmu(numberOf(extent ? attribute(extent, "", "cy") : null) ?? 0);
  const blip = findDeep(frame, A, "blip");
  const id = blip ? attribute(blip, R, "embed") : null;
  const target = id ? ctx.rels.get(id) : null;
  if (!target || width <= 0 || height <= 0) {
    ctx.skipped.shapes++;
    return null;
  }
  ctx.images.add(target);
  return { kind: "image", target, width, height };
}

function readVmlImage(pict: XmlElement, ctx: Context): Inline | null {
  const shape = findDeep(pict, VML, "shape");
  const data = findDeep(pict, VML, "imagedata");
  const id = data ? attribute(data, R, "id") : null;
  const target = id ? ctx.rels.get(id) : null;
  if (!shape || !target) {
    ctx.skipped.shapes++;
    return null;
  }
  // The size is in the shape's CSS-like style: "width:120pt;height:80pt".
  const css = attribute(shape, "", "style") ?? "";
  const length = (name: string) => {
    const match = new RegExp(`${name}:\\s*([\\d.]+)(pt|in|px|cm|mm)?`).exec(css);
    if (!match) return 0;
    const value = Number(match[1]);
    const unit = match[2] ?? "px";
    return unit === "in"
      ? value * 72
      : unit === "cm"
        ? (value * 72) / 2.54
        : unit === "mm"
          ? (value * 72) / 25.4
          : unit === "pt"
            ? value
            : value * 0.75;
  };
  const width = length("width");
  const height = length("height");
  if (width <= 0 || height <= 0) {
    ctx.skipped.shapes++;
    return null;
  }
  ctx.images.add(target);
  return { kind: "image", target, width, height };
}

function findDeep(el: XmlElement, ns: string, local: string): XmlElement | null {
  for (const child of el.children) {
    if (typeof child === "string") continue;
    if (child.ns === ns && child.local === local) return child;
    const found = findDeep(child, ns, local);
    if (found) return found;
  }
  return null;
}

/** The inlines of a paragraph, from its runs, hyperlinks, fields, insertions and content controls. */
function readInlines(paragraph: XmlElement, base: RunStyle, ctx: Context): Inline[] {
  const inlines: Inline[] = [];
  const fields: FieldState[] = [];
  const skipping = () =>
    fields.some((field) => field.replaced && field.result) || fields.some((field) => !field.result);

  const addText = (text: string, style: RunStyle) => {
    if (text === "") return;
    const last = inlines.at(-1);
    if (last?.kind === "text" && last.style === style) last.text += text;
    else inlines.push({ kind: "text", text, style });
  };

  const readRun = (run: XmlElement) => {
    const { style, hidden } = runStyleOf(base, w(run, "rPr"), ctx);
    for (const child of run.children) {
      if (typeof child === "string") continue;
      if (child.ns === MC && child.local === "AlternateContent") {
        const choice = childElement(child, MC, "Choice");
        const fallback = childElement(child, MC, "Fallback");
        const drawing = (choice && findDeep(choice, W, "drawing")) ?? null;
        const image = drawing ? readImage(drawing, ctx) : null;
        if (image) inlines.push(image);
        else if (!drawing && fallback) {
          const pict = findDeep(fallback, W, "pict");
          const vml = pict ? readVmlImage(pict, ctx) : null;
          if (vml) inlines.push(vml);
        }
        continue;
      }
      if (child.ns !== W) continue;
      switch (child.local) {
        case "fldChar": {
          const type = attribute(child, W, "fldCharType");
          if (type === "begin") fields.push({ instruction: "", result: false, replaced: false });
          else if (type === "separate") {
            const field = fields.at(-1);
            if (field) {
              field.result = true;
              const kind = fieldKind(field.instruction);
              if (kind && !skipping()) {
                inlines.push({ kind: "field", field: kind, style });
                field.replaced = true;
              }
            }
          } else if (type === "end") {
            const field = fields.pop();
            // A field with no result part: a page number field still shows its number.
            if (field && !field.result) {
              const kind = fieldKind(field.instruction);
              if (kind && !skipping()) inlines.push({ kind: "field", field: kind, style });
            }
          }
          break;
        }
        case "instrText": {
          const field = fields.at(-1);
          if (field && !field.result) field.instruction += textOf(child);
          break;
        }
        default: {
          if (skipping() || hidden) break;
          if (child.local === "t") addText(textOf(child), style);
          else if (child.local === "tab") inlines.push({ kind: "tab", style });
          else if (child.local === "br") {
            const type = attribute(child, W, "type");
            inlines.push({ kind: "break", type: type === "page" ? "page" : "line" });
          } else if (child.local === "cr") inlines.push({ kind: "break", type: "line" });
          else if (child.local === "noBreakHyphen") addText("\u2011", style);
          else if (child.local === "sym") {
            const code = Number.parseInt(attribute(child, W, "char") ?? "", 16);
            if (Number.isFinite(code)) addText(bulletOf(String.fromCodePoint(code)), style);
          } else if (child.local === "drawing") {
            const image = readImage(child, ctx);
            if (image) inlines.push(image);
          } else if (child.local === "pict") {
            const image = readVmlImage(child, ctx);
            if (image) inlines.push(image);
          } else if (child.local === "object") {
            ctx.skipped.shapes++;
          }
        }
      }
    }
  };

  const walk = (el: XmlElement) => {
    for (const child of el.children) {
      if (typeof child === "string") continue;
      if (child.ns === MATH) {
        ctx.skipped.equations++;
        continue;
      }
      if (child.ns !== W) continue;
      switch (child.local) {
        case "r":
          readRun(child);
          break;
        case "hyperlink":
        case "smartTag":
        case "customXml":
        case "ins":
        case "moveTo":
        case "dir":
        case "bdo":
          walk(child);
          break;
        case "sdt": {
          const content = w(child, "sdtContent");
          if (content) walk(content);
          break;
        }
        case "fldSimple": {
          const kind = fieldKind(attribute(child, W, "instr") ?? "");
          if (kind) {
            const run = findDeep(child, W, "r");
            inlines.push({
              kind: "field",
              field: kind,
              style: runStyleOf(base, run ? w(run, "rPr") : null, ctx).style,
            });
          } else walk(child);
          break;
        }
        default:
          break;
      }
    }
  };
  walk(paragraph);
  return inlines;
}

function textOf(el: XmlElement): string {
  return el.children.filter((child): child is string => typeof child === "string").join("");
}

function readParagraph(el: XmlElement, ctx: Context): Paragraph {
  const pPr = w(el, "pPr");
  const { styleId, style, run, markRun, numId, level } = paragraphStyles(pPr, ctx);
  const inlines = readInlines(el, run, ctx);
  const label = numId !== null ? labelFor(numId, level, markRun, ctx) : null;
  return { kind: "paragraph", inlines, style, styleId, markStyle: markRun, label };
}

function readTable(el: XmlElement, ctx: Context): Table {
  const tblPr = w(el, "tblPr");
  const styleId = val(w(tblPr, "tblStyle")) ?? ctx.styles.defaultTable;
  const styleChain = styleId ? chain(ctx.styles, styleId) : [];
  let borders: TableBorders = {};
  let margins: Edges<number> = { top: 0, left: 5.4, bottom: 0, right: 5.4 };
  for (const def of styleChain) {
    if (def.tableBorders) borders = { ...borders, ...def.tableBorders };
    if (def.cellMargins) margins = { ...margins, ...def.cellMargins };
  }
  const own = readTableBorders(w(tblPr, "tblBorders"));
  if (own) borders = { ...borders, ...own };
  const ownMargins = readMargins(w(tblPr, "tblCellMar"));
  if (ownMargins) margins = { ...margins, ...ownMargins };
  const indent = fromTwips(numberOf(attribute(w(tblPr, "tblInd") ?? el, W, "w")) ?? 0);
  const jc = val(w(tblPr, "jc"));
  const align = jc === "center" ? "center" : jc === "right" || jc === "end" ? "right" : "left";
  const grid = w(el, "tblGrid");
  const columns = grid
    ? childElements(grid, W, "gridCol").map((col) =>
        fromTwips(numberOf(attribute(col, W, "w")) ?? 0),
      )
    : [];

  const inner: Context = { ...ctx, tableStyle: styleId };
  const rowElements = childElements(el, W, "tr");
  const rows: Row[] = rowElements.map((tr, rowIndex) => {
    const trPr = w(tr, "trPr");
    const heightEl = w(trPr, "trHeight");
    const heightValue = heightEl ? numberOf(attribute(heightEl, W, "val")) : null;
    const height =
      heightValue !== null && heightValue > 0
        ? {
            value: fromTwips(heightValue),
            exact: attribute(heightEl as XmlElement, W, "hRule") === "exact",
          }
        : null;
    const cellElements = [
      ...childElements(tr, W, "tc"),
      ...childElements(tr, W, "sdt").flatMap((sdt) => {
        const content = w(sdt, "sdtContent");
        return content ? childElements(content, W, "tc") : [];
      }),
    ];
    const lastRow = rowIndex === rowElements.length - 1;
    const cells: Cell[] = [];
    let column = 0;
    for (const tc of cellElements) {
      const tcPr = w(tc, "tcPr");
      const span = Math.max(1, Math.trunc(numberOf(val(w(tcPr, "gridSpan"))) ?? 1));
      const mergeEl = w(tcPr, "vMerge");
      const merge = mergeEl
        ? attribute(mergeEl, W, "val") === "restart"
          ? "restart"
          : "continue"
        : "none";
      const lastColumn = column + span >= Math.max(columns.length, 1);
      const pick = (
        outer: Border | null | undefined,
        insideBorder: Border | null | undefined,
        isEdge: boolean,
      ) => (isEdge ? outer : insideBorder) ?? null;
      const cellBorders = readTableBorders(w(tcPr, "tcBorders")) ?? {};
      const resolved: Edges<Border | null> = {
        top:
          cellBorders.top !== undefined
            ? cellBorders.top
            : pick(borders.top, borders.insideH, rowIndex === 0),
        bottom:
          cellBorders.bottom !== undefined
            ? cellBorders.bottom
            : pick(borders.bottom, borders.insideH, lastRow),
        left:
          cellBorders.left !== undefined
            ? cellBorders.left
            : pick(borders.left, borders.insideV, column === 0),
        right:
          cellBorders.right !== undefined
            ? cellBorders.right
            : pick(borders.right, borders.insideV, lastColumn),
      };
      const shadingEl = w(tcPr, "shd");
      const vAlign = val(w(tcPr, "vAlign"));
      const cellMargins = { ...margins, ...(readMargins(w(tcPr, "tcMar")) ?? {}) };
      cells.push({
        blocks: merge === "continue" ? [] : readBlocks(tc, inner),
        span,
        merge,
        shading: shadingEl ? colorOf(attribute(shadingEl, W, "fill")) : null,
        borders: resolved,
        margins: cellMargins,
        vAlign: vAlign === "center" ? "center" : vAlign === "bottom" ? "bottom" : "top",
      });
      column += span;
    }
    return { cells, height, header: onOff(w(trPr, "tblHeader")) === true };
  });
  return { kind: "table", columns, rows, indent, align };
}

/** The blocks of a body, a table cell, a header or a footer. */
export function readBlocks(
  el: XmlElement,
  ctx: Context,
  onSection?: (sectPr: XmlElement, blocks: Block[]) => Block[],
): Block[] {
  let blocks: Block[] = [];
  const walk = (parent: XmlElement) => {
    for (const child of parent.children) {
      if (typeof child === "string" || child.ns !== W) continue;
      if (child.local === "p") {
        blocks.push(readParagraph(child, ctx));
        const sectPr = w(w(child, "pPr"), "sectPr");
        if (sectPr && onSection) blocks = onSection(sectPr, blocks);
      } else if (child.local === "tbl") blocks.push(readTable(child, ctx));
      else if (child.local === "sdt") {
        const content = w(child, "sdtContent");
        if (content) walk(content);
      } else if (child.local === "customXml" || child.local === "ins") walk(child);
    }
  };
  walk(el);
  return blocks;
}

// ---------------------------------------------------------------------------------------------
// The package

/** The relationships of a part: id → package path, resolved against the part's folder. */
export function readRels(
  text: string | null,
  partPath: string,
): Map<string, { type: string; target: string }> {
  const rels = new Map<string, { type: string; target: string }>();
  if (!text) return rels;
  const parsed = parseXml(text);
  if (!parsed.ok) return rels;
  const folder = partPath.includes("/") ? partPath.slice(0, partPath.lastIndexOf("/") + 1) : "";
  for (const rel of childElements(parsed.root, PKG_RELS, "Relationship")) {
    const id = attribute(rel, "", "Id");
    const target = attribute(rel, "", "Target");
    if (!id || !target || attribute(rel, "", "TargetMode") === "External") continue;
    rels.set(id, { type: attribute(rel, "", "Type") ?? "", target: resolvePath(folder, target) });
  }
  return rels;
}

/** "word/" + "../media/a.png" → "media/a.png"; a leading "/" is from the package root. */
export function resolvePath(folder: string, target: string): string {
  const parts = (target.startsWith("/") ? target.slice(1) : folder + target).split("/");
  const out: string[] = [];
  for (const part of parts) {
    if (part === "..") out.pop();
    else if (part !== "." && part !== "") out.push(part);
  }
  return out.join("/");
}

/** The rels file next to a part: "word/document.xml" → "word/_rels/document.xml.rels". */
export function relsPathOf(partPath: string): string {
  const slash = partPath.lastIndexOf("/");
  return `${partPath.slice(0, slash + 1)}_rels/${partPath.slice(slash + 1)}.rels`;
}

/** The path of the main document part, from the package's own relationships. */
export function mainPartPath(packageRels: string | null): string {
  for (const rel of readRels(packageRels, "").values()) {
    if (rel.type.endsWith("/officeDocument")) return rel.target;
  }
  return "word/document.xml";
}

export type ReadResult =
  | { ok: true; document: WordDocument }
  | { ok: false; problem: "notWord" | "damaged" };

function parsed(text: string | null): XmlElement | null | "bad" {
  if (text === null) return null;
  const result = parseXml(text);
  return result.ok ? result.root : "bad";
}

/** Reads a whole .docx from its parts' text. `part` gives a part's text, or null if it is absent. */
export function readDocument(part: (path: string) => string | null, fileTitle: string): ReadResult {
  const mainPath = mainPartPath(part("_rels/.rels"));
  const main = parsed(part(mainPath));
  if (main === null) return { ok: false, problem: "notWord" };
  if (main === "bad" || main.ns !== W || main.local !== "document") {
    return { ok: false, problem: main === "bad" ? "damaged" : "notWord" };
  }
  const body = w(main, "body");
  if (!body) return { ok: false, problem: "damaged" };

  const mainRels = readRels(part(relsPathOf(mainPath)), mainPath);
  const targetOf = (kind: string) =>
    [...mainRels.values()].find((rel) => rel.type === REL_TYPE + kind)?.target ?? null;
  const optional = (path: string | null) => {
    const root = path ? parsed(part(path)) : null;
    return root === "bad" ? null : root;
  };
  const theme = readTheme(optional(targetOf("theme")));
  const styles = readStyles(optional(targetOf("styles")), theme);
  const numbering = readNumbering(optional(targetOf("numbering")), theme);
  const skipped: Skipped = { shapes: 0, equations: 0, pictures: 0 };
  const images = new Set<string>();
  const idMap = (rels: Map<string, { type: string; target: string }>) =>
    new Map([...rels].map(([id, rel]) => [id, rel.target]));
  const ctx: Context = {
    styles,
    numbering,
    theme,
    rels: idMap(mainRels),
    skipped,
    images,
    counters: new Map(),
    tableStyle: null,
  };

  const headerFooter = (
    sectPr: XmlElement,
    local: "headerReference" | "footerReference",
    type: string,
  ) => {
    const ref = childElements(sectPr, W, local).find(
      (el) => (attribute(el, W, "type") ?? "default") === type,
    );
    const id = ref ? attribute(ref, R, "id") : null;
    const target = id ? mainRels.get(id)?.target : null;
    if (!target) return "inherit" as const;
    const root = optional(target);
    if (!root) return null;
    const rels = idMap(readRels(part(relsPathOf(target)), target));
    return readBlocks(root, { ...ctx, rels, counters: new Map() });
  };

  const sections: Section[] = [];
  let previous: Section | null = null;
  const makeSection = (sectPr: XmlElement | null, blocks: Block[]): Section => {
    const size = w(sectPr, "pgSz");
    const margin = w(sectPr, "pgMar");
    const twips = (el: XmlElement | null, name: string, fallback: number) => {
      const value = el ? numberOf(attribute(el, W, name)) : null;
      return value !== null ? fromTwips(value) : fallback;
    };
    let width = twips(size, "w", 612);
    let height = twips(size, "h", 792);
    if (width < 72 || width > 14_400) width = 612;
    if (height < 72 || height > 14_400) height = 792;
    const page: PageSetup = {
      width,
      height,
      margins: {
        top: Math.abs(twips(margin, "top", 72)),
        right: twips(margin, "right", 72),
        bottom: Math.abs(twips(margin, "bottom", 72)),
        left: twips(margin, "left", 72),
        header: twips(margin, "header", 36),
        footer: twips(margin, "footer", 36),
      },
    };
    const titlePage = sectPr ? onOff(w(sectPr, "titlePg")) === true : false;
    const inherit = <T>(value: T | "inherit", from: T | null): T | null =>
      value === "inherit" ? from : value;
    const header = sectPr
      ? inherit(headerFooter(sectPr, "headerReference", "default"), previous?.header ?? null)
      : null;
    const footer = sectPr
      ? inherit(headerFooter(sectPr, "footerReference", "default"), previous?.footer ?? null)
      : null;
    const firstHeader =
      titlePage && sectPr
        ? (inherit(headerFooter(sectPr, "headerReference", "first"), null) ?? [])
        : null;
    const firstFooter =
      titlePage && sectPr
        ? (inherit(headerFooter(sectPr, "footerReference", "first"), null) ?? [])
        : null;
    const type = val(w(sectPr, "type"));
    const section: Section = {
      page,
      blocks,
      header,
      footer,
      firstHeader,
      firstFooter,
      continuous: type === "continuous" && sections.length > 0,
    };
    previous = section;
    return section;
  };

  const lastBlocks = readBlocks(body, ctx, (sectPr, blocks) => {
    sections.push(makeSection(sectPr, blocks));
    return [];
  });
  sections.push(makeSection(w(body, "sectPr"), lastBlocks));

  const settings = optional(targetOf("settings"));
  const tabStop = settings ? numberOf(val(w(settings, "defaultTabStop"))) : null;
  const defaultTab = tabStop !== null && tabStop >= 36 ? fromTwips(tabStop) : 36;
  const core = optional("docProps/core.xml");
  const titleEl = core ? findDeep(core, "http://purl.org/dc/elements/1.1/", "title") : null;
  const title = (titleEl ? textOf(titleEl).trim() : "") || fileTitle;
  return { ok: true, document: { sections, defaultTab, title, skipped, images: [...images] } };
}

// ---------------------------------------------------------------------------------------------
// Runs, for a tool that changes a document instead of drawing it

/** What `eachRun` needs to resolve styles, and the path of the main part. Null: not a Word file. */
export function openStyles(
  part: (path: string) => string | null,
): { mainPath: string; context: Context } | null {
  const mainPath = mainPartPath(part("_rels/.rels"));
  const mainRels = readRels(part(relsPathOf(mainPath)), mainPath);
  const optional = (kind: string) => {
    const target = [...mainRels.values()].find((rel) => rel.type === REL_TYPE + kind)?.target;
    const root = target ? parsed(part(target)) : null;
    return root === "bad" ? null : root;
  };
  const main = parsed(part(mainPath));
  if (main === null || main === "bad" || main.ns !== W || main.local !== "document") return null;
  const theme = readTheme(optional("theme"));
  return {
    mainPath,
    context: {
      theme,
      styles: readStyles(optional("styles"), theme),
      numbering: { lists: new Map() },
      rels: new Map(),
      skipped: { shapes: 0, equations: 0, pictures: 0 },
      images: new Set(),
      counters: new Map(),
      tableStyle: null,
    },
  };
}

/**
 * Every run of a part (a body, header, footer, note or comment) in document order, with the style it
 * is really shown in and the paragraph it belongs to, inside tables and text boxes too.
 */
export function eachRun(
  root: XmlElement,
  context: Context,
  visit: (run: XmlElement, style: RunStyle, paragraph: XmlElement) => void,
): void {
  const walk = (
    el: XmlElement,
    ctx: Context,
    paragraph: { element: XmlElement; base: RunStyle } | null,
  ) => {
    let around = paragraph;
    let inner = ctx;
    if (el.ns === W && el.local === "p") {
      around = { element: el, base: paragraphStyles(w(el, "pPr"), ctx).run };
    } else if (el.ns === W && el.local === "tbl") {
      const tableStyle = val(w(w(el, "tblPr"), "tblStyle")) ?? ctx.styles.defaultTable;
      inner = { ...ctx, tableStyle };
    } else if (el.ns === W && el.local === "r" && around) {
      visit(el, runStyleOf(around.base, w(el, "rPr"), ctx).style, around.element);
    }
    for (const child of el.children) if (typeof child !== "string") walk(child, inner, around);
  };
  walk(root, context, null);
}
