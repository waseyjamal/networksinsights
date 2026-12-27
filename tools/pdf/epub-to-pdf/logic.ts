// Pure logic of "EPUB to PDF": the limits, the words the page says, the pages the visitor chooses and
// how the book's chapters become one document for the layout engine of the tool SDK (ADR 0094). book.ts
// reads the EPUB's own files. No DOM, no network and no top-level statements.

import type { OutlineItem } from "@networksinsights/tool-sdk/doc-worker";
import type {
  Block,
  PageSetup,
  Paragraph,
  ParagraphStyle,
  RunStyle,
  Section,
  WordDocument,
} from "@networksinsights/tool-sdk/docx";
import { findAll, type HtmlElement, parseHtml, textOf } from "@networksinsights/tool-sdk/html";
import { type HtmlDocOptions, htmlToBlocks } from "@networksinsights/tool-sdk/html-doc";
import type { OfficeProblem } from "@networksinsights/tool-sdk/office";
import { pictureFacts } from "@networksinsights/tool-sdk/picture-facts";
import type { ArchiveLimits } from "@networksinsights/tool-sdk/zip";
import {
  type Book,
  type BookProblem,
  decodeFile,
  type Entry,
  placeOf,
  type ReadFile,
  resolveHref,
} from "./book";

export { type Book, BookError, type Entry, isLocked, readBook, resolveHref } from "./book";

export const LIMITS = {
  /** 100 MB, one book at a time. */
  maxInputBytes: 100 * 1024 * 1024,
  maxFiles: 1,
  maxPages: 2000,
} as const;

/** What the EPUB, a ZIP archive, may hold. */
export const ARCHIVE_LIMITS: ArchiveLimits = {
  maxEntries: 20_000,
  maxUnpackedBytes: 600 * 1024 * 1024,
};

/** Paper in points. */
export const PAPERS = {
  a4: { name: "A4 (210 × 297 mm)", width: 595.28, height: 841.89 },
  a5: { name: "A5 (148 × 210 mm)", width: 419.53, height: 595.28 },
  letter: { name: "Letter (8.5 × 11 in)", width: 612, height: 792 },
  book: { name: "Book (6 × 9 in)", width: 432, height: 648 },
} as const;
export type Paper = keyof typeof PAPERS;

/** Margins as a part of the paper's width. */
export const MARGINS = {
  narrow: { name: "Narrow", part: 0.07 },
  normal: { name: "Normal", part: 0.11 },
  wide: { name: "Wide", part: 0.16 },
} as const;
export type Margin = keyof typeof MARGINS;

export const SIZES = [9, 10, 11, 12, 13, 14, 16, 18, 20, 24] as const;
export const FONTS = { book: "As in the book", serif: "Serif", sans: "Sans-serif" } as const;
export type Font = keyof typeof FONTS;

export interface Options {
  paper: Paper;
  margin: Margin;
  /** Points. */
  size: number;
  font: Font;
  contents: boolean;
  numbers: boolean;
}

export type Job =
  | { kind: "open"; file: File }
  | { kind: "preview"; file: File; options: Options }
  | { kind: "pdf"; file: File; options: Options };

export interface Facts {
  title: string;
  author: string;
  chapters: number;
  entries: number;
  pictures: number;
  showsContents: boolean;
  fixed: boolean;
  /** Characters the fonts lack, by script. */
  missing: Record<string, number>;
}

export type JobResult =
  | ({ kind: "open" } & Facts)
  | { kind: "preview"; picture: Blob | null }
  | { kind: "pdf"; bytes: Uint8Array<ArrayBuffer>; pages: number; notes: string[] };

