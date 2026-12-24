// The HTML of an email as a tree the page can draw safely (ADR 0050, ADR 0094). Only the elements and
// styles listed here pass; everything else becomes plain text or nothing. No address in the message is
// ever fetched: pictures come from the email's own attachments, the others are counted and named. Links
// are kept with where they really lead. Pure.

import {
  colorOf,
  createCascade,
  lengthOf,
  parseCss,
  type StyledNode,
} from "@networksinsights/tool-sdk/css";
import { findAll, type HtmlElement, localName, parseHtml } from "@networksinsights/tool-sdk/html";
import type { Email } from "./email";

/** Styles by the names React uses. */
export interface Style {
  fontSize?: number;
  fontFamily?: string;
  color?: string;
  backgroundColor?: string;
  border?: string;
  textAlign?: string;
  verticalAlign?: string;
  marginLeft?: number | string;
  marginRight?: number | string;
  width?: number | string;
  maxWidth?: number;
  [name: string]: string | number;
}

export interface ViewElement {
  tag: string;
  style: Style;
  /** An address a link opens: http, https or mailto only. */
  href?: string;
  /** The attachment a picture shows, by its place in the list. */
  picture?: number;
  alt?: string;
  span?: number;
  rows?: number;
  children: ViewNode[];
}
export type ViewNode = ViewElement | string;

export interface Link {
  text: string;
  address: string;
  /** The words name one site and the link opens another. */
  misleading: boolean;
}

export interface View {
  body: ViewNode[];
  links: Link[];
  /** Pictures on the internet that were not loaded. */
  blocked: number;
}

/** Elements drawn as themselves. Any other element shows only what it holds. */
const KEPT = new Set(
  "a abbr b blockquote br caption code dd del div dl dt em hr i img ins li mark ol p pre s small span strong sub sup table tbody td tfoot th thead tr u ul".split(
    " ",
  ),
);
const DROPPED = new Set(
  "head script style title meta link template noscript object embed applet iframe frame frameset audio video canvas svg math input button select textarea form-control".split(
    " ",
  ),
);
/** Drawn as another element: a message's headings must not join the headings of this page. */
const DRAWN_AS: Record<string, string> = {
  center: "div",
  big: "span",
  font: "span",
  caption: "caption",
  h1: "div",
  h2: "div",
  h3: "div",
  h4: "div",
  h5: "div",
  h6: "div",
};
/** What a browser gives these elements by itself, as this site's own styles take it away. */
const HEADINGS: Record<string, [size: number, margin: number]> = {
  h1: [2, 0.67],
  h2: [1.5, 0.83],
  h3: [1.17, 1],
  h4: [1, 1.33],
  h5: [0.83, 1.67],
  h6: [0.67, 2.33],
};
function defaults(tag: string, font: number): Style {
  const block = { marginTop: font, marginBottom: font };
  const heading = HEADINGS[tag];
  if (heading) {
    const size = 16 * heading[0];
    return {
      fontSize: size,
      fontWeight: "bold",
      marginTop: size * heading[1],
      marginBottom: size * heading[1],
    };
  }
  switch (tag) {
    case "p":
    case "dl":
      return block;
    case "pre":
      return { ...block, whiteSpace: "pre-wrap", fontFamily: "monospace" };
    case "blockquote":
      return { ...block, marginLeft: 24, marginRight: 24 };
    case "ul":
      return { ...block, paddingLeft: 32, listStyleType: "disc" };
    case "ol":
      return { ...block, paddingLeft: 32, listStyleType: "decimal" };
    case "dd":
      return { marginLeft: 32 };
    case "a":
      return { textDecoration: "underline" };
    case "img":
      return { display: "inline-block" };
    case "th":
      return { fontWeight: "bold", textAlign: "center", padding: 1 };
    case "td":
      return { padding: 1, verticalAlign: "middle" };
    case "big":
      return { fontSize: font * 1.17 };
    default:
      return {};
  }
}
/** Styles copied when their value is one of a few plain words. */
const WORDS: Record<string, [string, RegExp]> = {
  "text-align": ["textAlign", /^(?:left|right|center|justify|start|end)$/],
  "font-weight": ["fontWeight", /^(?:normal|bold|bolder|lighter|[1-9]00)$/],
  "font-style": ["fontStyle", /^(?:normal|italic|oblique)$/],
  "text-decoration": ["textDecoration", /^(?:none|underline|line-through)$/],
  "text-transform": ["textTransform", /^(?:none|uppercase|lowercase|capitalize)$/],
  "vertical-align": ["verticalAlign", /^(?:top|middle|bottom|baseline|super|sub)$/],
  "white-space": ["whiteSpace", /^(?:normal|pre|pre-wrap|pre-line)$/],
  "border-collapse": ["borderCollapse", /^(?:collapse|separate)$/],
  "list-style-type": ["listStyleType", /^[a-z-]{3,24}$/],
  direction: ["direction", /^(?:ltr|rtl)$/],
};
/** Lengths copied within bounds, in pixels, so no message can cover or stretch the page. */
const LENGTHS: Record<string, [string, number, number]> = {
  "font-size": ["fontSize", 6, 72],
  "margin-top": ["marginTop", 0, 200],
  "margin-bottom": ["marginBottom", 0, 200],
  "margin-left": ["marginLeft", 0, 200],
  "margin-right": ["marginRight", 0, 200],
  "padding-top": ["paddingTop", 0, 200],
  "padding-bottom": ["paddingBottom", 0, 200],
  "padding-left": ["paddingLeft", 0, 200],
  "padding-right": ["paddingRight", 0, 200],
  "text-indent": ["textIndent", 0, 200],
  "border-spacing": ["borderSpacing", 0, 40],
};
const FONT_SIZES: Record<string, number> = {
  "xx-small": 9,
  "x-small": 10,
  small: 13,
  medium: 16,
  large: 18,
  "x-large": 24,
  "xx-large": 32,
};
const HTML_SIZES = [10, 13, 16, 18, 24, 32, 48];
const MAX_NODES = 60_000;

