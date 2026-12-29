import { describe, expect, it } from "vitest";
import { layoutDocument, type Mark, toPdfPages } from "./doc-layout";
import type { Block, Paragraph, Table, WordDocument } from "./docx";
import { parseHtml } from "./html";
import { type HtmlDocOptions, htmlToBlocks, markerOf } from "./html-doc";
import type { Measurer } from "./pdf-fonts";

const OPTIONS: HtmlDocOptions = {
  size: 12,
  family: "Georgia",
  ownFonts: true,
  lineSpacing: null,
  width: 400,
  height: 600,
  picture: (source) =>
    source === "a.png" ? { target: "img/a.png", width: 160, height: 80 } : null,
  link: (href) => (href.startsWith("javascript:") ? null : href),
  place: (id) => `c1:${id}`,
  showLinks: false,
};
const read = (html: string, sheets: string[] = [], options: Partial<HtmlDocOptions> = {}) =>
  htmlToBlocks(parseHtml(html), sheets, { ...OPTIONS, ...options });
const words = (block: Block | undefined) =>
  block?.kind === "paragraph"
    ? block.inlines.map((one) => (one.kind === "text" ? one.text : `[${one.kind}]`)).join("")
    : "[table]";
const texts = (html: string, sheets?: string[]) => read(html, sheets).blocks.map(words);
const paragraph = (html: string, index = 0, sheets: string[] = []) =>
  read(html, sheets).blocks[index] as Paragraph;

/** Every character half its size wide. */
const MEASURE: Measurer = {
  width: (text, _font, size) => [...text].length * size * 0.5,
  has: () => true,
  metrics: () => ({ ascent: 0.8, descent: 0.2 }),
};
function pagesOf(blocks: Block[], height = 700) {
  const document: WordDocument = {
    sections: [
      {
        page: {
          width: 500,
          height,
          margins: { top: 50, right: 50, bottom: 50, left: 50, header: 20, footer: 20 },
        },
        blocks,
        header: null,
        footer: null,
        firstHeader: null,
        firstFooter: null,
        continuous: false,
      },
    ],
    defaultTab: 36,
    title: "",
    skipped: { shapes: 0, equations: 0, pictures: 0 },
    images: [],
  };
  return layoutDocument(document, MEASURE, { maxPages: 50 });
}