export const MESSAGES = {
  notEpub: "This file is not an EPUB e-book. Choose a file that ends in .epub.",
  tooLarge: (limit: string) => `This file is larger than ${limit}.`,
  protected:
    "This book is copy-protected by the shop that sold it, so no other program can read its text. Only books without that lock can be converted.",
  damaged: "This EPUB could not be read. It may be damaged or not finished downloading.",
  empty: "This EPUB has no pages to read.",
  bomb: "This EPUB unpacks to far more than it says, so it was not opened.",
  tooBig: "This EPUB holds more than this tool can unpack in a browser tab.",
  failed: "The PDF could not be made.",
} as const;

export const bookMessage = (problem: BookProblem) => MESSAGES[problem];

export function zipMessage(problem: OfficeProblem): string {
  switch (problem) {
    case "notZip":
      return MESSAGES.notEpub;
    case "encrypted":
    case "protected":
      return MESSAGES.protected;
    case "bomb":
      return MESSAGES.bomb;
    case "tooMany":
    case "tooBig":
    case "zip64":
      return MESSAGES.tooBig;
    default:
      return MESSAGES.damaged;
  }
}

export function checkFile(file: { name: string; size: number }): string | null {
  if (!/\.epub$/i.test(file.name)) return MESSAGES.notEpub;
  if (file.size > LIMITS.maxInputBytes) return MESSAGES.tooLarge(formatSize(LIMITS.maxInputBytes));
  return null;
}

export function pageSetup({ paper, margin }: Pick<Options, "paper" | "margin">): PageSetup {
  const { width, height } = PAPERS[paper];
  const side = width * MARGINS[margin].part;
  // Room for the page number below the text.
  const foot = Math.max(side, 40);
  return {
    width,
    height,
    margins: {
      top: side,
      right: side,
      bottom: foot,
      left: side,
      header: side / 2,
      footer: foot / 2 - 5,
    },
  };
}

const plainRun = (options: Options, size = options.size): RunStyle => ({
  bold: false,
  italic: false,
  underline: false,
  strike: false,
  color: null,
  highlight: null,
  size,
  family: options.font === "sans" ? "Arial" : "Georgia",
  csBold: null,
  csItalic: null,
  csSize: null,
  caps: false,
  vertAlign: "baseline",
});
const plainStyle = (own: Partial<ParagraphStyle>): ParagraphStyle => ({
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
  ...own,
});
const paragraph = (
  inlines: Paragraph["inlines"],
  run: RunStyle,
  own: Partial<ParagraphStyle>,
): Paragraph => ({
  kind: "paragraph",
  inlines,
  style: plainStyle(own),
  styleId: "",
  markStyle: run,
  label: null,
});

/** The page number at the foot of each page. */
function footer(options: Options): Block[] | null {
  if (!options.numbers) return null;
  const run = plainRun(options, 9);
  return [paragraph([{ kind: "field", field: "page", style: run }], run, { align: "center" })];
}

/** A contents page whose lines lead to their chapters. */
export function contentsBlocks(contents: readonly Entry[], options: Options): Block[] {
  const run = plainRun(options);
  const title = { ...run, bold: true, size: options.size * 1.6 };
  const lines: Block[] = [
    paragraph([{ kind: "text", text: "Contents", style: title }], title, {
      spaceAfter: options.size,
      keepNext: true,
    }),
  ];
  const add = (entries: readonly Entry[], level: number) => {
    for (const entry of entries) {
      const style = {
        ...run,
        bold: level === 0 && entry.children.length > 0,
        link: `#${entry.place}`,
      };
      lines.push(
        paragraph([{ kind: "text", text: entry.title, style }], run, {
          indentLeft: Math.min(level, 4) * options.size * 1.5,
          spaceAfter: options.size * 0.35,
        }),
      );
      add(entry.children, level + 1);
    }
  };
  add(contents, 0);
  return lines;
}

/** Counts of what the PDF cannot show. */
export interface Skipped {
  pictures: number;
  drawings: number;
  media: number;
  formulas: number;
}

export interface Composed {
  document: WordDocument;
  /** The pictures shown, by their path in the book. */
  pictures: string[];
  skipped: Skipped;
}

