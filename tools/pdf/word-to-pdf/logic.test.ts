import "regenerator-runtime/runtime.js";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { Paragraph, Table } from "@networksinsights/tool-sdk/docx";
import fontkit from "@pdf-lib/fontkit";
import { decodePDFRawStream, PDFDict, PDFDocument, PDFName, type PDFRawStream } from "pdf-lib";
import { describe, expect, it } from "vitest";
import {
  alignGlyphs,
  checkFile,
  type FontKey,
  familyClass,
  fontsNeeded,
  formatNumber,
  glyphsAligned,
  LIMITS,
  layoutDocument,
  type Mark,
  type Measurer,
  notesFor,
  outputName,
  readDocument,
  resolvePath,
  sniff,
  type WordDocument,
} from "./logic";

const NS =
  'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";

const p = (text: string, pPr = "", rPr = "") =>
  `<w:p><w:pPr>${pPr}</w:pPr><w:r><w:rPr>${rPr}</w:rPr><w:t xml:space="preserve">${text}</w:t></w:r></w:p>`;
const cell = (text: string) => `<w:tc>${p(text)}</w:tc>`;
const SECT = `<w:sectPr><w:headerReference w:type="default" r:id="rIdH"/><w:footerReference w:type="default" r:id="rIdF"/><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="720" w:footer="720"/></w:sectPr>`;

/** A .docx's parts, as text, around the body given. */
function parts(body: string, extra: Record<string, string> = {}): Map<string, string> {
  return new Map(
    Object.entries({
      "_rels/.rels": `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="word/document.xml"/></Relationships>`,
      "word/document.xml": `<w:document ${NS}><w:body>${body}${SECT}</w:body></w:document>`,
      "word/_rels/document.xml.rels": `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rIdS" Type="${REL}/styles" Target="styles.xml"/><Relationship Id="rIdN" Type="${REL}/numbering" Target="numbering.xml"/><Relationship Id="rIdH" Type="${REL}/header" Target="header1.xml"/><Relationship Id="rIdF" Type="${REL}/footer" Target="footer1.xml"/><Relationship Id="rIdI" Type="${REL}/image" Target="media/image1.png"/></Relationships>`,
      "word/styles.xml": `<w:styles ${NS}><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri"/><w:sz w:val="22"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="160"/></w:pPr></w:pPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"/><w:style w:type="paragraph" w:styleId="Heading1"><w:basedOn w:val="Normal"/><w:pPr><w:keepNext/></w:pPr><w:rPr><w:rFonts w:ascii="Cambria" w:hAnsi="Cambria"/><w:b/><w:sz w:val="32"/></w:rPr></w:style><w:style w:type="character" w:styleId="Strong"><w:rPr><w:b/></w:rPr></w:style><w:style w:type="table" w:styleId="TableGrid"><w:tblPr><w:tblBorders><w:top w:val="single" w:sz="8"/><w:left w:val="single" w:sz="4"/><w:bottom w:val="single" w:sz="4"/><w:right w:val="single" w:sz="4"/><w:insideH w:val="single" w:sz="4"/><w:insideV w:val="single" w:sz="4"/></w:tblBorders></w:tblPr><w:pPr><w:spacing w:after="0"/></w:pPr></w:style></w:styles>`,
      "word/numbering.xml": `<w:numbering ${NS}><w:abstractNum w:abstractNumId="0"><w:lvl w:ilvl="0"><w:numFmt w:val="bullet"/><w:lvlText w:val="\uF0B7"/><w:pPr><w:ind w:left="720" w:hanging="360"/></w:pPr><w:rPr><w:rFonts w:ascii="Symbol" w:hAnsi="Symbol"/></w:rPr></w:lvl></w:abstractNum><w:abstractNum w:abstractNumId="1"><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="decimal"/><w:lvlText w:val="%1."/><w:pPr><w:ind w:left="720" w:hanging="360"/></w:pPr></w:lvl><w:lvl w:ilvl="1"><w:start w:val="1"/><w:numFmt w:val="lowerLetter"/><w:lvlText w:val="%1.%2)"/><w:pPr><w:ind w:left="1440" w:hanging="360"/></w:pPr></w:lvl></w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num><w:num w:numId="2"><w:abstractNumId w:val="1"/></w:num></w:numbering>`,
      "word/header1.xml": `<w:hdr ${NS}>${p("Company Header", '<w:jc w:val="right"/>')}</w:hdr>`,
      "word/footer1.xml": `<w:ftr ${NS}><w:p><w:r><w:t xml:space="preserve">Page </w:t></w:r><w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText> PAGE </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:t>9</w:t></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r><w:r><w:t xml:space="preserve"> of </w:t></w:r><w:fldSimple w:instr=" NUMPAGES "><w:r><w:t>9</w:t></w:r></w:fldSimple></w:p></w:ftr>`,
      ...extra,
    }),
  );
}

