// Kruti Dev text inside a Word file (ADR 0093). Only the words set in the chosen fonts change, and
// their run's font; every other byte of every part stays as it was. The parts are read as a tree, to
// know which font each word is really shown in, and then changed in place by position, never written
// out again from the tree. Pure.

import {
  eachRun,
  openStyles,
  type RunStyle,
  readRels,
  relsPathOf,
  W,
} from "@networksinsights/tool-sdk/docx";
import { escapeXml, parseXml, textContent, type XmlElement } from "@networksinsights/tool-sdk/xml";
import { toUnicode } from "./convert";

export type PartReader = (path: string) => string | null;

export interface FontUse {
  font: string;
  /** Characters set in it, white space left out. */
  characters: number;
  /** Named Kruti Dev, so chosen from the start. */
  kruti: boolean;
  /** Its first words, as stored. */
  sample: string;
}

export type ScanResult =
  | { ok: true; fonts: FontUse[]; paths: string[] }
  | { ok: false; problem: "notWord" | "damaged" };

export interface ConvertOptions {
  /** Fonts to convert, in lower case. */
  fonts: ReadonlySet<string>;
  /** The Unicode font the converted text is set in. */
  font: string;
  hindiDigits: boolean;
}

/** Kruti Dev 010, "KrutiDev010", "Kruti Dev 040 Wide". */
export const isKrutiName = (font: string) => /^kruti\s*dev/i.test(font.trim());

/** The parts with a document's words: its body, headers, footers, notes and comments. */
function textParts(part: PartReader, mainPath: string): string[] {
  const paths = [mainPath];
  for (const { type, target } of readRels(part(relsPathOf(mainPath)), mainPath).values())
    if (/\/(?:header|footer|footnotes|endnotes|comments)$/.test(type) && !paths.includes(target))
      paths.push(target);
  return paths;
}

const child = (el: XmlElement, local: string) =>
  el.children.find(
    (node): node is XmlElement => typeof node !== "string" && node.ns === W && node.local === local,
  );

/** Text a symbol font put in the private area (U+F020 to U+F0FF), as the characters it stands for. */
function fromPrivate(text: string): string {
  const extra = "€\u0081‚ƒ„…†‡ˆ‰Š‹Œ\u008dŽ\u008f\u0090‘’“”•–—˜™š›œ\u009džŸ";
  return text.replace(/[\uf020-\uf0ff]/g, (char) => {
    const code = char.charCodeAt(0) - 0xf000;
    return code >= 0x80 && code < 0xa0 ? (extra[code - 0x80] ?? char) : String.fromCharCode(code);
  });
}

/** Which fonts a document's words are set in, most used first. */
export function scanFonts(part: PartReader): ScanResult {
  const opened = openStyles(part);
  if (!opened) return { ok: false, problem: "notWord" };
  const found = new Map<string, FontUse>();
  const paths = textParts(part, opened.mainPath);
  for (const path of paths) {
    const text = part(path);
    if (text === null) continue;
    const parsed = parseXml(text);
    if (!parsed.ok) return { ok: false, problem: "damaged" };
    eachRun(parsed.root, opened.context, (run, style) => {
      for (const node of run.children) {
        if (typeof node === "string" || node.ns !== W || node.local !== "t") continue;
        const words = fromPrivate(textContent(node));
        const characters = words.replace(/\s/g, "").length;
        if (characters === 0) continue;
        const key = style.family.toLowerCase();
        const use = found.get(key) ?? {
          font: style.family,
          characters: 0,
          kruti: isKrutiName(style.family),
          sample: "",
        };
        use.characters += characters;
        if (use.sample.length < 40) use.sample = `${use.sample}${words}`.slice(0, 60);
        found.set(key, use);
      }
    });
  }
  const fonts = [...found.values()].sort((a, b) => b.characters - a.characters);
  return { ok: true, fonts, paths };
}

/** Where an element lies in the raw text: its start tag, and its end tag (the same when empty). */
interface Place {
  start: number;
  /** Just after the start tag. */
  inner: number;
  /** Where the end tag begins. */
  close: number;
  end: number;
}

