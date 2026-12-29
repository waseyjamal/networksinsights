// The HTML of an e-book or an email as the blocks doc-layout.ts places on pages (ADR 0094): headings,
// paragraphs, lists, tables, pictures, links and the places links go to, with the styles css.ts finds.
// Positioned boxes, floats and scripts have no page to stand on: what they hold is kept, in reading
// order. Pure: no DOM, no Node, no network; pictures and links are named by the tool's callbacks.

import { type CssRule, colorOf, createCascade, lengthOf, parseCss, type StyledNode } from "./css";
import {
  type Align,
  type Block,
  type Border,
  type Cell,
  formatNumber,
  type Inline,
  type Label,
  type Paragraph,
  type ParagraphStyle,
  type Row,
  type RunStyle,
  type Table,
} from "./docx";
import { type HtmlElement, localName, textOf } from "./html";

export interface HtmlDocOptions {
  /** The size of plain text, in points; every size in the document is measured against it. */
  size: number;
  /** The font of plain text, as a name `familyClass` knows: "Georgia" or "Arial". */
  family: string;
  /** Follow the document's own choice of fonts with and without serifs. */
  ownFonts: boolean;
  /** The space between lines, as a multiple; the document's own when null. */
  lineSpacing: number | null;
  /** The room between the margins of a page. */
  width: number;
  height: number;
  /** The picture an address in the document stands for, with its size in pixels, or null. */
  picture(source: string): { target: string; width: number; height: number } | null;
  /** Where a link goes: "#…" for a place in the document, an address, or null for no link. */
  link(href: string): string | null;
  /** The name of the place an `id` marks. */
  place(id: string): string;
  /** Links are drawn blue and underlined, as in an email. */
  showLinks: boolean;
}

export interface HtmlDoc {
  blocks: Block[];
  /** The pictures shown, each once. */
  pictures: string[];
  /** What was left out, counted. */
  skipped: { pictures: number; drawings: number; media: number; formulas: number };
}

const UA = `
h1{font-size:2em;margin:.67em 0;font-weight:bold}h2{font-size:1.5em;margin:.83em 0;font-weight:bold}
h3{font-size:1.17em;margin:1em 0;font-weight:bold}h4{margin:1.33em 0;font-weight:bold}
h5{font-size:.83em;margin:1.67em 0;font-weight:bold}h6{font-size:.67em;margin:2.33em 0;font-weight:bold}
p,dl{margin:1em 0}ul,ol,menu{margin:1em 0;padding-left:2.2em}blockquote,figure{margin:1em 2em}dd{margin-left:2.2em}
pre{margin:1em 0;white-space:pre-wrap}pre,code,kbd,samp,tt{font-family:monospace}
b,strong,th{font-weight:bold}i,em,cite,var,dfn,address{font-style:italic}u,ins{text-decoration:underline}
s,strike,del{text-decoration:line-through}small{font-size:.83em}big{font-size:1.17em}
sup{vertical-align:super}sub{vertical-align:sub}center,th,caption{text-align:center}
mark{background-color:#FFFF00}ul ul,ol ul,ul ol,ol ol{margin-top:0;margin-bottom:0}
ul ul,ol ul{list-style-type:circle}ul ul ul,ol ul ul,ul ol ul,ol ol ul{list-style-type:square}
`;
let ua: CssRule[] | null = null;

const HIDDEN = new Set([
  "head",
  "script",
  "style",
  "title",
  "meta",
  "link",
  "template",
  "noscript",
  "input",
  "select",
  "textarea",
  "button",
  "object",
  "map",
  "rp",
]);
const BLOCKS = new Set([
  "#root",
  "html",
  "body",
  "address",
  "article",
  "aside",
  "blockquote",
  "caption",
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
  "summary",
  "table",
  "ul",
]);
const FONT_SIZES: Record<string, number> = {
  "xx-small": 0.6,
  "x-small": 0.75,
  small: 0.89,
  medium: 1,
  large: 1.2,
  "x-large": 1.5,
  "xx-large": 2,
};
/** `<font size="1">` to `7`, against plain text. */
const HTML_SIZES = [0.63, 0.82, 1, 1.13, 1.5, 2, 3];

/** What an element hands down to what it holds. */
interface Inherited {
  run: RunStyle;
  align: Align;
  left: number;
  right: number;
  firstLine: number;
  line: number;
  keepSpaces: "no" | "lines" | "all";
  shading: string | null;
  /** The colour of the table cell all this stands in. */
  backdrop: string | null;
  list: string;
}

const NO_BORDERS = { top: null, left: null, bottom: null, right: null };

