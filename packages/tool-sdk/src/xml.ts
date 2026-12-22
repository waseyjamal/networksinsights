// A small, strict XML reader for the files inside office documents (ADR 0087). Word to PDF reads a
// .docx's XML with it, and PDF to Word's tests read back every file it writes. It is safe by
// construction: a DOCTYPE is refused outright, so no entity can be declared and nothing can expand
// ("billion laughs") or reach outside the file; only the five predefined entities and character
// references are read. Depth and node count are bounded. Names keep their prefix and also carry
// the namespace URI the prefix stands for, so a reader can match elements whatever prefix a
// producer chose. Pure: no DOM (Web Workers have no DOMParser), no Node, no network.

/** An element: its qualified name, local name, namespace URI, attributes and children. */
export interface XmlElement {
  /** The name as written: "w:p". */
  name: string;
  /** The name without its prefix: "p". */
  local: string;
  /** The namespace URI of the prefix, or "" when there is none. */
  ns: string;
  /** Attributes by their name as written ("w:val"). */
  attrs: Record<string, string>;
  /** Attributes by namespace URI and local name: `${ns}|${local}`, for prefix-free lookups. */
  nsAttrs: Record<string, string>;
  children: XmlNode[];
}

export type XmlNode = XmlElement | string;

export type XmlResult = { ok: true; root: XmlElement } | { ok: false; error: string };

export interface XmlLimits {
  /** Deepest nesting read. */
  maxDepth: number;
  /** Most elements and text nodes in one document. */
  maxNodes: number;
}

export const DEFAULT_XML_LIMITS: XmlLimits = { maxDepth: 256, maxNodes: 2_000_000 };

const XML_NS = "http://www.w3.org/XML/1998/namespace";

const PREDEFINED: Record<string, string> = {
  lt: "<",
  gt: ">",
  amp: "&",
  quot: '"',
  apos: "'",
};

class XmlProblem extends Error {}

/** Replaces entity and character references; anything else after `&` is an error. */
function decode(text: string): string {
  if (!text.includes("&")) return text;
  return text.replace(/&([^;&]*);?/g, (whole, body: string) => {
    if (!whole.endsWith(";")) throw new XmlProblem("an & that does not start a reference");
    if (body.startsWith("#x") || body.startsWith("#X")) {
      const code = Number.parseInt(body.slice(2), 16);
      if (!/^[0-9a-fA-F]+$/.test(body.slice(2)) || !validChar(code))
        throw new XmlProblem(`a bad character reference &${body};`);
      return String.fromCodePoint(code);
    }
    if (body.startsWith("#")) {
      const code = Number.parseInt(body.slice(1), 10);
      if (!/^[0-9]+$/.test(body.slice(1)) || !validChar(code))
        throw new XmlProblem(`a bad character reference &${body};`);
      return String.fromCodePoint(code);
    }
    const value = PREDEFINED[body];
    if (value === undefined) throw new XmlProblem(`an undeclared entity &${body};`);
    return value;
  });
}

function validChar(code: number): boolean {
  return (
    code === 0x9 ||
    code === 0xa ||
    code === 0xd ||
    (code >= 0x20 && code <= 0xd7ff) ||
    (code >= 0xe000 && code <= 0xfffd) ||
    (code >= 0x10000 && code <= 0x10ffff)
  );
}

const NAME = /^[A-Za-z_:\u00C0-\uFFEF][-A-Za-z0-9_:.\u00B7\u00C0-\uFFEF]*$/;

interface Open {
  element: XmlElement;
  /** Prefix → URI in scope at this element. */
  scope: Map<string, string>;
}

/** Splits "w:p" into prefix and local name. */
function split(name: string): [string, string] {
  const colon = name.indexOf(":");
  return colon === -1 ? ["", name] : [name.slice(0, colon), name.slice(colon + 1)];
}

