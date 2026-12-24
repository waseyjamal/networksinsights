// A small CSS reader for e-books and emails (ADR 0094): which declarations a style sheet and the
// `style` attributes give each element of a tree from html.ts. It knows the selectors such documents
// use (names, classes, ids, attributes, `:first-child`, and the four combinators), the cascade and
// `!important`. It never loads anything: `@import`, `@font-face` and every `url()` are dropped. What
// a value means is up to the tool. Pure: no DOM, no Node, no network.

import type { HtmlElement } from "./html";

interface Compound {
  tag: string | null;
  id: string | null;
  classes: string[];
  attrs: { name: string; value: string | null }[];
  firstChild: boolean;
  /** How this part relates to the one before it. */
  combinator: " " | ">" | "+" | "~" | null;
}

export interface CssRule {
  /** The parts from left to right; the last one is the element itself. */
  selector: Compound[];
  specificity: number;
  order: number;
  declarations: Declaration[];
}

export interface Declaration {
  name: string;
  value: string;
  important: boolean;
}

/** An element with what a selector may ask about: its parent and the element before it. */
export interface StyledNode {
  element: HtmlElement;
  parent: StyledNode | null;
  previous: StyledNode | null;
}

const SIDES = ["top", "right", "bottom", "left"] as const;

/** Splits at a character that is not inside brackets or quotes. */
function splitOutside(text: string, separator: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let quote = "";
  let from = 0;
  for (let at = 0; at < text.length; at++) {
    const char = text[at] ?? "";
    if (quote) {
      if (char === quote) quote = "";
    } else if (char === '"' || char === "'") quote = char;
    else if (char === "(" || char === "[") depth++;
    else if (char === ")" || char === "]") depth = Math.max(0, depth - 1);
    else if (char === separator && depth === 0) {
      parts.push(text.slice(from, at));
      from = at + 1;
    }
  }
  parts.push(text.slice(from));
  return parts;
}

const words = (value: string) =>
  splitOutside(value.replace(/\s+/g, " ").trim(), " ").filter(Boolean);

const BORDER_STYLES = new Set([
  "none",
  "hidden",
  "dotted",
  "dashed",
  "solid",
  "double",
  "groove",
  "ridge",
  "inset",
  "outset",
]);
const isLengthWord = (word: string) => /^(?:[+-]?[\d.]+[a-z%]*|thin|medium|thick)$/i.test(word);

