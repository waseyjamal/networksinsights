import {
  attribute,
  childElement,
  childElements,
  parseXml,
  textContent,
  type XmlElement,
} from "@networksinsights/tool-sdk/xml";
import { describe, expect, it } from "vitest";
import {
  buildDocx,
  buildParagraphs,
  documentBlocks,
  type FontInfo,
  familyOf,
  groupLines,
  LIMITS,
  outputName,
  type PageContent,
  type Paragraph,
  pagesForRun,
  parsePages,
  readingOrder,
  scannedPages,
  type TextPiece,
} from "./logic";

const W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";

const font = (name: string, extra: Partial<FontInfo> = {}): FontInfo => ({
  name,
  bold: false,
  italic: false,
  serif: false,
  mono: false,
  ...extra,
});
const REGULAR = font("ABCDEF+Calibri");
const BOLD = font("ABCDEF+Calibri-Bold", { bold: true });
const ITALIC = font("ABCDEF+Calibri-Italic", { italic: true });

/** A piece of text whose width is half its size per character, roughly a real font's. */
function piece(text: string, x: number, y: number, size = 11, f = REGULAR): TextPiece {
  return { text, x, y, width: text.length * size * 0.5, size, font: f };
}

/** Lines of body text from `y`, one per string, 14 points apart. */
function body(lines: string[], y: number, x = 72, size = 11): TextPiece[] {
  return lines.map((text, index) => piece(text, x, y + index * 14, size));
}

function page(pieces: TextPiece[], extra: Partial<PageContent> = {}): PageContent {
  return { width: 612, height: 792, pieces, pictures: [], ...extra };
}

const paragraphsOf = (pieces: TextPiece[]) => buildParagraphs(readingOrder(page(pieces)));
const textOf = (paragraph: Paragraph | undefined) =>
  (paragraph?.runs ?? []).map((run) => run.text).join("");

/** A line long enough to reach the right edge of a 72-540 text block at size 11 (85 chars). */
const FULL = "x".repeat(84);

describe("pages to convert", () => {
  it("reads page ranges and refuses too many pages", () => {
    expect(parsePages("1, 3-4, 9-", 10)).toEqual({ ok: true, pages: [1, 3, 4, 9, 10] });
    expect(parsePages("5-2", 10)).toMatchObject({ ok: false });
    expect(pagesForRun("all", "", 3)).toEqual({ ok: true, pages: [1, 2, 3] });
    expect(pagesForRun("all", "", LIMITS.maxPages + 1)).toMatchObject({ ok: false });
    expect(outputName("Annual report.PDF")).toBe("Annual report.docx");
  });
});

describe("fonts", () => {
  it("names a PDF font's family as a reader knows it", () => {
    expect(familyOf(font("ABCDEF+TimesNewRomanPS-BoldMT"))).toBe("Times New Roman");
    expect(familyOf(font("ArialMT"))).toBe("Arial");
    expect(familyOf(font("Helvetica-Oblique"))).toBe("Arial");
    expect(familyOf(font("QWERTY+Calibri,Bold"))).toBe("Calibri");
    expect(familyOf(font("g_d0_f1", { serif: true }))).toBe("Times New Roman");
    expect(familyOf(font("g_d0_f2", { mono: true }))).toBe("Courier New");
  });
});