/** The blocks of an element of a parsed document. `sheets` are its style sheets' texts, in order. */
export function htmlToBlocks(
  root: HtmlElement,
  sheets: readonly string[],
  options: HtmlDocOptions,
): HtmlDoc {
  const px = options.size / 16;
  ua ??= parseCss(UA);
  const rules = [...ua];
  for (const sheet of sheets) rules.push(...parseCss(sheet, rules.length));
  const cascade = createCascade(rules);
  const pictures = new Set<string>();
  const skipped = { pictures: 0, drawings: 0, media: 0, formulas: 0 };

  const base = (font: number, percent: number | null) => ({
    font,
    root: options.size,
    px,
    percent,
  });

  function runOf(node: StyledNode, css: Map<string, string>, from: RunStyle): RunStyle {
    const { element } = node;
    const run = { ...from };
    const size = css.get("font-size")?.toLowerCase();
    if (size !== undefined) {
      const named = FONT_SIZES[size];
      if (named !== undefined) run.size = options.size * named;
      else if (size === "smaller") run.size = from.size * 0.83;
      else if (size === "larger") run.size = from.size * 1.2;
      else run.size = lengthOf(size, base(from.size, from.size)) ?? from.size;
    } else if (element.tag === "font" && element.attrs.size) {
      const given = element.attrs.size.trim();
      const step = Number.parseInt(given, 10);
      const index = /^[+-]/.test(given) ? 3 + step : step;
      if (Number.isFinite(step))
        run.size = options.size * (HTML_SIZES[Math.min(7, Math.max(1, index)) - 1] ?? 1);
    }
    run.size = Math.min(72, Math.max(4, run.size));
    // A large first letter that text flows around has nothing to flow around here.
    const float = css.get("float");
    if (float && float !== "none" && !BLOCKS.has(element.tag) && run.size > from.size * 1.4)
      run.size = from.size;
    const weight = css.get("font-weight")?.toLowerCase();
    if (weight) run.bold = weight === "bold" || weight === "bolder" || Number(weight) >= 600;
    const style = css.get("font-style")?.toLowerCase();
    if (style) run.italic = style === "italic" || style.startsWith("oblique");
    const decoration = css.get("text-decoration")?.toLowerCase();
    if (decoration) {
      if (decoration.includes("none")) run.underline = false;
      if (decoration.includes("underline")) run.underline = true;
      if (decoration.includes("line-through")) run.strike = true;
    }
    const family =
      css.get("font-family") ?? (element.tag === "font" ? element.attrs.face : undefined);
    if (family) {
      if (/\bmono(?:space)?\b|courier|consolas|menlo/i.test(family)) run.family = "Courier New";
      else if (options.ownFonts) {
        const first = family.split(",")[0]?.replace(/["']/g, "").trim() ?? "";
        const generic = /(?:^|,)\s*(sans-serif|serif)\s*$/i.exec(family)?.[1]?.toLowerCase();
        run.family = generic === "serif" ? "Georgia" : generic ? "Arial" : first || run.family;
      }
    }
    const color = colorOf(
      css.get("color") ?? (element.tag === "font" ? element.attrs.color : undefined),
    );
    if (color) run.color = color;
    if (!BLOCKS.has(element.tag) && !["td", "th", "tr"].includes(element.tag)) {
      const behind = colorOf(css.get("background-color"));
      if (behind && behind !== "FFFFFF") run.highlight = behind;
    }
    const transform = css.get("text-transform");
    if (transform) run.caps = transform.toLowerCase() === "uppercase";
    const vertical = css.get("vertical-align")?.toLowerCase();
    if (!BLOCKS.has(element.tag) && !["td", "th"].includes(element.tag)) {
      if (vertical === "super") run.vertAlign = "superscript";
      else if (vertical === "sub") run.vertAlign = "subscript";
    }
    if (element.tag === "a" && element.attrs.href) {
      const link = options.link(element.attrs.href);
      if (link !== null) {
        run.link = link;
        if (options.showLinks) {
          run.color = color ?? "0B57D0";
          if (!decoration?.includes("none")) run.underline = true;
        }
      }
    }
    return run;
  }

  const spacesOf = (value: string | undefined, from: Inherited["keepSpaces"]) => {
    switch (value?.toLowerCase()) {
      case "pre":
      case "pre-wrap":
      case "break-spaces":
        return "all";
      case "pre-line":
        return "lines";
      case "normal":
      case "nowrap":
        return "no";
      default:
        return from;
    }
  };

  const isHidden = (element: HtmlElement, css: Map<string, string>) =>
    HIDDEN.has(element.tag) ||
    css.get("display")?.toLowerCase() === "none" ||
    css.get("visibility")?.toLowerCase() === "hidden" ||
    css.get("mso-hide")?.toLowerCase() === "all" ||
    "hidden" in element.attrs;

  /** Makes the blocks of one flow: a document, or a cell of a table. */
  function flow(width: number) {
    const blocks: Block[] = [];
    let inlines: Inline[] = [];
    /** The words so far end in a space, or nothing has been written on this line. */
    let spaced = true;
    let before = 0;
    let pageBreak = false;
    let places: string[] = [];
    let label: Label | null = null;
    let keepNext = false;

    const lastBlock = () => blocks.at(-1);
    const finish = (state: Inherited, own: { before: number; after: number; heading: boolean }) => {
      while (inlines.at(-1)?.kind === "break") {
        // One break at the end of a line of words ends it and adds nothing.
        const rest = inlines.slice(0, -1);
        if (rest.some((inline) => inline.kind !== "break")) inlines = rest;
        else break;
        if (rest.at(-1)?.kind !== "break") break;
      }
      const last = inlines.at(-1);
      if (last?.kind === "text" && state.keepSpaces !== "all") {
        const text = last.text.replace(/ +$/, "");
        if (text === "") inlines.pop();
        else inlines[inlines.length - 1] = { ...last, text };
      }
      if (inlines.length === 0 && label === null) {
        before = Math.max(before, own.before, own.after);
        spaced = true;
        return;
      }
      if (inlines.at(-1)?.kind === "break" && inlines.every(({ kind }) => kind === "break"))
        inlines.pop();
      if ((state.shading ?? state.backdrop) === null) inlines = inlines.map(readable);
      const tabbed = label !== null && label.suffix === "tab";
      const style: ParagraphStyle = {
        align: state.align,
        indentLeft: Math.max(0, state.left),
        indentRight: Math.max(0, state.right),
        firstLine: tabbed
          ? -Math.min(state.left, 18)
          : Math.max(-state.left, Math.min(state.firstLine, width / 3)),
        spaceBefore: Math.max(before, own.before),
        spaceAfter: own.after,
        line: { rule: "auto", value: state.line },
        keepNext: own.heading || keepNext,
        pageBreakBefore: pageBreak,
        tabs: [],
        shading: state.shading,
        contextualSpacing: false,
        joinShading: true,
      };
      const paragraph: Paragraph = {
        kind: "paragraph",
        inlines,
        style,
        styleId: "",
        markStyle: state.run,
        label,
        ...(places.length > 0 ? { places } : {}),
      };
      blocks.push(paragraph);
      inlines = [];
      spaced = true;
      before = 0;
      pageBreak = false;
      places = [];
      label = null;
    };

    const addText = (text: string, state: Inherited) => {
      if (state.keepSpaces !== "no") {
        const lines = text.replace(/\r\n?/g, "\n").split("\n");
        lines.forEach((line, index) => {
          if (index > 0) inlines.push({ kind: "break", type: "line" });
          const kept =
            state.keepSpaces === "all" ? line.replace(/\t/g, "    ") : line.replace(/[ \t]+/g, " ");
          if (kept !== "") inlines.push({ kind: "text", text: kept, style: state.run });
        });
        spaced = false;
        return;
      }
      let shown = text.replace(/[ \t\r\n\f]+/g, " ").replace(/\u00ad/g, "");
      if (spaced) shown = shown.replace(/^ /, "");
      if (shown === "") return;
      spaced = shown.endsWith(" ");
      const last = inlines.at(-1);
      if (last?.kind === "text" && last.style === state.run) last.text += shown;
      else inlines.push({ kind: "text", text: shown, style: state.run });
    };

    const addPicture = (
      source: string,
      element: HtmlElement,
      css: Map<string, string>,
      state: Inherited,
    ) => {
      const found = options.picture(source);
      if (!found) {
        skipped.pictures++;
        const words = (element.attrs.alt ?? "").trim();
        if (words !== "") addText(`[${words}]`, state);
        return;
      }
      const room = Math.max(1, width - state.left - state.right);
      const measure = (name: "width" | "height", percent: number) => {
        const given = css.get(name);
        if (given !== undefined) return lengthOf(given, base(state.run.size, percent));
        const attr = element.attrs[name]?.trim();
        return attr
          ? lengthOf(
              /^\d+(?:\.\d+)?$/.test(attr) ? `${attr}px` : attr,
              base(state.run.size, percent),
            )
          : null;
      };
      const natural = {
        width: Math.max(1, found.width) * px,
        height: Math.max(1, found.height) * px,
      };
      const shape = natural.height / natural.width;
      let wide = measure("width", room);
      let high = measure("height", options.height);
      if (wide === null && high === null) [wide, high] = [natural.width, natural.height];
      else if (wide === null) wide = (high ?? 1) / shape;
      else if (high === null) high = wide * shape;
      if (wide < 2 || (high ?? 0) < 2) return;
      const most = lengthOf(css.get("max-width"), base(state.run.size, room));
      if (most !== null && most > 0 && wide > most)
        [wide, high] = [most, ((high ?? 1) * most) / wide];
      pictures.add(found.target);
      inlines.push({
        kind: "image",
        target: found.target,
        width: wide,
        height: high ?? wide * shape,
      });
      spaced = false;
    };

    const walkInside = (node: StyledNode, state: Inherited) => {
      let previous: StyledNode | null = null;
      let number = Number.parseInt(node.element.attrs.start ?? "1", 10) || 1;
      for (const child of node.element.children) {
        if (typeof child === "string") {
          // Spaces between two blocks are not a paragraph.
          if (
            state.keepSpaces === "no" &&
            inlines.length === 0 &&
            child.trim() === "" &&
            !child.includes("\u00a0")
          )
            continue;
          addText(child, state);
          continue;
        }
        const next: StyledNode = { element: child, parent: node, previous };
        if (child.tag === "li") {
          number = Number.parseInt(child.attrs.value ?? "", 10) || number;
          walk(next, state, number++);
        } else walk(next, state, 0);
        previous = next;
      }
    };

    const walk = (node: StyledNode, from: Inherited, number: number) => {
      const { element } = node;
      const css = cascade(node);
      if (isHidden(element, css)) return;
      const { tag, attrs } = element;
      const id = attrs.id ?? (tag === "a" ? attrs.name : undefined);
      if (id) places.push(options.place(id));

      if (tag === "br") {
        inlines.push({ kind: "break", type: "line" });
        spaced = true;
        return;
      }
      const run = runOf(node, css, from.run);
      const state: Inherited = {
        ...from,
        run,
        keepSpaces: spacesOf(css.get("white-space"), from.keepSpaces),
      };
      if (tag === "img") {
        addPicture(attrs.src ?? "", element, css, state);
        return;
      }
      if (localName(element) === "svg") {
        // A cover is often a picture inside a drawing; any other drawing cannot be shown.
        const picture = element.children.find(
          (child): child is HtmlElement =>
            typeof child !== "string" && localName(child) === "image",
        );
        const source = picture?.attrs["xlink:href"] ?? picture?.attrs.href;
        if (picture && source)
          addPicture(source, { ...picture, attrs: Object.create(null) }, new Map(), state);
        else skipped.drawings++;
        return;
      }
      if (localName(element) === "math") {
        const words = attrs.alttext ?? textOf(element);
        if (words) addText(words, state);
        skipped.formulas++;
        return;
      }
      if (["audio", "video", "iframe", "canvas", "embed"].includes(tag)) {
        skipped.media++;
        return;
      }
      if (tag === "rt") {
        addText(`(${textOf(element)})`, state);
        return;
      }
      const display = css.get("display")?.toLowerCase();
      const isBlock =
        tag === "table" ||
        (BLOCKS.has(tag) ? display !== "inline" : display === "block" || display === "list-item");
      if (!isBlock) {
        if (["td", "th", "tr"].includes(tag) && inlines.length > 0) addText(" ", state);
        walkInside(node, state);
        return;
      }

      // A block ends the words before it.
      finish(from, { before: 0, after: 0, heading: false });
      const room = Math.max(1, width - from.left - from.right);
      const size = (name: string) => lengthOf(css.get(name), base(run.size, room)) ?? 0;
      const top = Math.max(0, size("margin-top") + size("padding-top"));
      const bottom = Math.max(0, size("margin-bottom") + size("padding-bottom"));
      const breakBefore = css.get("break-before")?.toLowerCase();
      if (breakBefore && /always|page|left|right|recto|verso/.test(breakBefore)) pageBreak = true;

      if (tag === "hr") {
        pushRule(from, Math.max(6, top), Math.max(6, bottom));
        return;
      }
      const align = (css.get("text-align") ?? attrs.align ?? "").toLowerCase();
      if (align === "center" || align === "-webkit-center") state.align = "center";
      else if (align === "right" || align === "end") state.align = "right";
      else if (align === "justify") state.align = "both";
      else if (align === "left" || align === "start") state.align = "left";
      const indent = Math.min(room * 0.4, Math.max(0, size("margin-left")) + size("padding-left"));
      state.left = from.left + indent;
      state.right =
        from.right +
        Math.min(room * 0.4, Math.max(0, size("margin-right")) + size("padding-right"));
      const first = lengthOf(css.get("text-indent"), base(run.size, room));
      if (first !== null) state.firstLine = first;
      const line = css.get("line-height")?.toLowerCase();
      if (options.lineSpacing === null && line) {
        const number_ = Number(line);
        const points = lengthOf(line, base(run.size, run.size));
        const ratio = Number.isFinite(number_)
          ? number_
          : points === null
            ? null
            : points / run.size;
        // Noto's own line is 1.36 of its size.
        if (ratio !== null && ratio > 0) state.line = Math.min(2.5, Math.max(0.85, ratio / 1.36));
      }
      const behind = colorOf(css.get("background-color") ?? attrs.bgcolor);
      // The page itself stays white: a document's own background would only stripe it.
      if (behind && tag !== "body" && tag !== "html")
        state.shading = shadeOf(behind, state.backdrop);
      state.list =
        css.get("list-style-type")?.toLowerCase() ??
        (tag === "ol" ? "decimal" : tag === "ul" ? "disc" : from.list);

      if (tag === "table") {
        before = Math.max(before, top);
        table(node, state);
        before = Math.max(before, bottom, 3);
        return;
      }
      before = Math.max(before, top);
      const count = blocks.length;
      if (tag === "li" && state.list !== "none") {
        label = {
          text: markerOf(state.list, number),
          style: { ...run, link: undefined },
          suffix: "tab",
        };
        state.firstLine = 0;
      }
      const heading = /^h[1-6]$/.test(tag);
      const wasKept = keepNext;
      keepNext = wasKept || heading;
      walkInside(node, state);
      finish(state, { before: 0, after: 0, heading });
      keepNext = wasKept;
      // The space after the block follows its last paragraph, or waits when a table came last.
      const end = lastBlock();
      if (blocks.length > count && end?.kind === "paragraph")
        end.style.spaceAfter = Math.max(end.style.spaceAfter, bottom);
      else before = Math.max(before, bottom);
      const breakAfter = css.get("break-after")?.toLowerCase();
      if (breakAfter && /always|page|left|right/.test(breakAfter)) pageBreak = true;
    };

    const pushRule = (state: Inherited, above: number, below: number) => {
      const gap = Math.max(before, above);
      before = 0;
      blocks.push({
        kind: "paragraph",
        inlines: [],
        style: {
          align: "left",
          indentLeft: state.left,
          indentRight: state.right,
          firstLine: 0,
          spaceBefore: gap,
          spaceAfter: below,
          line: { rule: "exact", value: 0.75 },
          keepNext: false,
          pageBreakBefore: pageBreak,
          tabs: [],
          shading: "A0A0A0",
          contextualSpacing: false,
        },
        styleId: "",
        markStyle: state.run,
        label: null,
      });
      pageBreak = false;
    };

    // ---- Tables --------------------------------------------------------------------------------

    interface GridCell {
      node: StyledNode;
      css: Map<string, string>;
      state: Inherited;
      column: number;
      row: number;
      columns: number;
      rows: number;
    }

    const table = (node: StyledNode, state: Inherited) => {
      const rows: {
        node: StyledNode;
        header: boolean;
        css: Map<string, string>;
        state: Inherited;
      }[] = [];
      const captions: StyledNode[] = [];
      const collect = (parent: StyledNode, header: boolean, from: Inherited) => {
        let previous: StyledNode | null = null;
        for (const child of parent.element.children) {
          if (typeof child === "string") continue;
          const next: StyledNode = { element: child, parent, previous };
          previous = next;
          const css = cascade(next);
          if (isHidden(child, css)) continue;
          if (child.tag === "caption") captions.push(next);
          else if (child.tag === "tr") {
            const own = { ...from, run: runOf(next, css, from.run) };
            const behind = colorOf(css.get("background-color") ?? child.attrs.bgcolor);
            if (behind) own.shading = shadeOf(behind, from.backdrop);
            rows.push({ node: next, header, css, state: own });
          } else if (["thead", "tbody", "tfoot"].includes(child.tag))
            collect(next, child.tag === "thead", { ...from, run: runOf(next, css, from.run) });
        }
      };
      collect(node, false, state);

      const taken: boolean[][] = [];
      const cells: GridCell[] = [];
      rows.forEach((row, rowIndex) => {
        let column = 0;
        let previous: StyledNode | null = null;
        for (const child of row.node.element.children) {
          if (typeof child === "string" || (child.tag !== "td" && child.tag !== "th")) continue;
          const next: StyledNode = { element: child, parent: row.node, previous };
          previous = next;
          const css = cascade(next);
          if (isHidden(child, css)) continue;
          while (taken[rowIndex]?.[column]) column++;
          const span = (name: string, most: number) =>
            Math.min(most, Math.max(1, Number.parseInt(child.attrs[name] ?? "1", 10) || 1));
          const columns = span("colspan", 60);
          const high = span("rowspan", rows.length - rowIndex);
          for (let r = 0; r < high; r++) {
            taken[rowIndex + r] ??= [];
            const line = taken[rowIndex + r];
            if (line) for (let c = 0; c < columns; c++) line[column + c] = true;
          }
          const own: Inherited = {
            ...row.state,
            run: runOf(next, css, row.state.run),
            keepSpaces: spacesOf(css.get("white-space"), row.state.keepSpaces),
            left: 0,
            right: 0,
            firstLine: 0,
          };
          const align = (
            css.get("text-align") ??
            child.attrs.align ??
            row.node.element.attrs.align ??
            ""
          ).toLowerCase();
          if (align === "center" || align === "right" || align === "left") own.align = align;
          cells.push({ node: next, css, state: own, column, row: rowIndex, columns, rows: high });
          column += columns;
        }
      });
      const wide = Math.max(0, ...cells.map((cell) => cell.column + cell.columns));

      for (const caption of captions) walk(caption, state, 0);
      if (wide === 0) return;
      const { attrs } = node.element;
      const outlined = Number.parseInt(attrs.border ?? "0", 10) > 0;
      const borderOf = (css: Map<string, string>, side: string): Border | null => {
        const style = css.get(`border-${side}-style`)?.toLowerCase();
        if (style === undefined) return outlined ? { width: 0.75, color: "808080" } : null;
        if (style === "none" || style === "hidden") return null;
        const given = css.get(`border-${side}-width`);
        const points =
          given === "thin"
            ? 0.75
            : given === "thick"
              ? 3
              : (lengthOf(given, base(options.size, null)) ?? 1.5);
        return points > 0
          ? {
              width: Math.min(6, points),
              color: colorOf(css.get(`border-${side}-color`)) ?? "000000",
            }
          : null;
      };
      const hasBorder = (cell: GridCell) =>
        ["top", "left", "bottom", "right"].some((side) => borderOf(cell.css, side));

      // A table of one column only holds things in place, as most emails do: its cells follow each
      // other as plain blocks, so they can run over from one page to the next.
      const oneColumn =
        cells.every((cell) => cell.column === 0 && cell.columns === wide) && !cells.some(hasBorder);
      if (oneColumn) {
        for (const cell of cells) {
          finish(state, { before: 0, after: 0, heading: false });
          const id = cell.node.element.attrs.id;
          if (id) places.push(options.place(id));
          const room = Math.max(1, width - state.left - state.right);
          const pad = (name: string) =>
            lengthOf(cell.css.get(name), base(cell.state.run.size, room)) ?? 0;
          const behind = colorOf(
            cell.css.get("background-color") ?? cell.node.element.attrs.bgcolor,
          );
          before = Math.max(before, pad("padding-top"));
          walkInside(cell.node, {
            ...cell.state,
            left: state.left + Math.min(room * 0.2, pad("padding-left")),
            right: state.right + Math.min(room * 0.2, pad("padding-right")),
            shading: behind ? shadeOf(behind, state.backdrop) : cell.state.shading,
          });
          finish(
            { ...cell.state, left: state.left, right: state.right },
            { before: 0, after: 0, heading: false },
          );
          before = Math.max(before, pad("padding-bottom"));
        }
        return;
      }

      const available = Math.max(36, width - state.left - state.right);
      const given =
        lengthOf(cascade(node).get("width"), base(options.size, available)) ??
        lengthOf(
          /^\d+$/.test(attrs.width ?? "") ? `${attrs.width}px` : attrs.width,
          base(options.size, available),
        );
      const padAll = Number.parseInt(attrs.cellpadding ?? "", 10);
      const padding = (cell: GridCell, side: string) =>
        Math.min(
          available / 6,
          lengthOf(cell.css.get(`padding-${side}`), base(cell.state.run.size, available)) ??
            (Number.isFinite(padAll) ? padAll * px : side === "left" || side === "right" ? 3 : 1),
        );

      const { widths } = columnWidths(cells, wide, available, given, padding);
      const grid: Row[] = rows.map((row) => ({ cells: [], height: null, header: row.header }));
      for (let rowIndex = 0; rowIndex < rows.length; rowIndex++) {
        const row = grid[rowIndex];
        for (let column = 0; column < wide; ) {
          const cell = cells.find(
            (one) => one.column === column && rowIndex >= one.row && rowIndex < one.row + one.rows,
          );
          if (!cell) {
            row?.cells.push(emptyCell());
            column++;
            continue;
          }
          const inner = widths
            .slice(column, column + cell.columns)
            .reduce((sum, one) => sum + one, 0);
          const margins = {
            top: padding(cell, "top"),
            left: padding(cell, "left"),
            bottom: padding(cell, "bottom"),
            right: padding(cell, "right"),
          };
          const behind = colorOf(
            cell.css.get("background-color") ?? cell.node.element.attrs.bgcolor,
          );
          const shading = behind ? shadeOf(behind, state.backdrop) : cell.state.shading;
          const isFirst = rowIndex === cell.row;
          const within = { ...cell.state, shading: null, backdrop: shading ?? cell.state.backdrop };
          const inside = flow(Math.max(1, inner - margins.left - margins.right));
          if (isFirst) {
            const id = cell.node.element.attrs.id;
            if (id) places.push(options.place(id));
            inside.run(cell.node, within);
          }
          const vertical = (
            cell.css.get("vertical-align") ??
            cell.node.element.attrs.valign ??
            ""
          ).toLowerCase();
          row?.cells.push({
            blocks: isFirst ? inside.done(within) : [],
            span: cell.columns,
            merge: cell.rows === 1 ? "none" : isFirst ? "restart" : "continue",
            shading,
            borders: {
              top: borderOf(cell.css, "top"),
              left: borderOf(cell.css, "left"),
              bottom: borderOf(cell.css, "bottom"),
              right: borderOf(cell.css, "right"),
            },
            margins,
            vAlign: vertical === "top" ? "top" : vertical === "bottom" ? "bottom" : "center",
          });
          column += cell.columns;
        }
      }
      // A table cannot carry a space above it or a mark: a paragraph with no height does.
      if (before > 0 || places.length > 0 || pageBreak) {
        blocks.push({
          kind: "paragraph",
          inlines: [],
          style: {
            align: "left",
            indentLeft: 0,
            indentRight: 0,
            firstLine: 0,
            spaceBefore: before,
            spaceAfter: 0,
            line: { rule: "exact", value: 0.01 },
            keepNext: false,
            pageBreakBefore: pageBreak,
            tabs: [],
            shading: null,
            contextualSpacing: false,
          },
          styleId: "",
          markStyle: state.run,
          label: null,
          ...(places.length > 0 ? { places } : {}),
        });
        before = 0;
        places = [];
        pageBreak = false;
      }
      const placed = (attrs.align ?? "").toLowerCase();
      const made: Table = {
        kind: "table",
        columns: widths,
        rows: grid,
        indent: state.left,
        align:
          placed === "center" || state.align === "center"
            ? "center"
            : placed === "right"
              ? "right"
              : "left",
      };
      blocks.push(made);
    };

    return {
      run(node: StyledNode, state: Inherited) {
        walkInside(node, state);
      },
      done(state: Inherited): Block[] {
        finish(state, { before: 0, after: 0, heading: false });
        if (places.length > 0) {
          const last = blocks.findLast((block) => block.kind === "paragraph");
          if (last?.kind === "paragraph") last.places = [...(last.places ?? []), ...places];
        }
        return blocks;
      },
    };
  }

  const emptyCell = (): Cell => ({
    blocks: [],
    span: 1,
    merge: "none",
    shading: null,
    borders: { ...NO_BORDERS },
    margins: { top: 0, left: 0, bottom: 0, right: 0 },
    vAlign: "top",
  });

  /**
   * How wide each column is: the widths the table asks for, then room by how much each column holds,
   * never narrower than its longest word needs.
   */
  function columnWidths(
    cells: readonly {
      node: StyledNode;
      css: Map<string, string>;
      state: Inherited;
      column: number;
      columns: number;
    }[],
    wide: number,
    available: number,
    given: number | null,
    padding: (cell: never, side: string) => number,
  ): { widths: number[] } {
    const least = new Array<number>(wide).fill(6);
    const most = new Array<number>(wide).fill(6);
    const asked = new Array<number | null>(wide).fill(null);
    for (const cell of cells) {
      const text = textOf(cell.node.element);
      const size = cell.state.run.size * (cell.state.run.bold ? 1.08 : 1);
      const pad = padding(cell as never, "left") + padding(cell as never, "right");
      const long = Math.max(0, ...text.split(" ").map(roughWidth)) * size + pad;
      const all = Math.max(roughWidth(text) * size + pad, holdsPicture(cell.node.element) ? 72 : 0);
      const attr = cell.node.element.attrs.width;
      const own =
        lengthOf(cell.css.get("width"), base(cell.state.run.size, available)) ??
        lengthOf(
          /^\d+$/.test(attr ?? "") ? `${attr}px` : attr,
          base(cell.state.run.size, available),
        );
      for (let column = cell.column; column < cell.column + cell.columns; column++) {
        least[column] = Math.max(
          least[column] ?? 0,
          Math.min(long, available * 0.6) / cell.columns,
        );
        most[column] = Math.max(most[column] ?? 0, all / cell.columns);
        if (own !== null && own > 0 && cell.columns === 1)
          asked[column] = Math.max(asked[column] ?? 0, own);
      }
    }
    const want = most.map((value, column) => Math.max(least[column] ?? 0, asked[column] ?? value));
    const sum = (list: readonly number[]) => list.reduce((total, value) => total + value, 0);
    const target = Math.min(
      available,
      given !== null && given > 0 ? Math.max(given, sum(least)) : sum(want),
    );
    if (sum(want) <= target) {
      const spare = (target - sum(want)) / Math.max(1, sum(want));
      return { widths: want.map((value) => value * (1 + spare)) };
    }
    if (sum(least) >= target)
      return { widths: least.map((value) => (value * target) / sum(least)) };
    const share = (target - sum(least)) / (sum(want) - sum(least));
    return {
      widths: want.map(
        (value, column) => (least[column] ?? 0) + (value - (least[column] ?? 0)) * share,
      ),
    };
  }

  const plain: RunStyle = {
    bold: false,
    italic: false,
    underline: false,
    strike: false,
    color: null,
    highlight: null,
    size: options.size,
    family: options.family,
    csBold: null,
    csItalic: null,
    csSize: null,
    caps: false,
    vertAlign: "baseline",
  };
  const start: Inherited = {
    run: plain,
    align: "left",
    left: 0,
    right: 0,
    firstLine: 0,
    line: options.lineSpacing ?? 1,
    keepSpaces: "no",
    shading: null,
    backdrop: null,
    list: "disc",
  };
  const whole = flow(options.width);
  whole.run(
    {
      element: { tag: "#document", attrs: Object.create(null), children: [root] },
      parent: null,
      previous: null,
    },
    start,
  );
  return { blocks: whole.done(start), pictures: [...pictures], skipped };
}

/** About how wide words are, as a multiple of their size: Noto's letters, a little generously. */
function roughWidth(text: string): number {
  let width = 0;
  for (const char of text)
    width += /[\s.,:;'|!ijlI()[\]]/.test(char)
      ? 0.34
      : /[MWm@%\u2014]/.test(char)
        ? 1
        : /[A-Z&w]/.test(char)
          ? 0.8
          : 0.6;
  return width;
}

function holdsPicture(element: HtmlElement): boolean {
  return element.children.some(
    (child) => typeof child !== "string" && (child.tag === "img" || holdsPicture(child)),
  );
}

/** White is the paper's own colour, unless a coloured cell lies beneath it. */
const shadeOf = (color: string, backdrop: string | null) =>
  color === "FFFFFF" && backdrop === null ? null : color;

/** Words nearly as white as the paper, with no colour behind them, are drawn in black. */
function readable(inline: Inline): Inline {
  if (inline.kind !== "text" || !inline.style.color || inline.style.highlight) return inline;
  const [r = 0, g = 0, b = 0] = [0, 2, 4].map((at) =>
    Number.parseInt(inline.style.color?.slice(at, at + 2) ?? "0", 16),
  );
  return Math.min(r, g, b) < 224 ? inline : { ...inline, style: { ...inline.style, color: null } };
}

/** What stands before a list item: a bullet, a number or a letter. */
export function markerOf(type: string, number: number): string {
  switch (type) {
    case "circle":
      return "\u25e6";
    case "square":
      return "\u25aa";
    case "decimal":
      return `${number}.`;
    case "decimal-leading-zero":
      return `${String(number).padStart(2, "0")}.`;
    case "lower-alpha":
    case "lower-latin":
      return `${formatNumber(number, "lowerLetter")}.`;
    case "upper-alpha":
    case "upper-latin":
      return `${formatNumber(number, "upperLetter")}.`;
    case "lower-roman":
      return `${formatNumber(number, "lowerRoman")}.`;
    case "upper-roman":
      return `${formatNumber(number, "upperRoman")}.`;
    default:
      return "\u2022";
  }
}
