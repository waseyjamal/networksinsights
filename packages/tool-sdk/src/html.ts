// A forgiving reader for the HTML of e-books and emails (ADR 0094). xml.ts stays the strict one for
// Office files: it refuses a DOCTYPE, and every EPUB page and most emails start with one. Here a
// DOCTYPE is skipped as text that means nothing: no entity it declares is ever defined, nothing it
// names is ever fetched. Tags left open are closed the way browsers close them, near enough for
// documents. The result is a plain tree that a tool draws or lays out itself; it is never given to
// the browser as markup (ADR 0050). Depth and size are bounded. Pure: no DOM, no Node, no network.

/** Attributes by lower-case name. The names the readers ask for are listed, so a typo is an error. */
export interface HtmlAttributes {
  [name: string]: string | undefined;
  abbr?: string;
  align?: string;
  algorithm?: string;
  alt?: string;
  alttext?: string;
  bgcolor?: string;
  border?: string;
  cellpadding?: string;
  class?: string;
  color?: string;
  colspan?: string;
  content?: string;
  face?: string;
  height?: string;
  href?: string;
  id?: string;
  idref?: string;
  linear?: string;
  name?: string;
  properties?: string;
  property?: string;
  rel?: string;
  rowspan?: string;
  size?: string;
  src?: string;
  start?: string;
  style?: string;
  title?: string;
  toc?: string;
  type?: string;
  uri?: string;
  valign?: string;
  value?: string;
  width?: string;
}

export interface HtmlElement {
  /** The name in lower case, with its prefix if it has one: "p", "o:p", "dc:title". */
  tag: string;
  /** Attributes by lower-case name. An object with no prototype. */
  attrs: HtmlAttributes;
  children: HtmlNode[];
}
export type HtmlNode = HtmlElement | string;

export interface HtmlOptions {
  /** `<p/>` closes itself, as in XHTML and in the XML files of an e-book. */
  xhtml?: boolean;
  /** Elements nested deeper stay beside their parent instead of inside it. */
  maxDepth?: number;
  /** Elements and texts read before the reader gives up. */
  maxNodes?: number;
}

/** Thrown when a document has more elements than allowed. */
export class HtmlTooLarge extends Error {
  override name = "HtmlTooLarge";
}

const MAX_DEPTH = 200;
const MAX_NODES = 2_000_000;

const VOID = new Set([
  "area",
  "base",
  "basefont",
  "bgsound",
  "br",
  "col",
  "embed",
  "frame",
  "hr",
  "img",
  "input",
  "keygen",
  "link",
  "meta",
  "param",
  "source",
  "track",
  "wbr",
]);
/** Elements whose content is text up to their end tag, never markup. */
const RAW = new Set(["script", "style", "textarea", "title", "xmp", "noembed", "noframes"]);
/** A start tag of one of these ends an open paragraph. */
const ENDS_P = new Set([
  "address",
  "article",
  "aside",
  "blockquote",
  "center",
  "dd",
  "details",
  "div",
  "dl",
  "dt",
  "fieldset",
  "figcaption",
  "figure",
  "footer",
  "form",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "header",
  "hr",
  "li",
  "main",
  "menu",
  "nav",
  "ol",
  "p",
  "pre",
  "section",
  "table",
  "ul",
]);
/** What a start tag closes, and the elements that stop the search. */
const CLOSES: Record<string, { closes: readonly string[]; within: readonly string[] }> = {
  li: { closes: ["li"], within: ["ul", "ol", "menu"] },
  dt: { closes: ["dt", "dd"], within: ["dl"] },
  dd: { closes: ["dt", "dd"], within: ["dl"] },
  option: { closes: ["option"], within: ["select", "datalist"] },
  tr: { closes: ["tr", "td", "th", "caption", "colgroup"], within: ["table"] },
  td: { closes: ["td", "th"], within: ["tr", "table"] },
  th: { closes: ["td", "th"], within: ["tr", "table"] },
  thead: {
    closes: ["thead", "tbody", "tfoot", "tr", "td", "th", "caption", "colgroup"],
    within: ["table"],
  },
  tbody: {
    closes: ["thead", "tbody", "tfoot", "tr", "td", "th", "caption", "colgroup"],
    within: ["table"],
  },
  tfoot: {
    closes: ["thead", "tbody", "tfoot", "tr", "td", "th", "caption", "colgroup"],
    within: ["table"],
  },
};
/** An end tag never closes something outside the cell it is written in. */
const BARRIER = new Set(["td", "th", "caption"]);