/** An address a link may open, or null: the page checks it again with `safeUrl`. */
export function linkAddress(href: string | undefined): string | null {
  // Browsers drop tabs and line breaks inside an address, so they are dropped before it is judged.
  const address = (href ?? "").replace(/[\t\r\n]/g, "").trim();
  return /^(?:https?:\/\/|mailto:)/i.test(address) ? address : null;
}

const hostOf = (address: string): string => {
  const match = /^https?:\/\/(?:[^/?#@]*@)?([^/?#:]+)/i.exec(address);
  return (match?.[1] ?? "")
    .toLowerCase()
    .replace(/^www\./, "")
    .replace(/\.$/, "");
};

/** True when a link's words name a site and the link opens a different one. */
export function isMisleading(text: string, address: string): boolean {
  const words = text.trim();
  const named = /^(?:https?:\/\/)?((?:[a-z0-9-]+\.)+[a-z]{2,24})(?:[/?#:]\S*)?$/i.exec(words)?.[1];
  const host = hostOf(address);
  if (!named || host === "") return false;
  const shown = named.toLowerCase().replace(/^www\./, "");
  return shown !== host && !host.endsWith(`.${shown}`) && !shown.endsWith(`.${host}`);
}

function plainText(node: ViewNode): string {
  if (typeof node === "string") return node;
  return node.children.map(plainText).join("");
}

/** The attachment a picture's address names: "cid:…", or its file name in some Outlook messages. */
export function pictureIndex(source: string, attachments: Email["attachments"]): number {
  const cid = /^cid:(.*)$/i.exec(source)?.[1];
  if (cid === undefined) return -1;
  let id = cid;
  try {
    id = decodeURIComponent(cid);
  } catch {
    // Not encoded after all.
  }
  const byId = attachments.findIndex((one) => one.contentId !== "" && one.contentId === id);
  if (byId !== -1) return byId;
  const name = id.replace(/@.*$/, "").toLowerCase();
  return attachments.findIndex((one) => one.name.toLowerCase() === name);
}

/** Pictures browsers draw. An SVG can hold code, so it is only offered as a file. */
export const isShownPicture = (attachment: { name: string; type: string }) =>
  /^image\/(?:png|jpe?g|pjpeg|gif|webp|bmp)$/.test(attachment.type) ||
  (!/^image\/svg/.test(attachment.type) && /\.(?:png|jpe?g|gif|webp|bmp)$/i.test(attachment.name));

/** The message's HTML as a tree to draw. */
export function viewHtml(html: string, attachments: Email["attachments"]): View {
  const root = parseHtml(html, { maxDepth: 120, maxNodes: 400_000 });
  const sheets = findAll(root, "style").map((style) =>
    style.children.filter((child): child is string => typeof child === "string").join(""),
  );
  const rules = sheets.flatMap((sheet, index) => parseCss(sheet, index * 100_000));
  const cascade = createCascade(rules);
  const links: Link[] = [];
  let blocked = 0;
  let nodes = 0;

  const styleOf = (node: StyledNode, css: Map<string, string>, from: number) => {
    const { element } = node;
    const { attrs, tag } = element;
    const style = defaults(tag, from);
    let font = typeof style.fontSize === "number" ? style.fontSize : from;
    const size = css.get("font-size")?.toLowerCase();
    if (size !== undefined)
      font = FONT_SIZES[size] ?? lengthOf(size, { font, root: 16, px: 1, percent: font }) ?? font;
    else if (tag === "font" && attrs.size) {
      const step = Number.parseInt(attrs.size, 10);
      const index = /^[+-]/.test(attrs.size.trim()) ? 3 + step : step;
      if (Number.isFinite(step)) font = HTML_SIZES[Math.min(7, Math.max(1, index)) - 1] ?? font;
    }
    if (font !== from) style.fontSize = Math.min(72, Math.max(6, font));
    for (const [name, value] of css) {
      const word = WORDS[name];
      const lower = value.toLowerCase();
      if (word?.[1].test(lower)) style[word[0]] = lower;
      const length = LENGTHS[name];
      if (length && name !== "font-size") {
        const pixels = lengthOf(value, { font, root: 16, px: 1, percent: null });
        if (pixels !== null) style[length[0]] = Math.min(length[2], Math.max(length[1], pixels));
        else if (lower === "auto" && name.startsWith("margin")) style[length[0]] = "auto";
      }
      const border = /^border-(top|right|bottom|left)-(width|style|color)$/.exec(name);
      if (border) {
        const side = `border${(border[1] ?? "").replace(/^./, (c) => c.toUpperCase())}`;
        if (border[2] === "style" && /^(?:none|solid|dashed|dotted|double)$/.test(lower))
          style[`${side}Style`] = lower;
        if (border[2] === "width") {
          const wide =
            lengthOf(value, { font, root: 16, px: 1, percent: null }) ?? (lower === "thin" ? 1 : 3);
          style[`${side}Width`] = Math.min(20, Math.max(0, wide));
        }
        if (border[2] === "color") {
          const color = colorOf(value);
          if (color) style[`${side}Color`] = `#${color}`;
        }
      }
    }
    const color = colorOf(css.get("color") ?? (tag === "font" ? attrs.color : undefined));
    if (color) style.color = `#${color}`;
    const behind = colorOf(css.get("background-color") ?? attrs.bgcolor);
    if (behind) style.backgroundColor = `#${behind}`;
    const family = css.get("font-family") ?? (tag === "font" ? attrs.face : undefined);
    if (family && /^[\w\s"',.&-]{1,200}$/.test(family)) style.fontFamily = family;
    if (tag === "td" || tag === "th") {
      // "border=1" on a table draws a line around each of its cells.
      let table = node.parent;
      while (table && table.element.tag !== "table") table = table.parent;
      if (
        Number.parseInt(table?.element.attrs.border ?? "0", 10) > 0 &&
        !("borderTopStyle" in style)
      )
        style.border = "1px solid #808080";
    }
    const align = attrs.align?.toLowerCase();
    if (align && /^(?:left|right|center|justify)$/.test(align) && !["table", "img"].includes(tag))
      style.textAlign ??= align;
    if (tag === "center") style.textAlign ??= "center";
    if (tag === "table" && align === "center") {
      style.marginLeft = "auto";
      style.marginRight = "auto";
    }
    if (tag === "td" || tag === "th") {
      const vertical = attrs.valign?.toLowerCase();
      if (vertical && /^(?:top|middle|bottom)$/.test(vertical)) style.verticalAlign ??= vertical;
    }
    // Widths as given up to the message's own width: none may be wider than the box it is shown in.
    if (["table", "td", "th", "img", "div"].includes(tag)) {
      const given = css.get("width") ?? attrs.width;
      const percent = /^(\d+(?:\.\d+)?)%$/.exec(given?.trim() ?? "")?.[1];
      const pixels = lengthOf(/^\d+$/.test(given ?? "") ? `${given}px` : given, {
        font,
        root: 16,
        px: 1,
        percent: null,
      });
      if (percent) style.width = `${Math.min(100, Number(percent))}%`;
      else if (pixels !== null && pixels > 0) {
        if (tag === "td" || tag === "th") style.width = Math.min(1200, pixels);
        else {
          style.width = "100%";
          style.maxWidth = Math.min(1200, pixels);
        }
      }
    }
    return { style, font };
  };

  const isHidden = (element: HtmlElement, css: Map<string, string>) =>
    css.get("display")?.toLowerCase() === "none" ||
    css.get("visibility")?.toLowerCase() === "hidden" ||
    css.get("mso-hide")?.toLowerCase() === "all" ||
    "hidden" in element.attrs;

  const walk = (parent: StyledNode, font: number): ViewNode[] => {
    const out: ViewNode[] = [];
    let previous: StyledNode | null = null;
    for (const child of parent.element.children) {
      if (nodes >= MAX_NODES) break;
      if (typeof child === "string") {
        // A table holds rows and nothing else: React refuses the spaces between them.
        if (
          ["table", "thead", "tbody", "tfoot", "tr"].includes(parent.element.tag) &&
          child.trim() === ""
        )
          continue;
        nodes++;
        out.push(child.replace(/[\u202a-\u202e\u2066-\u2069]/g, ""));
        continue;
      }
      const node: StyledNode = { element: child, parent, previous };
      previous = node;
      const tag = localName(child);
      if (DROPPED.has(tag)) continue;
      const css = cascade(node);
      if (isHidden(child, css)) continue;
      nodes++;
      const own = styleOf(node, css, font);
      if (tag === "img") {
        const picture = pictureIndex(child.attrs.src ?? "", attachments);
        const shown = attachments[picture];
        const alt = (child.attrs.alt ?? "").trim();
        if (shown && isShownPicture(shown))
          out.push({ tag: "img", style: own.style, picture, alt, children: [] });
        else {
          blocked++;
          if (alt !== "") out.push({ tag: "span", style: {}, children: [`[${alt}]`] });
        }
        continue;
      }
      const children = walk(node, own.font);
      const shownTag = DRAWN_AS[tag] ?? tag;
      if (!KEPT.has(shownTag)) {
        // A page's own frame: its colours stay, as a box.
        if (tag === "body" || tag === "html") out.push({ tag: "div", style: own.style, children });
        else out.push(...children);
        continue;
      }
      const made: ViewElement = { tag: shownTag, style: own.style, children };
      if (tag === "a") {
        const address = linkAddress(child.attrs.href);
        if (address === null) {
          out.push({ ...made, tag: "span" });
          continue;
        }
        made.href = address;
        const text = plainText(made).replace(/\s+/g, " ").trim();
        const known = links.some((link) => link.address === address && link.text === text);
        if (!known) links.push({ text, address, misleading: isMisleading(text, address) });
      }
      if (tag === "td" || tag === "th") {
        const count = (value: string | undefined) =>
          Math.min(100, Math.max(1, Number.parseInt(value ?? "1", 10) || 1));
        if (child.attrs.colspan) made.span = count(child.attrs.colspan);
        if (child.attrs.rowspan) made.rows = count(child.attrs.rowspan);
      }
      if (tag === "br" || tag === "hr") made.children = [];
      out.push(made);
    }
    return out;
  };
  const top: StyledNode = { element: root, parent: null, previous: null };
  return { body: tidyTables(walk(top, 16)), links, blocked };
}

const ROWS = new Set(["thead", "tbody", "tfoot"]);
/** Puts what stands loose in a table where a browser would: rows in a body, cells in a row. */
function tidyTables(nodes: readonly ViewNode[]): ViewNode[] {
  const box = (tag: string, children: ViewNode[]): ViewElement => ({ tag, style: {}, children });
  const wrap = (children: readonly ViewNode[], fits: (tag: string) => boolean, tag: string) => {
    const out: ViewNode[] = [];
    let loose: ViewNode[] = [];
    const flush = () => {
      if (loose.some((one) => typeof one !== "string" || one.trim() !== ""))
        out.push(box(tag, loose));
      loose = [];
    };
    for (const child of children) {
      if (typeof child !== "string" && fits(child.tag)) {
        flush();
        out.push(child);
      } else loose.push(child);
    }
    flush();
    return out;
  };
  const inTable = new Set(["td", "th", "tr", "thead", "tbody", "tfoot", "caption"]);
  const visit = (node: ViewNode, parent: string): ViewNode => {
    if (typeof node === "string") return node;
    let { tag, children } = node;
    // A cell or a row outside any table is a plain box.
    const placed =
      tag === "tr"
        ? ROWS.has(parent)
        : tag === "td" || tag === "th"
          ? parent === "tr"
          : parent === "table";
    if (inTable.has(tag) && !placed) tag = "div";
    if (tag === "table")
      children = wrap(children, (one) => ROWS.has(one) || one === "caption", "tbody");
    else if (ROWS.has(tag)) children = wrap(children, (one) => one === "tr", "tr");
    else if (tag === "tr") children = wrap(children, (one) => one === "td" || one === "th", "td");
    return { ...node, tag, children: children.map((child) => visit(child, tag)) };
  };
  return nodes.map((node) => visit(node, ""));
}

/** Plain text as a tree: its lines as they are, with web addresses as links. */
export function viewText(text: string): View {
  const links: Link[] = [];
  const children: ViewNode[] = [];
  let last = 0;
  for (const match of text.matchAll(/\bhttps?:\/\/[^\s<>"')\]]+[^\s<>"')\].,;:!?]/g)) {
    const [address] = match;
    children.push(text.slice(last, match.index));
    children.push({ tag: "a", style: {}, href: address, children: [address] });
    if (!links.some((link) => link.address === address))
      links.push({ text: address, address, misleading: false });
    last = match.index + address.length;
  }
  children.push(text.slice(last));
  return {
    body: [
      {
        tag: "div",
        style: { whiteSpace: "pre-wrap" },
        children: children.filter((one) => one !== ""),
      },
    ],
    links,
    blocked: 0,
  };
}