function read(body: string, extra: Record<string, string> = {}): WordDocument {
  const files = parts(body, extra);
  const result = readDocument((path) => files.get(path) ?? null, "Fallback title");
  if (!result.ok) throw new Error(result.problem);
  return result.document;
}

const paragraphs = (document: WordDocument) =>
  (document.sections[0]?.blocks ?? []).filter(
    (block): block is Paragraph => block.kind === "paragraph",
  );
const textOf = (paragraph: Paragraph | undefined) =>
  (paragraph?.inlines ?? []).map((inline) => (inline.kind === "text" ? inline.text : "")).join("");

/** A measurer where every character is half its size wide, and Devanagari has its own font. */
const MEASURE: Measurer = {
  width: (text, _font, size) => [...text].length * size * 0.5,
  has: (code, font) => (font.startsWith("deva") ? code >= 0x0900 && code <= 0x097f : code < 0x0900),
  metrics: () => ({ ascent: 0.8, descent: 0.2 }),
};

const texts = (marks: readonly Mark[]) =>
  marks.filter((mark): mark is Extract<Mark, { kind: "text" }> => mark.kind === "text");

describe("files", () => {
  it("takes .docx, refuses .doc and anything over 50 MB, and knows a package by its bytes", () => {
    expect(checkFile({ name: "a.docx", type: "", size: 10 })).toBeUndefined();
    expect(checkFile({ name: "a.doc", type: "", size: 10 })).toMatch(/older Word file/);
    expect(checkFile({ name: "a.pdf", type: "application/pdf", size: 10 })).toMatch(/not a Word/);
    expect(checkFile({ name: "a.docx", type: "", size: LIMITS.maxInputBytes + 1 })).toMatch(
      /50 MB/,
    );
    expect(checkFile({ name: "a.docx", type: "", size: LIMITS.maxInputBytes })).toBeUndefined();
    expect(sniff(new Uint8Array([0x50, 0x4b, 3, 4]))).toBe("zip");
    expect(sniff(new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]))).toBe("ole");
    expect(sniff(new Uint8Array([1, 2, 3, 4]))).toBe("other");
    expect(outputName("Letter.DOCX")).toBe("Letter.pdf");
    expect(resolvePath("word/", "../media/a.png")).toBe("media/a.png");
    expect(resolvePath("word/", "/word/media/b.png")).toBe("word/media/b.png");
  });
});