const TAG =
  /<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!\[CDATA\[[\s\S]*?\]\]>|<(\/?)[^\s<>/!?](?:"[^"]*"|'[^']*'|[^"'<>])*>/g;

/** The places of the wanted elements. The n-th start tag of the text is the n-th of the tree. */
function findPlaces(xml: string, root: XmlElement, wanted: ReadonlySet<XmlElement>) {
  const order = new Map<number, XmlElement>();
  let count = 0;
  const number = (el: XmlElement) => {
    if (wanted.has(el)) order.set(count, el);
    count++;
    for (const node of el.children) if (typeof node !== "string") number(node);
  };
  number(root);
  const places = new Map<XmlElement, Place>();
  const open: Array<Place | null> = [];
  let index = 0;
  for (const match of xml.matchAll(TAG)) {
    const tag = match[0];
    if (tag.startsWith("<!") || tag.startsWith("<?")) continue;
    const after = match.index + tag.length;
    if (match[1]) {
      const place = open.pop();
      if (place) {
        place.close = match.index;
        place.end = after;
      }
      continue;
    }
    const el = order.get(index++);
    const place = el ? { start: match.index, inner: after, close: after, end: after } : null;
    if (el && place) places.set(el, place);
    if (!tag.endsWith("/>")) open.push(place);
  }
  return index === count ? places : null;
}

/** The order Word wants a run's properties in (ECMA-376, CT_RPr). */
const RUN_PROPERTIES =
  "rStyle rFonts b bCs i iCs caps smallCaps strike dstrike outline shadow emboss imprint noProof snapToGrid vanish webHidden color spacing w kern position sz szCs highlight u effect bdr shd fitText vertAlign rtl cs em lang eastAsianLayout specVanish oMath".split(
    " ",
  );

/**
 * A run's properties with the new font. Word draws Hindi with the "complex script" font, size, bold
 * and italic, which Kruti Dev text never set, so they are filled in from what the run looked like.
 */
function runProperties(
  xml: string,
  run: XmlElement,
  style: RunStyle,
  font: string,
  places: ReadonlyMap<XmlElement, Place>,
): string {
  const colon = run.name.indexOf(":");
  const prefix = colon > 0 ? run.name.slice(0, colon) : "w";
  // Word itself always writes a prefix; a file without one gets its own on each new element.
  const xmlns = colon > 0 ? "" : ` xmlns:w="${W}"`;
  const make = (local: string, attrs: Record<string, string> = {}) =>
    `<${prefix}:${local}${xmlns}${Object.entries(attrs)
      .map(([name, value]) => ` ${prefix}:${name}="${escapeXml(value)}"`)
      .join("")}/>`;
  const fresh = new Map<string, string>([
    ["rFonts", make("rFonts", { ascii: font, hAnsi: font, cs: font })],
    ["szCs", make("szCs", { val: String(Math.round(style.size * 2)) })],
    ["lang", make("lang", { bidi: "hi-IN" })],
  ]);
  if (style.bold) fresh.set("bCs", make("bCs"));
  if (style.italic) fresh.set("iCs", make("iCs"));

  const kept: Array<{ order: number; raw: string }> = [];
  for (const node of child(run, "rPr")?.children ?? []) {
    if (typeof node === "string") continue;
    if (node.ns === W && (fresh.has(node.local) || node.local === "bCs" || node.local === "iCs"))
      continue;
    const place = places.get(node);
    if (!place) continue;
    // Newer Word properties come after the known ones, and a tracked change after everything.
    const known = node.ns === W ? RUN_PROPERTIES.indexOf(node.local) : -1;
    const order = known >= 0 ? known : node.local === "rPrChange" ? 1000 : 500;
    kept.push({ order, raw: xml.slice(place.start, place.end) });
  }
  for (const [local, raw] of fresh) kept.push({ order: RUN_PROPERTIES.indexOf(local), raw });
  kept.sort((a, b) => a.order - b.order);
  return `<${prefix}:rPr${xmlns}>${kept.map(({ raw }) => raw).join("")}</${prefix}:rPr>`;
}

interface Piece {
  element: XmlElement;
  text: string;
}