/** The style sheets a chapter uses, as text: its own and the files it names. */
function sheetsOf(root: HtmlElement, path: string, read: ReadFile): string[] {
  return findAll(root, "link", "style").flatMap((element) => {
    if (element.tag === "style") return [textOfStyle(element)];
    const { rel = "", href } = element.attrs;
    if (!/\bstylesheet\b/i.test(rel) || /\balternate\b/i.test(rel) || !href) return [];
    const bytes = read(resolveHref(path, href).path);
    return bytes ? [decodeFile(bytes)] : [];
  });
}
const textOfStyle = (element: HtmlElement) =>
  element.children.filter((child): child is string => typeof child === "string").join("");

/** Addresses outside the book that a link may open. */
const isOutside = (href: string) => /^(?:https?|mailto):/i.test(href);

/** The chapters as one document. `only` keeps to one chapter, for the preview. */
export function composeBook(book: Book, read: ReadFile, options: Options, only?: string): Composed {
  const page = pageSetup(options);
  const width = page.width - page.margins.left - page.margins.right;
  const height = page.height - page.margins.top - page.margins.bottom;
  const pictures = new Set<string>();
  const skipped: Skipped = { pictures: 0, drawings: 0, media: 0, formulas: 0 };
  const foot = footer(options);
  const section = (blocks: Block[]): Section => ({
    page,
    blocks,
    header: null,
    footer: foot,
    firstHeader: null,
    firstFooter: null,
    continuous: false,
  });

  const sections: Section[] = [];
  /** Places of files that show nothing lead to the next one that does. */
  let waiting: string[] = [];
  const facts = new Map<string, ReturnType<typeof pictureFacts>>();
  const chapters = only ? [only] : book.chapters;
  for (const path of chapters) {
    const bytes = read(path);
    if (!bytes) continue;
    const isPicture = /^image\/(?!svg)/.test(book.files.get(path)?.type ?? "");
    const root = isPicture
      ? parseHtml(`<img src="${encodeURI(`/${path}`)}"/>`)
      : parseHtml(decodeFile(bytes), { xhtml: true });
    const doc: HtmlDocOptions = {
      size: options.size,
      family: options.font === "sans" ? "Arial" : "Georgia",
      ownFonts: options.font === "book",
      lineSpacing: null,
      width,
      // A picture and the lines around it stay on one page.
      height: height * 0.98,
      showLinks: false,
      place: (id) => placeOf(path, id),
      link: (href) => {
        if (isOutside(href)) return href;
        if (/^[a-z][a-z0-9+.-]*:/i.test(href)) return null;
        const { path: file, id } = resolveHref(path, href);
        return book.chapters.includes(file) ? `#${placeOf(file, id)}` : null;
      },
      picture: (source) => {
        if (/^[a-z][a-z0-9+.-]*:/i.test(source)) return null;
        const target = resolveHref(path, source).path;
        if (!facts.has(target)) {
          const file = read(target);
          facts.set(target, file ? pictureFacts(file) : null);
        }
        const known = facts.get(target);
        if (!known) return null;
        return { target, width: known.width, height: known.height };
      },
    };
    const made = htmlToBlocks(root, sheetsOf(root, path, read), doc);
    for (const target of made.pictures) pictures.add(target);
    for (const key of Object.keys(skipped) as (keyof Skipped)[]) skipped[key] += made.skipped[key];
    waiting.push(placeOf(path));
    const first = made.blocks[0];
    if (!first) continue;
    if (first.kind === "paragraph") first.places = [...waiting, ...(first.places ?? [])];
    else {
      const run = plainRun(options);
      const mark = paragraph([], run, { line: { rule: "exact", value: 0.01 } });
      made.blocks.unshift({ ...mark, places: waiting });
    }
    waiting = [];
    sections.push(section(made.blocks));
  }
  if (!only && options.contents && book.contents.length > 0) {
    // After the cover, when the book opens with one: a page that is only a picture.
    const cover = sections[0]?.blocks.every(
      (block) => block.kind === "paragraph" && block.inlines.every((one) => one.kind !== "text"),
    );
    sections.splice(cover ? 1 : 0, 0, section(contentsBlocks(book.contents, options)));
  }
  return {
    document: {
      sections,
      defaultTab: 36,
      title: book.title,
      skipped: { shapes: 0, equations: 0, pictures: 0 },
      images: [...pictures],
    },
    pictures: [...pictures],
    skipped,
  };
}