/** Reads the attributes of a start tag (the text between the name and `>` or `/>`). */
function readAttributes(text: string): Array<[string, string]> {
  const found: Array<[string, string]> = [];
  const seen = new Set<string>();
  let at = 0;
  while (at < text.length) {
    while (at < text.length && /\s/.test(text[at] ?? "")) at++;
    if (at >= text.length) break;
    const eq = text.indexOf("=", at);
    if (eq === -1) throw new XmlProblem("an attribute without a value");
    const name = text.slice(at, eq).trim();
    if (!NAME.test(name)) throw new XmlProblem(`a bad attribute name "${name.slice(0, 40)}"`);
    let q = eq + 1;
    while (q < text.length && /\s/.test(text[q] ?? "")) q++;
    const quote = text[q];
    if (quote !== '"' && quote !== "'") throw new XmlProblem("an attribute value without quotes");
    const end = text.indexOf(quote, q + 1);
    if (end === -1) throw new XmlProblem("an attribute value that never ends");
    const raw = text.slice(q + 1, end);
    if (raw.includes("<")) throw new XmlProblem("a < inside an attribute value");
    if (seen.has(name)) throw new XmlProblem(`the attribute ${name} twice`);
    seen.add(name);
    found.push([name, decode(raw).replace(/[\t\n\r]/g, " ")]);
    at = end + 1;
    if (at < text.length && !/\s/.test(text[at] ?? ""))
      throw new XmlProblem("attributes with no space between them");
  }
  return found;
}

/**
 * Parses one XML document. Refuses a DOCTYPE, undeclared entities, mismatched tags, a second root,
 * text outside the root and anything past the limits, each with a short reason.
 */
export function parseXml(text: string, limits: XmlLimits = DEFAULT_XML_LIMITS): XmlResult {
  try {
    return { ok: true, root: parse(text.startsWith("\uFEFF") ? text.slice(1) : text, limits) };
  } catch (caught) {
    if (caught instanceof XmlProblem) return { ok: false, error: caught.message };
    throw caught;
  }
}