describe("htmlToBlocks", () => {
  it("joins spaces as a browser does", () => {
    expect(texts("<p> one\n  <b> two</b> <i>three</i> </p>\n<p>four</p>")).toEqual([
      "one two three",
      "four",
    ]);
    expect(texts("a<br>b<div>c</div>d")).toEqual(["a[break]b", "c", "d"]);
    expect(texts("<pre>a  b\nc</pre>")).toEqual(["a  b[break]c"]);
  });

  it("follows the size, weight and place a style gives", () => {
    const title = paragraph("<h1>T</h1><p>x</p>");
    expect(title.style.keepNext).toBe(true);
    expect(title.inlines[0]).toMatchObject({ style: { bold: true, size: 24 } });
    const styled = paragraph('<p class="c">x<sup>2</sup></p>', 0, [
      ".c{text-align:center;text-indent:2em;margin:0 0 6pt;color:#c00;font-family:Arial,sans-serif}",
    ]);
    expect(styled.style).toMatchObject({ align: "center", firstLine: 24 });
    // A CSS point is measured against 16px of plain text: 12-point text makes them equal.
    expect(styled.style.spaceAfter).toBeCloseTo(6);
    expect(styled.inlines[0]).toMatchObject({ style: { color: "CC0000", family: "Arial" } });
    expect(styled.inlines[1]).toMatchObject({ style: { vertAlign: "superscript" } });
  });

  it("puts each number and bullet before its item, one level in", () => {
    const { blocks } = read(
      "<ol start=3><li>a<li>b<ul><li>c</ul></ol><ol style='list-style-type:lower-roman'><li>d</ol>",
    );
    const labels = blocks.map((block) => (block as Paragraph).label?.text);
    expect(labels).toEqual(["3.", "4.", "\u25e6", "i."]);
    expect((blocks[2] as Paragraph).style.indentLeft).toBeGreaterThan(
      (blocks[1] as Paragraph).style.indentLeft,
    );
    expect(markerOf("upper-latin", 27)).toBe("AA.");
  });

  it("shows known pictures at their size and names the others", () => {
    const { blocks, pictures, skipped } = read(
      '<img src="a.png"><p><img src="http://t.example/x.gif" alt="Logo"></p><img src=a.png width=2000>',
    );
    expect(pictures).toEqual(["img/a.png"]);
    expect(skipped.pictures).toBe(1);
    expect((blocks[0] as Paragraph).inlines[0]).toMatchObject({ width: 120, height: 60 });
    expect(words(blocks[1])).toBe("[Logo]");
  });

  it("keeps links and the places they go to, and never one that runs", () => {
    const { blocks } = read(
      '<p id="top"><a href="#end">go</a><a href="javascript:alert(1)">no</a></p><a id="end"></a><p>z</p>',
    );
    const first = blocks[0] as Paragraph;
    expect(first.places).toEqual(["c1:top"]);
    expect(first.inlines[0]).toMatchObject({ style: { link: "#end" } });
    expect(first.inlines[1]).toMatchObject({ text: "no" });
    expect((first.inlines[1] as { style: { link?: string } }).style.link).toBeUndefined();
    expect((blocks[1] as Paragraph).places).toEqual(["c1:end"]);
  });

  it("gives a column of a table room for its widest word", () => {
    const wide = (word: string) => {
      const { blocks } = read(
        `<table border=1><tr><td>${word}</td><td>${"some words ".repeat(60)}</td></tr></table>`,
      );
      return (blocks.at(-1) as Table).columns[0] ?? 0;
    };
    // The letters of Noto Sans at 12 points, and more for the padding: "Monday" was broken in two.
    expect(wide("Monday")).toBeGreaterThan(44);
    expect(wide("WWWWWW")).toBeGreaterThan(6 * 0.93 * 12);
  });

  it("makes a table with spans, borders and a header", () => {
    const { blocks } = read(
      "<table border=1><thead><tr><th colspan=2>H</th></tr></thead><tr><td rowspan=2>a</td><td>b</td></tr><tr><td>c</td></tr></table>",
    );
    const table = blocks.at(-1) as Table;
    expect(table.columns).toHaveLength(2);
    expect(table.rows.map((row) => row.header)).toEqual([true, false, false]);
    expect(table.rows[0]?.cells[0]).toMatchObject({ span: 2, merge: "none" });
    expect(table.rows[2]?.cells.map((cell) => cell.merge)).toEqual(["continue", "none"]);
    expect(table.rows[1]?.cells[0]?.borders.top).toEqual({ width: 0.75, color: "808080" });
  });

  it("reads a table that only holds things in place as plain blocks", () => {
    expect(
      texts(
        "<table><tr><td><p>a</p></td></tr><tr><td><table><tr><td>b</td></tr></table></td></tr></table>",
      ),
    ).toEqual(["a", "b"]);
  });

  it("leaves out what is hidden, and never prints white on white", () => {
    expect(
      texts('<p>a</p><p style="display:none">b</p><div hidden>c</div><script>d</script>'),
    ).toEqual(["a"]);
    const color = (html: string, index = 0) =>
      (paragraph(html, index).inlines[0] as { style: { color: string | null } }).style.color;
    expect(color('<p style="color:#fff">a</p>')).toBeNull();
    expect(color('<div style="background:#036"><p style="color:#fff">a</p></div>')).toBe("FFFFFF");
  });

  it("starts a page where the document says to", () => {
    const { blocks } = read('<p>a</p><div style="page-break-before:always"><p>b</p></div>');
    expect((blocks[1] as Paragraph).style.pageBreakBefore).toBe(true);
  });
});

describe("the pages", () => {
  const of = <Kind extends Mark["kind"]>(marks: readonly Mark[], kind: Kind) =>
    marks.filter((mark): mark is Extract<Mark, { kind: Kind }> => mark.kind === kind);

  it("mark where links lie and where places are", () => {
    const { blocks } = read('<p><a href="#end">go there</a></p><p id="end">z</p>');
    const marks = pagesOf(blocks).pages[0]?.marks ?? [];
    expect(of(marks, "link")).toMatchObject([{ x: 50, width: 48, target: "#end" }]);
    expect(of(marks, "place").map((mark) => mark.name)).toEqual(["c1:end"]);
    // Neither is drawn.
    const drawn = toPdfPages([{ width: 1, height: 1, marks }])[0]?.marks ?? [];
    expect(new Set(drawn.map((mark) => mark.kind))).toEqual(new Set(["text"]));
  });

  it("cut a table row taller than a page between two lines and lose no words", () => {
    const lines = Array.from({ length: 120 }, (_, index) => `line${index}`);
    const { blocks } = read(
      `<table border=1><tr><td>side</td><td>${lines.join("<br>")}</td></tr></table>`,
    );
    const { pages, cut } = pagesOf(blocks);
    expect(cut).toBe(false);
    expect(pages.length).toBeGreaterThan(2);
    const shown = pages.flatMap((page) => of(page.marks, "text").map((mark) => mark.text.trim()));
    expect(shown.filter((text) => text.startsWith("line"))).toEqual(lines);
    for (const page of pages)
      for (const mark of of(page.marks, "text")) {
        expect(mark.y).toBeLessThanOrEqual(650.01);
        expect(mark.y - mark.size).toBeGreaterThanOrEqual(45);
      }
  });

  it("fill a coloured box with no stripes between its paragraphs", () => {
    const { blocks } = read('<div style="background:#eee"><p>a</p><p>b</p></div>');
    const rects = of(pagesOf(blocks).pages[0]?.marks ?? [], "rect").sort((a, b) => a.y - b.y);
    expect(rects.length).toBe(3);
    rects.slice(1).forEach((rect, index) => {
      const above = rects[index];
      expect(rect.y).toBeCloseTo((above?.y ?? 0) + (above?.height ?? 0));
    });
  });
});