/** The names of U+00A0 to U+00FF, in order. */
const LATIN1 =
  "nbsp iexcl cent pound curren yen brvbar sect uml copy ordf laquo not shy reg macr deg plusmn sup2 sup3 acute micro para middot cedil sup1 ordm raquo frac14 frac12 frac34 iquest Agrave Aacute Acirc Atilde Auml Aring AElig Ccedil Egrave Eacute Ecirc Euml Igrave Iacute Icirc Iuml ETH Ntilde Ograve Oacute Ocirc Otilde Ouml times Oslash Ugrave Uacute Ucirc Uuml Yacute THORN szlig agrave aacute acirc atilde auml aring aelig ccedil egrave eacute ecirc euml igrave iacute icirc iuml eth ntilde ograve oacute ocirc otilde ouml divide oslash ugrave uacute ucirc uuml yacute thorn yuml";
/** The other names of HTML 4, with their code points in base 36. */
const OTHERS =
  "quot:y amp:12 lt:1o gt:1q apos:13 OElig:9e oelig:9f Scaron:9s scaron:9t Yuml:ag fnof:b6 circ:jq tilde:kc Alpha:pd Beta:pe Gamma:pf Delta:pg Epsilon:ph Zeta:pi Eta:pj Theta:pk Iota:pl Kappa:pm Lambda:pn Mu:po Nu:pp Xi:pq Omicron:pr Pi:ps Rho:pt Sigma:pv Tau:pw Upsilon:px Phi:py Chi:pz Psi:q0 Omega:q1 alpha:q9 beta:qa gamma:qb delta:qc epsilon:qd zeta:qe eta:qf theta:qg iota:qh kappa:qi lambda:qj mu:qk nu:ql xi:qm omicron:qn pi:qo rho:qp sigmaf:qq sigma:qr tau:qs upsilon:qt phi:qu chi:qv psi:qw omega:qx thetasym:r5 upsih:r6 piv:ra ensp:6bm emsp:6bn thinsp:6bt zwnj:6bw zwj:6bx lrm:6by rlm:6bz ndash:6c3 mdash:6c4 lsquo:6c8 rsquo:6c9 sbquo:6ca ldquo:6cc rdquo:6cd bdquo:6ce dagger:6cg Dagger:6ch bull:6ci hellip:6cm permil:6cw prime:6cy Prime:6cz lsaquo:6d5 rsaquo:6d6 oline:6da frasl:6dg euro:6gc image:6j5 weierp:6jc real:6jg trade:6jm alefsym:6k5 larr:6mo uarr:6mp rarr:6mq darr:6mr harr:6ms crarr:6np lArr:6og uArr:6oh rArr:6oi dArr:6oj hArr:6ok forall:6ps part:6pu exist:6pv empty:6px nabla:6pz isin:6q0 notin:6q1 ni:6q3 prod:6q7 sum:6q9 minus:6qa lowast:6qf radic:6qi prop:6ql infin:6qm ang:6qo and:6qv or:6qw cap:6qx cup:6qy int:6qz there4:6r8 sim:6rg cong:6rp asymp:6rs ne:6sg equiv:6sh le:6sk ge:6sl sub:6te sup:6tf nsub:6tg sube:6ti supe:6tj oplus:6tx otimes:6tz perp:6ud sdot:6v9 lceil:6x4 rceil:6x5 lfloor:6x6 rfloor:6x7 lang:6y1 rang:6y2 loz:7gq spades:7kw clubs:7kz hearts:7l1 diams:7l2";

let entities: Map<string, string> | null = null;
function entityTable(): Map<string, string> {
  if (entities) return entities;
  const table = new Map<string, string>();
  for (const [index, name] of LATIN1.split(" ").entries())
    table.set(name, String.fromCharCode(0xa0 + index));
  for (const entry of OTHERS.split(" ")) {
    const [name = "", code = ""] = entry.split(":");
    table.set(name, String.fromCodePoint(Number.parseInt(code, 36)));
  }
  entities = table;
  return table;
}

/** Windows-1252's signs, which old pages write as &#128; to &#159;. */
const WINDOWS_1252 =
  "\u20ac\u0081\u201a\u0192\u201e\u2026\u2020\u2021\u02c6\u2030\u0160\u2039\u0152\u008d\u017d\u008f\u0090\u2018\u2019\u201c\u201d\u2022\u2013\u2014\u02dc\u2122\u0161\u203a\u0153\u009d\u017e\u0178";