describe("reading a document", () => {
  it("resolves styles: defaults, a based-on chain, a character style and direct formatting", () => {
    const document = read(
      `${p("Title", '<w:pStyle w:val="Heading1"/>')}<w:p><w:r><w:t xml:space="preserve">Plain </w:t></w:r><w:r><w:rPr><w:rStyle w:val="Strong"/><w:color w:val="C00000"/></w:rPr><w:t>strong</w:t></w:r></w:p>`,
    );
    const [title, body] = paragraphs(document);
    const titleRun = title?.inlines[0];
    expect(titleRun?.kind === "text" && titleRun.style).toMatchObject({
      bold: true,
      size: 16,
      family: "Cambria",
    });
    expect(title?.style.keepNext).toBe(true);
    expect(title?.style.spaceAfter).toBe(8);
    const [plain, strong] = body?.inlines ?? [];
    expect(plain?.kind === "text" && plain.style).toMatchObject({
      bold: false,
      size: 11,
      family: "Calibri",
    });
    expect(strong?.kind === "text" && strong.style).toMatchObject({ bold: true, color: "C00000" });
    expect(document.title).toBe("Fallback title");
  });

  it("numbers lists, nests levels, and turns Symbol bullets into real ones", () => {
    const item = (text: string, num: number, level = 0) =>
      p(text, `<w:numPr><w:ilvl w:val="${level}"/><w:numId w:val="${num}"/></w:numPr>`);
    const document = read(
      [
        item("Dot", 1),
        item("One", 2),
        item("Sub a", 2, 1),
        item("Sub b", 2, 1),
        item("Two", 2),
        item("Sub again", 2, 1),
      ].join(""),
    );
    expect(paragraphs(document).map((paragraph) => paragraph.label?.text)).toEqual([
      "•",
      "1.",
      "1.a)",
      "1.b)",
      "2.",
      "2.a)",
    ]);
    const dot = paragraphs(document)[0];
    expect(dot?.style).toMatchObject({ indentLeft: 36, firstLine: -18 });
    expect(dot?.label?.style.family).toBe("Calibri");
  });

  it("reads tables with the borders of their style, spans and merged cells", () => {
    const document = read(
      `<w:tbl><w:tblPr><w:tblStyle w:val="TableGrid"/></w:tblPr><w:tblGrid><w:gridCol w:w="2000"/><w:gridCol w:w="3000"/></w:tblGrid><w:tr><w:trPr><w:tblHeader/></w:trPr>${cell("Name")}${cell("Amount")}</w:tr><w:tr><w:tc><w:tcPr><w:gridSpan w:val="2"/><w:shd w:fill="FFFF00"/></w:tcPr>${p("Both")}</w:tc></w:tr></w:tbl>`,
    );
    const table = document.sections[0]?.blocks[0] as Table;
    expect(table.columns).toEqual([100, 150]);
    expect(table.rows[0]?.header).toBe(true);
    expect(table.rows[0]?.cells[0]?.borders.top).toEqual({ width: 1, color: "000000" });
    expect(table.rows[0]?.cells[0]?.borders.right).toEqual({ width: 0.5, color: "000000" });
    expect(table.rows[1]?.cells[0]).toMatchObject({ span: 2, shading: "FFFF00" });
    const inCell = table.rows[0]?.cells[0]?.blocks[0] as Paragraph;
    expect(inCell.style.spaceAfter).toBe(0);
  });

  it("reads page setup, headers, footers, page fields and pictures, and counts what it skips", () => {
    const drawing = `<w:r><w:drawing><wp:inline xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"><wp:extent cx="1270000" cy="635000"/><a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData><pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:blipFill><a:blip r:embed="rIdI"/></pic:blipFill></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`;
    const chart = `<w:r><w:drawing><wp:inline xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"><wp:extent cx="100" cy="100"/></wp:inline></w:drawing></w:r>`;
    const math = `<m:oMath xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math"/>`;
    const document = read(`<w:p>${drawing}${chart}${math}</w:p>`);
    const section = document.sections[0];
    expect(section?.page).toMatchObject({
      width: 612,
      height: 792,
      margins: { top: 72, left: 72, header: 36 },
    });
    expect(
      paragraphs({
        ...document,
        sections: [{ ...(section as NonNullable<typeof section>), blocks: section?.header ?? [] }],
      }).map(textOf),
    ).toEqual(["Company Header"]);
    const footer = section?.footer?.[0] as Paragraph;
    expect(
      footer.inlines.map((inline) =>
        inline.kind === "field" ? `{${inline.field}}` : inline.kind === "text" ? inline.text : "",
      ),
    ).toEqual(["Page ", "{page}", " of ", "{pages}"]);
    expect(paragraphs(document)[0]?.inlines[0]).toEqual({
      kind: "image",
      target: "word/media/image1.png",
      width: 100,
      height: 50,
    });
    expect(document.images).toEqual(["word/media/image1.png"]);
    expect(document.skipped).toEqual({ shapes: 1, equations: 1, pictures: 0 });
  });

  it("refuses a document with a DOCTYPE, and one that is not WordprocessingML", () => {
    const evil = parts("");
    evil.set(
      "word/document.xml",
      `<!DOCTYPE d [<!ENTITY a "aaaa">]><w:document ${NS}><w:body/></w:document>`,
    );
    expect(readDocument((path) => evil.get(path) ?? null, "x")).toEqual({
      ok: false,
      problem: "damaged",
    });
    const other = parts("");
    other.set("word/document.xml", "<sheet/>");
    expect(readDocument((path) => other.get(path) ?? null, "x")).toEqual({
      ok: false,
      problem: "notWord",
    });
    expect(readDocument(() => null, "x")).toEqual({ ok: false, problem: "notWord" });
  });

  it("formats list numbers as Word does", () => {
    expect([1, 26, 27, 53].map((n) => formatNumber(n, "lowerLetter"))).toEqual([
      "a",
      "z",
      "aa",
      "aaa",
    ]);
    expect([4, 9, 14, 1994].map((n) => formatNumber(n, "upperRoman"))).toEqual([
      "IV",
      "IX",
      "XIV",
      "MCMXCIV",
    ]);
    expect(formatNumber(7, "decimalZero")).toBe("07");
  });
});