describe("lines and paragraphs", () => {
  it("puts pieces on one baseline into one line, left to right", () => {
    const lines = groupLines([
      piece("world", 120, 100.3),
      piece("Hello", 72, 100),
      piece("Next", 72, 114),
    ]);
    expect(lines).toHaveLength(2);
    expect(lines[0]?.pieces.map((p) => p.text)).toEqual(["Hello", "world"]);
  });

  it("joins the lines of a paragraph and starts a new one after extra space", () => {
    const paragraphs = paragraphsOf([
      ...body([FULL, FULL, "end of the first."], 100),
      ...body(["Second paragraph."], 100 + 2 * 14 + 26),
    ]);
    expect(paragraphs).toHaveLength(2);
    expect(textOf(paragraphs[0])).toBe(`${FULL} ${FULL} end of the first.`);
    expect(paragraphs[0]?.lineGap).toBe(14);
    expect(paragraphs[1]?.spaceBefore).toBeGreaterThan(10);
  });

  it("ends a paragraph at a short line that ends a sentence, with no extra space", () => {
    const paragraphs = paragraphsOf(body([FULL, "Done.", FULL, "Also done."], 100));
    expect(paragraphs.map(textOf)).toEqual([`${FULL} Done.`, `${FULL} Also done.`]);
  });

  it("starts a paragraph at a first-line indent, a bullet or a number", () => {
    const paragraphs = paragraphsOf([
      ...body([FULL, FULL], 100),
      piece("Indented start of a new paragraph", 100, 128),
      ...body(["• First point", "• Second point", "2. Numbered point"], 142),
    ]);
    expect(paragraphs.map(textOf)).toEqual([
      `${FULL} ${FULL}`,
      "Indented start of a new paragraph",
      "• First point",
      "• Second point",
      "2. Numbered point",
    ]);
  });

  it("puts a space where the gap between pieces shows one, and keeps bold and italic runs", () => {
    const [paragraph] = paragraphsOf([
      piece("Plain", 72, 100),
      piece("bold", 72 + 5 * 5.5 + 3, 100, 11, BOLD),
      piece("words", 72 + 9 * 5.5 + 6, 100, 11, BOLD),
      piece("and italic.", 72 + 14 * 5.5 + 9, 100, 11, ITALIC),
    ]);
    expect(paragraph?.runs.map((run) => [run.text, run.style.bold, run.style.italic])).toEqual([
      ["Plain ", false, false],
      ["bold words ", true, false],
      ["and italic.", false, true],
    ]);
  });

  it("mends a word broken across two lines, and keeps a real hyphen", () => {
    const [mended] = paragraphsOf(body([`${"y".repeat(78)} exam-`, "ple of it"], 100));
    expect(textOf(mended)).toBe(`${"y".repeat(78)} example of it`);
    const [kept] = paragraphsOf(body([`${"y".repeat(78)} COVID-`, "19 cases"], 100));
    expect(textOf(kept)).toBe(`${"y".repeat(78)} COVID-19 cases`);
  });

  it("marks centred, right-aligned and justified paragraphs", () => {
    // A full-width body line sets the text block, as the rest of a real page does.
    const block = piece(FULL, 72, 300);
    const centred = paragraphsOf([piece("A centred title line", 306 - 55, 100), block]);
    expect(centred[0]?.align).toBe("center");
    const right = paragraphsOf([piece("12 March 2026", 72 + 468 - 13 * 5.5, 100), block]);
    expect(right[0]?.align).toBe("right");
    const justified = paragraphsOf([
      ...body([FULL, FULL, FULL], 100).map((p) => ({ ...p, width: 468 })),
      piece("last line.", 72, 142),
    ]);
    expect(justified[0]?.align).toBe("both");
  });
});

describe("headings and columns", () => {
  it("makes larger short lines headings, ranked by size across the document", () => {
    const blocks = documentBlocks([
      page([
        piece("Annual Report", 72, 80, 24, BOLD),
        piece("Results", 72, 130, 16, BOLD),
        ...body([FULL, FULL, "The body text."], 160),
      ]),
      page([piece("Outlook", 72, 80, 16, BOLD), ...body(["More body text."], 110)]),
    ]);
    const headings = blocks
      .flat()
      .filter((block): block is Paragraph => block.kind === "paragraph" && block.heading > 0)
      .map((block) => [textOf(block), block.heading]);
    expect(headings).toEqual([
      ["Annual Report", 1],
      ["Results", 2],
      ["Outlook", 2],
    ]);
  });

  it("reads a two-column page column by column, after a title that crosses the gutter", () => {
    const left = [
      "Left column, first line.",
      "Left column, line two.",
      "Left column, line 3.",
      "Left column, the end.",
    ];
    const right = [
      "Right column, line one.",
      "Right column, line 2.",
      "Right column, line 3.",
      "Right column, the end.",
    ];
    const lines = readingOrder(
      page([
        piece("A title across both columns of the page", 150, 60, 18, BOLD),
        ...body(left, 100, 72),
        ...body(right, 100, 330),
      ]),
    );
    expect(lines.map((line) => line.pieces.map((p) => p.text).join(" "))).toEqual([
      "A title across both columns of the page",
      ...left,
      ...right,
    ]);
    expect(lines[1]?.regionRight).toBeLessThan(330);
  });

  it("keeps the cells of a one-column table on one line, separated by tabs", () => {
    const [row] = paragraphsOf([piece("Name", 72, 100), piece("Amount", 300, 100)]);
    expect(textOf(row)).toBe("Name\tAmount");
  });
});