/**
 * One line of Kruti Dev text may be cut into many runs, in the middle of a letter. It is converted
 * whole, and each word goes to the run it began in.
 */
export function convertPieces(texts: readonly string[], hindiDigits: boolean): string[] {
  const out = texts.map(() => "");
  const starts: number[] = [];
  let length = 0;
  for (const text of texts) {
    starts.push(length);
    length += text.length;
  }
  let piece = 0;
  for (const match of texts.join("").matchAll(/\s+|\S+/g)) {
    while (piece + 1 < texts.length && (starts[piece + 1] ?? length) <= match.index) piece++;
    out[piece] += /\S/.test(match[0]) ? toUnicode(match[0], { hindiDigits }) : match[0];
  }
  return out;
}

/** One part with its Kruti Dev text converted, or null when it has none. `count` is characters. */
export function convertPart(
  xml: string,
  context: Parameters<typeof eachRun>[1],
  options: ConvertOptions,
): { xml: string; count: number } | null {
  const parsed = parseXml(xml);
  if (!parsed.ok) return null;
  /** Lines of text not interrupted by a tab, a break, a picture or another font. */
  const lines: Piece[][] = [];
  const runs = new Map<XmlElement, RunStyle>();
  const wanted = new Set<XmlElement>();
  const current = new Map<XmlElement, Piece[]>();
  eachRun(parsed.root, context, (run, style, paragraph) => {
    const chosen = options.fonts.has(style.family.toLowerCase());
    for (const node of run.children) {
      if (typeof node === "string") continue;
      if (node.ns === W && (node.local === "rPr" || node.local === "lastRenderedPageBreak"))
        continue;
      if (!chosen || node.ns !== W || node.local !== "t") {
        current.delete(paragraph);
        continue;
      }
      const text = fromPrivate(textContent(node));
      if (text === "") continue;
      let line = current.get(paragraph);
      if (!line) {
        line = [];
        current.set(paragraph, line);
        lines.push(line);
      }
      line.push({ element: node, text });
      wanted.add(node);
      if (runs.has(run)) continue;
      runs.set(run, style);
      wanted.add(run);
      const properties = child(run, "rPr");
      if (!properties) continue;
      wanted.add(properties);
      for (const each of properties.children) if (typeof each !== "string") wanted.add(each);
    }
  });
  if (runs.size === 0) return null;
  const places = findPlaces(xml, parsed.root, wanted);
  if (!places) return null;

  const edits: Array<{ from: number; to: number; text: string }> = [];
  let count = 0;
  for (const line of lines) {
    const texts = line.map((piece) => piece.text);
    const converted = convertPieces(texts, options.hindiDigits);
    line.forEach(({ element, text }, index) => {
      const place = places.get(element);
      if (!place) return;
      count += text.replace(/\s/g, "").length;
      edits.push({ from: place.inner, to: place.close, text: escapeXml(converted[index] ?? "") });
    });
  }
  for (const [run, style] of runs) {
    const place = places.get(run);
    if (!place) continue;
    const old = child(run, "rPr");
    const oldPlace = old && places.get(old);
    edits.push({
      from: oldPlace ? oldPlace.start : place.inner,
      to: oldPlace ? oldPlace.end : place.inner,
      text: runProperties(xml, run, style, options.font, places),
    });
  }
  edits.sort((a, b) => a.from - b.from);
  const out: string[] = [];
  let at = 0;
  for (const edit of edits) {
    out.push(xml.slice(at, edit.from), edit.text);
    at = edit.to;
  }
  out.push(xml.slice(at));
  return { xml: out.join(""), count };
}

/** The changed parts of a document, by path. Parts without the chosen fonts are not in it. */
export function convertDocument(
  part: PartReader,
  options: ConvertOptions,
): { parts: Map<string, string>; characters: number } | null {
  const opened = openStyles(part);
  if (!opened) return null;
  const parts = new Map<string, string>();
  let characters = 0;
  for (const path of textParts(part, opened.mainPath)) {
    const text = part(path);
    const converted = text === null ? null : convertPart(text, opened.context, options);
    if (!converted) continue;
    parts.set(path, converted.xml);
    characters += converted.count;
  }
  return { parts, characters };
}