/** The bookmarks of the PDF: the book's own contents. */
export const outlineOf = (contents: readonly Entry[]): OutlineItem[] =>
  contents.map(({ title, place, children }) => ({ title, place, children: outlineOf(children) }));

export const countEntries = (contents: readonly Entry[]): number =>
  contents.reduce((sum, entry) => sum + 1 + countEntries(entry.children), 0);

/** Every character of the book's text, once, and the chapter whose words fill a page best. */
export function surveyText(book: Book, read: ReadFile) {
  const characters = new Map<number, number>();
  let sample = "";
  let longest = 0;
  for (const path of book.chapters) {
    const bytes = read(path);
    if (!bytes) continue;
    const text = textOf(parseHtml(decodeFile(bytes), { xhtml: true }));
    for (const char of text) {
      const code = char.codePointAt(0) ?? 0;
      characters.set(code, (characters.get(code) ?? 0) + 1);
    }
    // The first chapter with a page or two of words, or else the longest there is.
    if (longest < 2500 && text.length > longest) {
      longest = text.length;
      sample = path;
    }
  }
  return { characters, sample };
}

export function notesFor(result: {
  cut: boolean;
  skipped: Skipped;
  missing: Record<string, number>;
  /** Pictures the browser could not read. */
  unread: number;
}): string[] {
  const { cut, skipped, missing, unread } = result;
  const notes: string[] = [];
  if (cut)
    notes.push(
      `The book is longer than ${LIMITS.maxPages.toLocaleString("en")} pages, so the PDF stops there. A smaller text size or larger paper fits more.`,
    );
  const count = (number: number, one: string, many: string) =>
    `${number.toLocaleString("en")} ${number === 1 ? one : many}`;
  const pictures = skipped.pictures + unread;
  if (pictures > 0)
    notes.push(`${count(pictures, "picture", "pictures")} could not be read and are left out.`);
  if (skipped.drawings > 0)
    notes.push(`${count(skipped.drawings, "drawing is", "drawings are")} left out.`);
  if (skipped.media > 0)
    notes.push(`${count(skipped.media, "video or sound is", "videos or sounds are")} left out.`);
  if (skipped.formulas > 0)
    notes.push(`${count(skipped.formulas, "formula is", "formulas are")} written as plain text.`);
  const scripts = scriptList(missing);
  if (scripts) notes.push(`Letters that could not be drawn show as empty boxes: ${scripts}.`);
  return notes;
}

/** "Chinese (120 characters), Tamil (4 characters)" */
export const scriptList = (missing: Record<string, number>): string =>
  Object.entries(missing)
    .sort((a, b) => b[1] - a[1])
    .map(
      ([script, count]) =>
        `${script} (${count.toLocaleString("en")} ${count === 1 ? "character" : "characters"})`,
    )
    .join(", ");

/** `My Book.epub` becomes `My Book.pdf`. */
export function outputName(inputName: string): string {
  return `${inputName.replace(/\.epub$/i, "").trim() || "book"}.pdf`;
}

export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} ${bytes === 1 ? "byte" : "bytes"}`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb < 10 ? kb.toFixed(1) : Math.round(kb)} KB`;
  const mb = kb / 1024;
  return `${mb < 10 ? mb.toFixed(1) : Math.round(mb)} MB`;
}