describe("pictures", () => {
  it("places a picture between the paragraphs above and below it", () => {
    const [blocks] = documentBlocks([
      page([...body(["Above the picture."], 100), ...body(["Below the picture."], 400)], {
        pictures: [{ image: 0, x: 72, y: 150, width: 200, height: 150 }],
      }),
    ]);
    expect(blocks?.map((block) => (block.kind === "picture" ? "picture" : textOf(block)))).toEqual([
      "Above the picture.",
      "picture",
      "Below the picture.",
    ]);
  });

  it("counts pages with pictures and no text as scanned", () => {
    const scanned = page([], { pictures: [{ image: 0, x: 0, y: 0, width: 612, height: 792 }] });
    expect(scannedPages([scanned, page(body(["Text"], 100))])).toBe(1);
  });
});

describe("the .docx", () => {
  const pages = [
    page([piece("Annual Report", 72, 80, 24, BOLD), ...body(["Body text & <more>."], 120)]),
    page(body(["Second page."], 100), {
      pictures: [{ image: 0, x: 72, y: 200, width: 1000, height: 500 }],
    }),
  ];
  const blocks = documentBlocks(pages);
  const docx = buildDocx(
    pages.map((p, index) => ({ page: p, blocks: blocks[index] ?? [] })),
    [{ type: "png", bytes: new Uint8Array(8) }],
    { pageBreaks: true, title: "Annual <report>" },
  );
  const parsed = (path: string): XmlElement => {
    const text = docx.files[path];
    if (text === undefined) throw new Error(`no ${path}`);
    const result = parseXml(text);
    if (!result.ok) throw new Error(`${path}: ${result.error}`);
    return result.root;
  };

  it("writes every part as well-formed XML", () => {
    expect(Object.keys(docx.files).sort()).toEqual([
      "[Content_Types].xml",
      "_rels/.rels",
      "docProps/app.xml",
      "docProps/core.xml",
      "word/_rels/document.xml.rels",
      "word/document.xml",
      "word/styles.xml",
    ]);
    for (const path of Object.keys(docx.files)) expect(() => parsed(path), path).not.toThrow();
    expect(textContent(parsed("docProps/core.xml"))).toBe("Annual <report>");
  });

  it("keeps the text, the heading, the page break and the picture", () => {
    const bodyElement = childElement(parsed("word/document.xml"), W, "body") as XmlElement;
    const paragraphs = childElements(bodyElement, W, "p");
    expect(paragraphs.map((p) => textContent(p))).toEqual([
      "Annual Report",
      "Body text & <more>.",
      "Second page.",
      "",
    ]);
    const pPr = (p: XmlElement | undefined) =>
      childElement(p as XmlElement, W, "pPr") as XmlElement;
    const style = childElement(pPr(paragraphs[0]), W, "pStyle") as XmlElement;
    expect(attribute(style, W, "val")).toBe("Heading1");
    expect(childElement(pPr(paragraphs[2]), W, "pageBreakBefore")).not.toBeNull();
    expect(docx.media).toEqual([{ path: "word/media/image1.png", image: 0 }]);
    expect(docx.files["word/_rels/document.xml.rels"]).toContain('Target="media/image1.png"');
    // A picture wider than the text block is scaled down to fit it.
    expect(docx.files["word/document.xml"]).toMatch(/<wp:extent cx="(\d+)"/);
    const cx = Number(/<wp:extent cx="(\d+)"/.exec(docx.files["word/document.xml"] ?? "")?.[1]);
    expect(cx).toBeLessThanOrEqual((612 - 72) * 12_700);
    expect(docx.stats).toEqual({ pages: 2, paragraphs: 3, headings: 1, pictures: 1 });
  });

  it("sets the page size, and the body font in the document defaults", () => {
    expect(docx.files["word/document.xml"]).toContain('<w:pgSz w:w="12240" w:h="15840"/>');
    expect(docx.files["word/styles.xml"]).toContain('w:ascii="Calibri"');
    expect(docx.files["word/styles.xml"]).toContain('<w:sz w:val="22"/>');
  });
});