function parse(text: string, limits: XmlLimits): XmlElement {
  const stack: Open[] = [];
  let root: XmlElement | null = null;
  let nodes = 0;
  let at = 0;
  const count = () => {
    nodes++;
    if (nodes > limits.maxNodes) throw new XmlProblem("more elements than this tool reads");
  };

  while (at < text.length) {
    const lt = text.indexOf("<", at);
    const textEnd = lt === -1 ? text.length : lt;
    if (textEnd > at) {
      const chunk = text.slice(at, textEnd);
      const top = stack.at(-1);
      if (top) {
        if (chunk.includes("]]>")) throw new XmlProblem("]]> in text");
        top.element.children.push(decode(chunk));
        count();
      } else if (chunk.trim() !== "") {
        throw new XmlProblem("text outside the root element");
      }
    }
    if (lt === -1) break;

    if (text.startsWith("<!--", lt)) {
      const end = text.indexOf("-->", lt + 4);
      if (end === -1) throw new XmlProblem("a comment that never ends");
      at = end + 3;
      continue;
    }
    if (text.startsWith("<![CDATA[", lt)) {
      const end = text.indexOf("]]>", lt + 9);
      if (end === -1) throw new XmlProblem("a CDATA section that never ends");
      const top = stack.at(-1);
      if (!top) throw new XmlProblem("CDATA outside the root element");
      top.element.children.push(text.slice(lt + 9, end));
      count();
      at = end + 3;
      continue;
    }
    if (text.startsWith("<!", lt)) {
      // A DOCTYPE could declare entities that expand without end or point at other files.
      throw new XmlProblem("a DOCTYPE, which this tool never reads");
    }
    if (text.startsWith("<?", lt)) {
      const end = text.indexOf("?>", lt + 2);
      if (end === -1) throw new XmlProblem("a processing instruction that never ends");
      at = end + 2;
      continue;
    }
    if (text.startsWith("</", lt)) {
      const end = text.indexOf(">", lt + 2);
      if (end === -1) throw new XmlProblem("an end tag that never ends");
      const name = text.slice(lt + 2, end).trim();
      const top = stack.pop();
      if (!top || top.element.name !== name)
        throw new XmlProblem(`</${name.slice(0, 40)}> does not close the open element`);
      at = end + 1;
      continue;
    }

    // A start tag. Find its end, skipping `>` inside quoted attribute values.
    let end = lt + 1;
    let quote = "";
    for (; end < text.length; end++) {
      const char = text[end];
      if (quote) {
        if (char === quote) quote = "";
      } else if (char === '"' || char === "'") {
        quote = char;
      } else if (char === ">") {
        break;
      }
    }
    if (end >= text.length) throw new XmlProblem("a start tag that never ends");
    const selfClosing = text[end - 1] === "/";
    const inner = text.slice(lt + 1, selfClosing ? end - 1 : end);
    const nameEnd = inner.search(/[\s]/);
    const name = nameEnd === -1 ? inner : inner.slice(0, nameEnd);
    if (!NAME.test(name)) throw new XmlProblem(`a bad element name "${name.slice(0, 40)}"`);
    const attributes = readAttributes(nameEnd === -1 ? "" : inner.slice(nameEnd));

    const parentScope = stack.at(-1)?.scope ?? new Map([["xml", XML_NS]]);
    let scope = parentScope;
    for (const [attr, value] of attributes) {
      if (attr === "xmlns" || attr.startsWith("xmlns:")) {
        if (scope === parentScope) scope = new Map(parentScope);
        scope.set(attr === "xmlns" ? "" : attr.slice(6), value);
      }
    }
    const [prefix, local] = split(name);
    const ns = scope.get(prefix) ?? "";
    if (prefix !== "" && !scope.has(prefix))
      throw new XmlProblem(`the prefix ${prefix} is not declared`);
    const attrs: Record<string, string> = {};
    const nsAttrs: Record<string, string> = {};
    for (const [attr, value] of attributes) {
      attrs[attr] = value;
      if (attr === "xmlns" || attr.startsWith("xmlns:")) continue;
      const [attrPrefix, attrLocal] = split(attr);
      const attrNs = attrPrefix === "" ? "" : (scope.get(attrPrefix) ?? "");
      nsAttrs[`${attrNs}|${attrLocal}`] = value;
    }
    const element: XmlElement = { name, local, ns, attrs, nsAttrs, children: [] };
    count();
    const parent = stack.at(-1);
    if (parent) parent.element.children.push(element);
    else if (root) throw new XmlProblem("a second root element");
    else root = element;
    if (!selfClosing) {
      if (stack.length >= limits.maxDepth) throw new XmlProblem("elements nested too deeply");
      stack.push({ element, scope });
    }
    at = end + 1;
  }

  if (stack.length > 0) throw new XmlProblem(`<${stack.at(-1)?.element.name}> is never closed`);
  if (!root) throw new XmlProblem("no root element");
  return root;
}

/** The child elements of an element, optionally only those with this namespace and local name. */
export function childElements(element: XmlElement, ns?: string, local?: string): XmlElement[] {
  const found: XmlElement[] = [];
  for (const child of element.children) {
    if (typeof child === "string") continue;
    if (local !== undefined && (child.local !== local || child.ns !== ns)) continue;
    found.push(child);
  }
  return found;
}

/** The first child element with this namespace and local name, or null. */
export function childElement(element: XmlElement, ns: string, local: string): XmlElement | null {
  for (const child of element.children) {
    if (typeof child !== "string" && child.local === local && child.ns === ns) return child;
  }
  return null;
}

/** An attribute by namespace URI and local name ("" for an unprefixed attribute), or null. */
export function attribute(element: XmlElement, ns: string, local: string): string | null {
  return element.nsAttrs[`${ns}|${local}`] ?? null;
}

/** All the text inside an element, in order. */
export function textContent(element: XmlElement): string {
  let text = "";
  for (const child of element.children)
    text += typeof child === "string" ? child : textContent(child);
  return text;
}

/** Text made safe to write inside an XML element or a double-quoted attribute. */
export function escapeXml(text: string): string {
  return removeInvalidXmlChars(text)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

/** Removes characters XML 1.0 cannot hold: most control characters and lone surrogates. */
export function removeInvalidXmlChars(text: string): string {
  let out = "";
  let changed = false;
  for (const char of text) {
    // Iterating a string yields whole code points, so a lone surrogate arrives on its own.
    const code = char.codePointAt(0) ?? 0;
    if (validChar(code)) out += char;
    else changed = true;
  }
  return changed ? out : text;
}