/** Character references as their characters; an unknown name stays as it is written. */
export function decodeEntities(text: string): string {
  if (!text.includes("&")) return text;
  return text.replace(
    /&(#[xX][0-9a-fA-F]{1,8}|#[0-9]{1,8}|[A-Za-z][A-Za-z0-9]{1,15});?/g,
    (whole, body: string) => {
      if (body[0] !== "#") {
        // A name with no semicolon is read only when it is one of the few old pages leave open.
        if (!whole.endsWith(";") && !/^(?:amp|lt|gt|quot|nbsp|copy|reg)$/.test(body)) return whole;
        return entityTable().get(body) ?? whole;
      }
      const code =
        body[1] === "x" || body[1] === "X"
          ? Number.parseInt(body.slice(2), 16)
          : Number.parseInt(body.slice(1), 10);
      if (code >= 128 && code <= 159) return WINDOWS_1252[code - 128] ?? "";
      if (code === 0 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) return "\ufffd";
      return String.fromCodePoint(code);
    },
  );
}

const isSpace = (code: number) => code === 32 || (code >= 9 && code <= 13);

/** Reads the attributes of a tag from `at`, up to its `>`. */
function readAttributes(
  text: string,
  at: number,
): { attrs: HtmlAttributes; end: number; selfClosing: boolean } {
  const attrs: HtmlAttributes = Object.create(null);
  let selfClosing = false;
  let position = at;
  while (position < text.length) {
    const code = text.charCodeAt(position);
    if (code === 62) return { attrs, end: position + 1, selfClosing };
    if (isSpace(code)) {
      position++;
      continue;
    }
    if (code === 47) {
      selfClosing = true;
      position++;
      continue;
    }
    selfClosing = false;
    const start = position;
    // The first character always belongs to the name, so the loop always moves on.
    position++;
    while (position < text.length) {
      const next = text.charCodeAt(position);
      if (next === 61 || next === 62 || next === 47 || isSpace(next)) break;
      position++;
    }
    const name = text.slice(start, position).toLowerCase();
    let after = position;
    while (after < text.length && isSpace(text.charCodeAt(after))) after++;
    let value = "";
    if (text.charCodeAt(after) === 61) {
      after++;
      while (after < text.length && isSpace(text.charCodeAt(after))) after++;
      const quote = text[after];
      if (quote === '"' || quote === "'") {
        const close = text.indexOf(quote, after + 1);
        const stop = close === -1 ? text.length : close;
        value = text.slice(after + 1, stop);
        position = close === -1 ? stop : stop + 1;
      } else {
        const from = after;
        while (after < text.length) {
          const next = text.charCodeAt(after);
          if (next === 62 || isSpace(next)) break;
          after++;
        }
        value = text.slice(from, after);
        position = after;
      }
    }
    if (!(name in attrs)) attrs[name] = decodeEntities(value);
  }
  return { attrs, end: text.length, selfClosing };
}

const element = (tag: string, attrs: HtmlAttributes = Object.create(null)): HtmlElement => ({
  tag,
  attrs,
  children: [],
});

/** Reads a document into a tree. The root is an element named "#root". Never throws but for size. */
export function parseHtml(text: string, options: HtmlOptions = {}): HtmlElement {
  const { xhtml = false, maxDepth = MAX_DEPTH, maxNodes = MAX_NODES } = options;
  const root = element("#root");
  const stack: HtmlElement[] = [root];
  let nodes = 0;
  let at = text.charCodeAt(0) === 0xfeff ? 1 : 0;

  const top = () => stack[stack.length - 1] ?? root;
  const count = () => {
    nodes++;
    if (nodes > maxNodes) throw new HtmlTooLarge();
  };
  const addText = (raw: string, literal = false) => {
    if (raw === "") return;
    const value = literal ? raw : decodeEntities(raw);
    const { children } = top();
    const last = children[children.length - 1];
    if (typeof last === "string") children[children.length - 1] = last + value;
    else {
      children.push(value);
      count();
    }
  };
  /** Closes the nearest open element of these names, unless one of `within` comes first. */
  const close = (names: readonly string[], within: ReadonlySet<string> | readonly string[]) => {
    const stops = within instanceof Set ? within : new Set(within as readonly string[]);
    for (let index = stack.length - 1; index > 0; index--) {
      const tag = stack[index]?.tag ?? "";
      if (names.includes(tag)) {
        stack.length = index;
        return true;
      }
      if (stops.has(tag)) return false;
    }
    return false;
  };
  const P_SCOPE = new Set(["td", "th", "caption", "table", "button", "object"]);

  while (at < text.length) {
    const lt = text.indexOf("<", at);
    if (lt === -1) {
      addText(text.slice(at));
      break;
    }
    if (lt > at) addText(text.slice(at, lt));
    const next = text.charCodeAt(lt + 1);

    if (next === 33) {
      if (text.startsWith("<!--", lt)) {
        const end = text.indexOf("-->", lt + 4);
        at = end === -1 ? text.length : end + 3;
      } else if (text.startsWith("<![CDATA[", lt)) {
        const end = text.indexOf("]]>", lt + 9);
        addText(text.slice(lt + 9, end === -1 ? text.length : end), true);
        at = end === -1 ? text.length : end + 3;
      } else {
        // A DOCTYPE, with the declarations it may hold in square brackets, means nothing here.
        const end = text.indexOf(">", lt);
        const open = text.indexOf("[", lt);
        const isDoctype = /^<!doctype/i.test(text.slice(lt, lt + 9));
        if (isDoctype && open !== -1 && end !== -1 && open < end) {
          const shut = text.indexOf("]", open);
          const after = shut === -1 ? -1 : text.indexOf(">", shut);
          at = after === -1 ? text.length : after + 1;
        } else at = end === -1 ? text.length : end + 1;
      }
      continue;
    }
    if (next === 63) {
      const end = text.indexOf(">", lt);
      at = end === -1 ? text.length : end + 1;
      continue;
    }
    if (next === 47) {
      const end = text.indexOf(">", lt);
      const stop = end === -1 ? text.length : end;
      const tag =
        text
          .slice(lt + 2, stop)
          .trim()
          .split(/\s/)[0]
          ?.toLowerCase() ?? "";
      at = end === -1 ? text.length : end + 1;
      if (tag === "") continue;
      if (tag === "br") {
        top().children.push(element("br"));
        count();
        continue;
      }
      const stops =
        BARRIER.has(tag) || ["tr", "table", "tbody", "thead", "tfoot"].includes(tag)
          ? ["table"]
          : BARRIER;
      // `</table>` itself looks past nothing: the nearest open table is the one it closes.
      close([tag], tag === "table" || xhtml ? [] : stops);
      continue;
    }
    // A `<` that starts no tag is only a `<`.
    if (!((next >= 65 && next <= 90) || (next >= 97 && next <= 122) || next === 95)) {
      addText("<", true);
      at = lt + 1;
      continue;
    }

    let nameEnd = lt + 1;
    while (nameEnd < text.length) {
      const code = text.charCodeAt(nameEnd);
      if (code === 62 || code === 47 || isSpace(code)) break;
      nameEnd++;
    }
    const tag = text.slice(lt + 1, nameEnd).toLowerCase();
    const { attrs, end, selfClosing } = readAttributes(text, nameEnd);
    at = end;

    if (!xhtml) {
      if (ENDS_P.has(tag)) close(["p"], P_SCOPE);
      const rule = CLOSES[tag];
      // Each step may close one level: `<tr>` ends the cell and then the row before it.
      if (rule) while (close(rule.closes, rule.within)) {}
    }
    const made = element(tag, attrs);
    top().children.push(made);
    count();
    const childless = VOID.has(tag) && !xhtml;
    if (childless || (selfClosing && (xhtml || tag.includes(":") || VOID.has(tag)))) continue;
    if (xhtml && VOID.has(tag) && ["br", "hr", "img"].includes(tag)) continue;

    if (RAW.has(tag) && !(xhtml && tag === "title")) {
      const closing = new RegExp(`</${tag}\\s*>`, "gi");
      closing.lastIndex = at;
      const found = closing.exec(text);
      const stop = found ? found.index : text.length;
      const raw = text.slice(at, stop);
      const keep = tag === "title" || tag === "textarea" ? decodeEntities(raw) : raw;
      if (keep !== "") made.children.push(keep);
      at = found ? found.index + found[0].length : text.length;
      continue;
    }
    if (stack.length <= maxDepth) stack.push(made);
  }
  return root;
}

// ---- Walking the tree ------------------------------------------------------------------------

/** The name without its prefix: "dc:title" is "title". */
export const localName = (node: HtmlElement) => node.tag.slice(node.tag.indexOf(":") + 1);

/** Every element of these local names, in document order. */
export function findAll(root: HtmlElement, ...names: string[]): HtmlElement[] {
  const found: HtmlElement[] = [];
  const visit = (node: HtmlElement) => {
    for (const child of node.children) {
      if (typeof child === "string") continue;
      if (names.includes(localName(child))) found.push(child);
      visit(child);
    }
  };
  visit(root);
  return found;
}

export const findFirst = (root: HtmlElement, ...names: string[]): HtmlElement | null =>
  findAll(root, ...names)[0] ?? null;

/** The words of an element and all it holds, with each run of spaces as one. */
export function textOf(node: HtmlElement): string {
  let text = "";
  const visit = (current: HtmlElement) => {
    for (const child of current.children) {
      if (typeof child === "string") text += child;
      else if (child.tag !== "script" && child.tag !== "style") visit(child);
    }
  };
  visit(node);
  return text.replace(/\s+/g, " ").trim();
}