describe("fonts", () => {
  it("chooses a Noto family for each Word font, and loads only the fonts the text needs", () => {
    expect(
      ["Calibri", "Arial", "Times New Roman", "Cambria", "Courier New", "Consolas", "Mangal"].map(
        familyClass,
      ),
    ).toEqual(["sans", "sans", "serif", "serif", "mono", "mono", "sans"]);
    const document = read(
      `${p("हिन्दी", "", "<w:b/>")}${p("Plain ▪ text")}${p("Title", '<w:pStyle w:val="Heading1"/>')}`,
    );
    expect(fontsNeeded(document)).toEqual([
      "deva-bold",
      "mono",
      "sans",
      "serif-bold",
    ] satisfies FontKey[]);
  });

  it("pads glyphs so fontkit's subset of Noto Sans keeps every glyph whole", async () => {
    const path = fileURLToPath(
      new URL(
        "../../node_modules/@expo-google-fonts/noto-sans/400Regular/NotoSans_400Regular.ttf",
        import.meta.url,
      ),
    );
    const original = new Uint8Array(readFileSync(path));
    expect(glyphsAligned(original)).toBe(false);
    const aligned = alignGlyphs(original);
    expect(glyphsAligned(aligned)).toBe(true);
    expect(alignGlyphs(aligned)).toBe(aligned);

    const source = fontkit.create(Buffer.from(original));
    const document = await PDFDocument.create();
    document.registerFontkit(fontkit);
    const font = await document.embedFont(aligned, { subset: true });
    const text = "Company Header, quick jumps over 2026";
    document.addPage().drawText(text, { font, size: 12, x: 20, y: 500 });
    const saved = await PDFDocument.load(await document.save());
    const descriptor = saved.context
      .enumerateIndirectObjects()
      .map(([, object]) => object)
      .find(
        (object): object is PDFDict =>
          object instanceof PDFDict && object.has(PDFName.of("FontFile2")),
      );
    const stream = saved.context.lookup(descriptor?.get(PDFName.of("FontFile2"))) as PDFRawStream;
    const subset = fontkit.create(Buffer.from(decodePDFRawStream(stream).decode()));
    // Every glyph of the subset draws exactly the outline it has in the original font.
    const wanted = new Set(source.glyphsForString(text).map((glyph) => glyph.path.toSVG()));
    const found = new Set<string>();
    for (let id = 1; id < subset.numGlyphs; id++) found.add(subset.getGlyph(id).path.toSVG());
    expect(found).toEqual(wanted);
  });
});

