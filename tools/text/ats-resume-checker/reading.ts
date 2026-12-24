// The plain text a program gets from a resume (ADR 0093). A Word file is read with the SDK's document
// reader and a PDF from the pieces PDF.js finds; both become lines, with what stands outside the body
// (headers, footers, text boxes) kept apart, because many programs never look there. Pure.

import { type Block, type Paragraph, readDocument, W } from "@networksinsights/tool-sdk/docx";
import { groupLines, readingOrder, type TextPiece } from "@networksinsights/tool-sdk/pdf-lines";
import {
  attribute,
  childElement,
  childElements,
  parseXml,
  type XmlElement,
} from "@networksinsights/tool-sdk/xml";

export interface Reading {
  file: "pdf" | "docx";
  /** 0 for a Word file: its pages exist only once Word has laid it out. */
  pages: number;
  /** The body, line by line, in the order a person reads it. */
  lines: string[];
  /** A PDF with columns, read straight across the page as simple programs do. */
  across: string[] | null;
  /** Pages with no text at all. */
  empty: number[];
  /** Pages, or for a Word file sections, set in columns. */
  columns: number[];
  tables: number;
  /** The text of each text box. */
  boxes: string[];
  /** The text of headers and footers. */
  margins: string[];
  pictures: number;
}

/** What worker.ts finds on one page of a PDF. */
export interface PdfPage {
  width: number;
  pieces: TextPiece[];
  pictures: number;
}

const tidy = (text: string) => text.replace(/[\s\u00a0]+/g, " ").trim();

/** Pieces side by side as text: a space wherever the page shows a gap. */
export function lineText(pieces: readonly TextPiece[]): string {
  let text = "";
  let end = Number.NaN;
  for (const piece of pieces) {
    if (piece.x - end > 0.15 * piece.size) text += " ";
    text += piece.text;
    end = piece.x + piece.width;
  }
  return tidy(text);
}

export function readPdf(pages: readonly PdfPage[]): Reading {
  const lines: string[] = [];
  const across: string[] = [];
  const columns: number[] = [];
  const empty: number[] = [];
  let pictures = 0;
  pages.forEach((page, index) => {
    pictures += page.pictures;
    const ordered = readingOrder(page);
    if (ordered.length === 0) empty.push(index + 1);
    if (ordered.some(({ region }) => region.endsWith("L"))) columns.push(index + 1);
    lines.push(...ordered.map(({ pieces }) => lineText(pieces)));
    across.push(...groupLines(page.pieces).map(({ pieces }) => lineText(pieces)));
  });
  return {
    file: "pdf",
    pages: pages.length,
    lines,
    across: columns.length > 0 ? across : null,
    empty,
    columns,
    tables: 0,
    boxes: [],
    margins: [],
    pictures,
  };
}

function paragraphText({ label, inlines }: Paragraph): string[] {
  let text = label ? `${label.text} ` : "";
  for (const inline of inlines) {
    if (inline.kind === "text") text += inline.text;
    else if (inline.kind === "tab") text += " ";
    else if (inline.kind === "break") text += "\n";
  }
  return text.split("\n").map(tidy).filter(Boolean);
}

/** The lines of blocks, a table's cells one after the other, and how many tables there are. */
function blockLines(blocks: readonly Block[]): { lines: string[]; tables: number } {
  const lines: string[] = [];
  let tables = 0;
  for (const block of blocks) {
    if (block.kind === "paragraph") lines.push(...paragraphText(block));
    else {
      tables++;
      for (const { cells } of block.rows)
        for (const cell of cells) {
          const inner = blockLines(cell.blocks);
          lines.push(...inner.lines);
          tables += inner.tables;
        }
    }
  }
  return { lines, tables };
}

const MC = "http://schemas.openxmlformats.org/markup-compatibility/2006";

const textIn = (element: XmlElement): string =>
  element.children
    .map((child) => {
      if (typeof child === "string") return element.ns === W && element.local === "t" ? child : "";
      if (child.ns === W && (child.local === "p" || child.local === "tab" || child.local === "br"))
        return ` ${textIn(child)}`;
      return textIn(child);
    })
    .join("");

/** The text boxes of a part. Word writes each one twice, for new and old programs: one is read. */
export function boxTexts(element: XmlElement): string[] {
  if (element.ns === W && element.local === "txbxContent") {
    const text = tidy(textIn(element));
    return text ? [text] : [];
  }
  if (element.ns === MC && element.local === "AlternateContent") {
    const choice = childElement(element, MC, "Choice");
    const found = choice ? boxTexts(choice) : [];
    if (found.length > 0) return found;
    const fallback = childElement(element, MC, "Fallback");
    return fallback ? boxTexts(fallback) : [];
  }
  return element.children.flatMap((child) => (typeof child === "string" ? [] : boxTexts(child)));
}

/** The sections of a document set in two or more columns, counted from 1. */
function columnSections(element: XmlElement): number[] {
  const found: number[] = [];
  let section = 0;
  const walk = (el: XmlElement) => {
    for (const sectPr of childElements(el, W, "sectPr")) {
      section++;
      const cols = childElement(sectPr, W, "cols");
      const count = cols ? Number(attribute(cols, W, "num") ?? "1") : 1;
      if (count > 1) found.push(section);
    }
    for (const child of el.children)
      if (typeof child !== "string" && child.local !== "sectPr" && child.local !== "sectPrChange")
        walk(child);
  };
  walk(element);
  return found;
}

export type DocxReading =
  | { ok: true; reading: Reading }
  | { ok: false; problem: "notWord" | "damaged" };

/** Reads a .docx from its parts; `mainPath` is where its document is. */
export function readDocx(part: (path: string) => string | null, mainPath: string): DocxReading {
  const read = readDocument(part, "");
  if (!read.ok) return read;
  const main = parseXml(part(mainPath) ?? "");
  if (!main.ok) return { ok: false, problem: "damaged" };
  const lines: string[] = [];
  const margins: string[] = [];
  let tables = 0;
  for (const section of read.document.sections) {
    const body = blockLines(section.blocks);
    lines.push(...body.lines);
    tables += body.tables;
    for (const blocks of [section.header, section.footer, section.firstHeader, section.firstFooter])
      for (const line of blocks ? blockLines(blocks).lines : [])
        if (!margins.includes(line)) margins.push(line);
  }
  return {
    ok: true,
    reading: {
      file: "docx",
      pages: 0,
      lines,
      across: null,
      empty: [],
      columns: columnSections(main.root),
      tables,
      boxes: boxTexts(main.root),
      margins,
      pictures: read.document.images.length,
    },
  };
}