/** A shorthand as the longhands the tools read; anything else as it is. */
function longhands(name: string, value: string): [string, string][] {
  if (
    name === "margin" ||
    name === "padding" ||
    name === "border-width" ||
    name === "border-style" ||
    name === "border-color"
  ) {
    const [a = "0", b = a, c = a, d = b] = words(value);
    const [stem, tail] = name.startsWith("border") ? ["border", name.slice(6)] : [name, ""];
    return SIDES.map((side, index) => [`${stem}-${side}${tail}`, [a, b, c, d][index] ?? a]);
  }
  const border = /^border(?:-(top|right|bottom|left))?$/.exec(name);
  if (border) {
    const parts = words(value);
    const style = parts.find((part) => BORDER_STYLES.has(part.toLowerCase())) ?? "none";
    const width = parts.find((part) => isLengthWord(part)) ?? "medium";
    const color = parts.find((part) => part !== style && part !== width) ?? "currentcolor";
    return (border[1] ? [border[1]] : SIDES).flatMap((side): [string, string][] => [
      [`border-${side}-width`, width],
      [`border-${side}-style`, style],
      [`border-${side}-color`, color],
    ]);
  }
  if (name === "font") {
    const match =
      /^(.*?)(?:^|\s)([\d.]+(?:px|pt|em|rem|%|in|cm|mm)|(?:xx?-)?(?:small|large)|medium|smaller|larger)(?:\s*\/\s*([\d.]+[a-z%]*|normal))?\s+(.+)$/i.exec(
        value,
      );
    if (!match) return [];
    const [, before = "", size = "", line, family = ""] = match;
    return [
      ["font-style", /italic|oblique/i.test(before) ? "italic" : "normal"],
      ["font-weight", /\b(?:bold(?:er)?|[6-9]00)\b/i.test(before) ? "bold" : "normal"],
      ["font-size", size],
      ["line-height", line ?? "normal"],
      ["font-family", family],
    ];
  }
  if (name === "background") {
    const color = words(value).find((part) => /^(?:#|rgba?\(|hsla?\(|[a-z]+$)/i.test(part));
    return color &&
      !/^(?:none|no-repeat|repeat|center|top|left|right|bottom|scroll|fixed)$/i.test(color)
      ? [["background-color", color]]
      : [];
  }
  if (name === "list-style") {
    const type = words(value).find(
      (part) => /^[a-z-]+$/i.test(part) && !/^(?:inside|outside)$/i.test(part),
    );
    return type ? [["list-style-type", type]] : [];
  }
  if (name === "text-decoration-line") return [["text-decoration", value]];
  if (name === "page-break-before" || name === "page-break-after") return [[name.slice(5), value]];
  return [[name, value]];
}

/** The declarations between the braces of a rule, or of a `style` attribute. */
export function parseDeclarations(text: string): Declaration[] {
  const found: Declaration[] = [];
  for (const part of splitOutside(text.replace(/\/\*[\s\S]*?\*\//g, ""), ";")) {
    const colon = part.indexOf(":");
    if (colon === -1) continue;
    const name = part.slice(0, colon).trim().toLowerCase();
    let value = part.slice(colon + 1).trim();
    const important = /!\s*important$/i.test(value);
    if (important) value = value.replace(/!\s*important$/i, "").trim();
    // Nothing a style names is ever fetched, and no value may run or reach outside.
    value = value.replace(/url\([^)]*\)?/gi, " ").trim();
    if (
      !/^-?[a-z][a-z-]*$/.test(name) ||
      value === "" ||
      /expression|javascript:|\\|</i.test(value)
    )
      continue;
    for (const [long, given] of longhands(name, value))
      found.push({ name: long, value: given, important });
  }
  return found;
}

const NAME = "[-_a-zA-Z0-9\\u0080-\\uffff]+";

/** One selector, or null when it holds something this reader does not match. */
function parseSelector(text: string): { parts: Compound[]; specificity: number } | null {
  const parts: Compound[] = [];
  let specificity = 0;
  let combinator: Compound["combinator"] = null;
  const token = new RegExp(
    `\\s*([>+~])\\s*|(\\s+)|([#.]?)((?:\\*|${NAME}))|\\[\\s*(${NAME})\\s*(?:=\\s*(?:"([^"]*)"|'([^']*)'|(${NAME}))\\s*)?\\]|(:first-child)|(:link)`,
    "y",
  );
  let current: Compound | null = null;
  const source = text.trim();
  while (token.lastIndex < source.length) {
    const match = token.exec(source);
    if (!match || match[0] === "") return null;
    const [, sign, space, kind, name = "", attr, a, b, c, first, link] = match;
    if (sign || space) {
      if (!current) return null;
      combinator = (sign as Compound["combinator"]) ?? " ";
      current = null;
      continue;
    }
    if (!current) {
      current = { tag: null, id: null, classes: [], attrs: [], firstChild: false, combinator };
      parts.push(current);
    }
    if (attr) {
      current.attrs.push({ name: attr.toLowerCase(), value: a ?? b ?? c ?? null });
      specificity += 100;
    } else if (first) {
      current.firstChild = true;
      specificity += 100;
    } else if (link) {
      current.attrs.push({ name: "href", value: null });
      specificity += 100;
    } else if (kind === "#") {
      current.id = name;
      specificity += 10_000;
    } else if (kind === ".") {
      current.classes.push(name);
      specificity += 100;
    } else if (name !== "*") {
      current.tag = name.toLowerCase();
      specificity += 1;
    }
  }
  return parts.length > 0 && current ? { parts, specificity } : null;
}

/** Whether a style sheet's `@media` part counts: only plain screen styles, no size questions. */
const countsMedia = (query: string) =>
  splitOutside(query, ",").some((part) => /^\s*(?:only\s+)?(?:all|screen)?\s*$/i.test(part));

/** The rules of a style sheet, in order. `from` numbers them after those of earlier sheets. */
export function parseCss(text: string, from = 0): CssRule[] {
  const source = text.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/<!--|-->/g, " ");
  const rules: CssRule[] = [];
  let order = from;
  const read = (start: number, stop: number) => {
    let at = start;
    while (at < stop) {
      const open = source.indexOf("{", at);
      const semicolon = source.indexOf(";", at);
      const head = source.slice(at, open === -1 ? stop : open).trim();
      // `@import "x";` and `@charset "x";` end at a semicolon and mean nothing here.
      if (head.startsWith("@") && semicolon !== -1 && (open === -1 || semicolon < open)) {
        at = semicolon + 1;
        continue;
      }
      if (open === -1 || open >= stop) return;
      let depth = 1;
      let end = open + 1;
      for (; end < stop && depth > 0; end++) {
        if (source[end] === "{") depth++;
        else if (source[end] === "}") depth--;
      }
      const close = depth === 0 ? end - 1 : stop;
      if (head.startsWith("@")) {
        const media = /^@media\b([\s\S]*)$/i.exec(head);
        if (media && countsMedia(media[1] ?? "")) read(open + 1, close);
      } else {
        const declarations = parseDeclarations(source.slice(open + 1, close));
        if (declarations.length > 0) {
          for (const one of splitOutside(head, ",")) {
            const selector = parseSelector(one);
            if (!selector) continue;
            rules.push({
              selector: selector.parts,
              specificity: selector.specificity,
              order: order++,
              declarations,
            });
          }
        }
      }
      at = end;
    }
  };
  read(0, source.length);
  return rules;
}

const classesOf = (element: HtmlElement) =>
  (element.attrs.class ?? "").split(/\s+/).filter(Boolean);

function matchesPart(node: StyledNode, part: Compound): boolean {
  const { element } = node;
  if (part.tag !== null && part.tag !== element.tag) return false;
  if (part.id !== null && part.id !== element.attrs.id) return false;
  if (part.firstChild && node.previous !== null) return false;
  if (part.classes.length > 0) {
    const classes = classesOf(element);
    if (!part.classes.every((name) => classes.includes(name))) return false;
  }
  return part.attrs.every(({ name, value }) =>
    value === null ? name in element.attrs : element.attrs[name] === value,
  );
}

function matches(node: StyledNode, selector: readonly Compound[], index: number): boolean {
  const part = selector[index];
  if (!part || !matchesPart(node, part)) return false;
  if (index === 0) return true;
  if (part.combinator === ">")
    return node.parent !== null && matches(node.parent, selector, index - 1);
  if (part.combinator === "+")
    return node.previous !== null && matches(node.previous, selector, index - 1);
  const step = part.combinator === "~" ? "previous" : "parent";
  for (let other = node[step]; other; other = other[step])
    if (matches(other, selector, index - 1)) return true;
  return false;
}

/** Finds the winning declarations of an element: sheets by specificity, then the `style` attribute. */
export function createCascade(rules: readonly CssRule[]) {
  const byKey = new Map<string, CssRule[]>();
  for (const rule of rules) {
    const last = rule.selector.at(-1);
    if (!last) continue;
    const key =
      last.id !== null
        ? `#${last.id}`
        : last.classes[0]
          ? `.${last.classes[0]}`
          : (last.tag ?? "*");
    const list = byKey.get(key);
    if (list) list.push(rule);
    else byKey.set(key, [rule]);
  }
  const inline = new Map<string, Declaration[]>();
  return (node: StyledNode): Map<string, string> => {
    const { attrs, tag } = node.element;
    const keys = ["*", tag, ...new Set(classesOf(node.element).map((name) => `.${name}`))];
    if (attrs.id) keys.push(`#${attrs.id}`);
    const found: CssRule[] = [];
    for (const key of keys)
      for (const rule of byKey.get(key) ?? [])
        if (matches(node, rule.selector, rule.selector.length - 1)) found.push(rule);
    found.sort((a, b) => a.specificity - b.specificity || a.order - b.order);
    const won = new Map<string, string>();
    const important = new Set<string>();
    const apply = (declarations: readonly Declaration[]) => {
      for (const declaration of declarations) {
        if (important.has(declaration.name) && !declaration.important) continue;
        won.set(declaration.name, declaration.value);
        if (declaration.important) important.add(declaration.name);
      }
    };
    for (const rule of found) apply(rule.declarations);
    if (attrs.style) {
      let own = inline.get(attrs.style);
      if (!own) {
        own = parseDeclarations(attrs.style);
        inline.set(attrs.style, own);
      }
      apply(own);
    }
    return won;
  };
}

// ---- Values ----------------------------------------------------------------------------------

/** What a length is measured against. All in points but `px`, the points in a CSS pixel. */
export interface LengthBase {
  font: number;
  root: number;
  px: number;
  /** What a percentage is of, or null when there is nothing to take one of. */
  percent: number | null;
}

/** A length in points, or null for `auto`, `calc()` and anything unknown. */
export function lengthOf(value: string | undefined, base: LengthBase): number | null {
  const match = /^([+-]?(?:\d+\.?\d*|\.\d+))(px|pt|pc|em|rem|ex|ch|%|in|cm|mm)?$/i.exec(
    value?.trim() ?? "",
  );
  if (!match) return null;
  const number = Number(match[1]);
  const { px } = base;
  switch (match[2]?.toLowerCase()) {
    case undefined:
      return number === 0 ? 0 : null;
    case "px":
      return number * px;
    case "pt":
      return (number * px * 4) / 3;
    case "pc":
      return number * px * 16;
    case "em":
      return number * base.font;
    case "rem":
      return number * base.root;
    case "ex":
    case "ch":
      return number * base.font * 0.5;
    case "in":
      return number * px * 96;
    case "cm":
      return (number * px * 96) / 2.54;
    case "mm":
      return (number * px * 96) / 25.4;
    default:
      return base.percent === null ? null : (number * base.percent) / 100;
  }
}

const COLORS =
  "black:000000 silver:C0C0C0 gray:808080 grey:808080 white:FFFFFF maroon:800000 red:FF0000 purple:800080 fuchsia:FF00FF magenta:FF00FF green:008000 lime:00FF00 olive:808000 yellow:FFFF00 navy:000080 blue:0000FF teal:008080 aqua:00FFFF cyan:00FFFF orange:FFA500 darkred:8B0000 darkgreen:006400 darkblue:00008B darkgray:A9A9A9 darkgrey:A9A9A9 dimgray:696969 dimgrey:696969 lightgray:D3D3D3 lightgrey:D3D3D3 gainsboro:DCDCDC whitesmoke:F5F5F5 brown:A52A2A chocolate:D2691E crimson:DC143C firebrick:B22222 tomato:FF6347 coral:FF7F50 salmon:FA8072 gold:FFD700 khaki:F0E68C beige:F5F5DC ivory:FFFFF0 tan:D2B48C pink:FFC0CB hotpink:FF69B4 indigo:4B0082 violet:EE82EE steelblue:4682B4 royalblue:4169E1 dodgerblue:1E90FF skyblue:87CEEB lightblue:ADD8E6 slategray:708090 slategrey:708090 seagreen:2E8B57 forestgreen:228B22 windowtext:000000 window:FFFFFF";
let names: Map<string, string> | null = null;

const hex = (value: number) =>
  Math.min(255, Math.max(0, Math.round(value)))
    .toString(16)
    .padStart(2, "0")
    .toUpperCase();

/** A colour as "RRGGBB", or null for one that is see-through or not known. */
export function colorOf(value: string | undefined): string | null {
  const text = value?.trim().toLowerCase() ?? "";
  const digits = /^#([0-9a-f]{3,8})$/.exec(text)?.[1];
  if (digits) {
    if (digits.length === 3 || digits.length === 4)
      return digits[3] === "0"
        ? null
        : [...digits.slice(0, 3)]
            .map((d) => d + d)
            .join("")
            .toUpperCase();
    if (digits.length === 6 || digits.length === 8)
      return digits.slice(6) === "00" ? null : digits.slice(0, 6).toUpperCase();
    return null;
  }
  const rgb = /^rgba?\(([^)]*)\)$/.exec(text)?.[1];
  if (rgb) {
    const parts = rgb.split(/[\s,/]+/).filter(Boolean);
    if (parts.length < 3 || Number.parseFloat(parts[3] ?? "1") === 0) return null;
    const channels = parts
      .slice(0, 3)
      .map((part) =>
        part.endsWith("%") ? Number.parseFloat(part) * 2.55 : Number.parseFloat(part),
      );
    return channels.every(Number.isFinite) ? channels.map(hex).join("") : null;
  }
  names ??= new Map(COLORS.split(" ").map((entry) => entry.split(":") as [string, string]));
  return names.get(text) ?? null;
}