describe("layout", () => {
  const long = "word ".repeat(200).trim();

  it("breaks lines to the width, justifies all but the last, and keeps the last line ragged", () => {
    const document = read(p(long, '<w:jc w:val="both"/>'));
    const [page] = layoutDocument(document, MEASURE, { maxPages: 10 }).pages;
    const body = texts(page?.marks ?? []).filter((mark) => mark.text.startsWith("word"));
    const lines = [...new Set(body.map((mark) => mark.y))];
    // 468 points of text at 5.5 points a character: 17 words of 27.5 points fit a line.
    expect(lines.length).toBe(Math.ceil(200 / 17));
    const firstLine = body.filter((mark) => mark.y === lines[0]);
    const lastWord = firstLine.at(-1);
    expect((lastWord?.x ?? 0) + 22).toBeCloseTo(540, 5);
    const lastLine = body.filter((mark) => mark.y === lines.at(-1));
    // The last line is not stretched, so its words stay one text mark with plain spaces.
    expect(lastLine.map((mark) => mark.text)).toEqual([
      Array(200 - 11 * 17)
        .fill("word")
        .join(" "),
    ]);
  });

  it("joins the words of a line that is not stretched into one text mark", () => {
    const document = read(p("one two three"));
    const [page] = layoutDocument(document, MEASURE, { maxPages: 10 }).pages;
    expect(texts(page?.marks ?? []).map((mark) => mark.text)).toContain("one two three");
  });

  it("flows onto new pages, numbers them in the footer, and repeats header rows", () => {
    const rows = Array.from(
      { length: 120 },
      (_, index) => `<w:tr>${cell(`Row ${index + 1}`)}${cell("x")}</w:tr>`,
    ).join("");
    const document = read(
      `${p(long)}<w:tbl><w:tblPr><w:tblStyle w:val="TableGrid"/></w:tblPr><w:tblGrid><w:gridCol w:w="3000"/><w:gridCol w:w="3000"/></w:tblGrid><w:tr><w:trPr><w:tblHeader/></w:trPr>${cell("Name")}${cell("Value")}</w:tr>${rows}</w:tbl>`,
    );
    const result = layoutDocument(document, MEASURE, { maxPages: 10 });
    expect(result.pages.length).toBe(3);
    result.pages.forEach((page, index) => {
      const all = texts(page.marks).map((mark) => mark.text);
      expect(all).toContain(`Page ${index + 1} of 3`);
      expect(all).toContain("Company Header");
      if (index > 0) expect(all).toContain("Name Value".split(" ")[0]);
    });
    expect(result.cut).toBe(false);
    expect(layoutDocument(document, MEASURE, { maxPages: 2 })).toMatchObject({ cut: true });
  });

  it("starts a page at a page break, and keeps a heading with the paragraph after it", () => {
    const filler = Array.from({ length: 38 }, () => p("Filler line")).join("");
    const document = read(
      `${p("Before")}<w:p><w:r><w:br w:type="page"/></w:r></w:p>${p("After")}${filler}${p("Heading", '<w:pStyle w:val="Heading1"/>')}${p("Its text")}`,
    );
    const pages = layoutDocument(document, MEASURE, { maxPages: 10 }).pages.map((page) =>
      texts(page.marks).map((mark) => mark.text),
    );
    expect(pages[0]).toContain("Before");
    expect(pages[1]?.[2]).toBe("After");
    const headingPage = pages.findIndex((page) => page.includes("Heading"));
    expect(pages[headingPage]).toContain("Its text");
  });

  it("draws Devanagari with its own font, with its words marked for copying, and counts scripts it cannot draw", () => {
    const document = read(p("नमस्ते दुनिया and தமிழ்"));
    const result = layoutDocument(document, MEASURE, { maxPages: 10 });
    const marks = texts(result.pages[0]?.marks ?? []);
    const hindi = marks.filter((mark) => mark.font === "deva");
    expect(hindi.map((mark) => mark.text)).toEqual(["नमस्ते", "दुनिया"]);
    expect(hindi.every((mark) => mark.actualText)).toBe(true);
    expect(result.missing).toEqual({ Tamil: 5 });
    expect(
      notesFor({
        missing: result.missing,
        skipped: { shapes: 2, equations: 0, pictures: 1 },
        cut: false,
      }),
    ).toEqual([
      "This tool has no font for some of the text, so it shows as empty boxes: Tamil (5 characters). It draws English and other Latin, Greek and Cyrillic text, and Hindi and other Devanagari text.",
      "2 text boxes, shapes or charts were left out.",
      "1 picture is in a format the browser cannot draw (such as EMF or WMF), shown as a grey box.",
    ]);
  });

  it("places a picture in its line, scaled down to fit the page width", () => {
    const wide = `<w:p><w:r><w:drawing><wp:inline xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"><wp:extent cx="12700000" cy="6350000"/><a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData><a:blip r:embed="rIdI"/></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>`;
    const [page] = layoutDocument(read(wide), MEASURE, { maxPages: 10 }).pages;
    const image = page?.marks.find((mark) => mark.kind === "image");
    expect(image).toMatchObject({
      kind: "image",
      x: 72,
      width: 468,
      height: 234,
      target: "word/media/image1.png",
    });
  });
});
