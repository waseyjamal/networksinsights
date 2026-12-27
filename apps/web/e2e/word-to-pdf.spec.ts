import { readFileSync, writeFileSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import { strToU8, zipSync } from "fflate";
import {
  decodePDFRawStream,
  PDFArray,
  PDFDocument,
  type PDFRawStream,
} from "../../../tools/node_modules/pdf-lib/cjs/index.js";
import manifest from "../../../tools/pdf/word-to-pdf/tool.config";
import { edgeURL } from "./edge";
import { collectErrors } from "./helpers";
import { makeTestPng } from "./support/test-image";
import { pdfImageCounts, pdfPages, pdfTexts } from "./support/test-pdf";
import {
  expectNoAxeViolations,
  expectQuickFacts,
  expectStructuredData,
  openTool,
  useTheme,
  watchViolations,
} from "./tool-page";

// Word to PDF Converter against `wrangler dev` (real CSP and headers): a .docx made here with a
// heading, bold and italic runs, Hindi, a list, a table, a picture, a header and a footer with
// page numbers becomes a PDF that pdf-lib and PDF.js read back. Hindi must be shaped (fewer
// glyphs than letters) and carry its words in typed order (ActualText). Also: what the PDF cannot
// show is named, and old, protected, damaged, oversized and zip-bomb files are refused.

test.use({ baseURL: edgeURL });
test.setTimeout(180_000);

const PATH = "/word-to-pdf/";
const LIMIT = manifest.limits?.maxInputBytes ?? 0;
const file = (page: Page) => page.locator("#word-to-pdf-file");
const convert = (page: Page) => page.getByRole("button", { name: "Convert to PDF" });
const summary = (page: Page) => page.locator("#word-to-pdf-summary");

const NS =
  'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const HINDI = ["नमस्ते", "दुनिया", "क्षत्रिय"];

const p = (text: string, pPr = "", rPr = "") =>
  `<w:p><w:pPr>${pPr}</w:pPr><w:r><w:rPr>${rPr}</w:rPr><w:t xml:space="preserve">${text}</w:t></w:r></w:p>`;
const item = (text: string, num: number) =>
  p(text, `<w:numPr><w:ilvl w:val="0"/><w:numId w:val="${num}"/></w:numPr>`);
const cell = (text: string) => `<w:tc>${p(text)}</w:tc>`;
const picture = `<w:p><w:r><w:drawing><wp:inline xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"><wp:extent cx="2540000" cy="1693333"/><a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:blipFill><a:blip r:embed="rIdImage"/></pic:blipFill></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>`;
const chart = `<w:p><w:r><w:drawing><wp:inline xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"><wp:extent cx="2540000" cy="1693333"/></wp:inline></w:drawing></w:r></w:p>`;

/** A .docx made of the body given, with styles, two lists, a header, a footer and a picture. */
function docx(name: string, body: string, png?: Buffer) {
  const files: Record<string, Uint8Array> = {
    "[Content_Types].xml": strToU8(
      `<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`,
    ),
    "_rels/.rels": strToU8(
      `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="word/document.xml"/></Relationships>`,
    ),
    "word/document.xml": strToU8(
      `<?xml version="1.0" encoding="UTF-8"?><w:document ${NS}><w:body>${body}<w:sectPr><w:headerReference w:type="default" r:id="rIdHeader"/><w:footerReference w:type="default" r:id="rIdFooter"/><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="708" w:footer="708"/></w:sectPr></w:body></w:document>`,
    ),
    "word/_rels/document.xml.rels": strToU8(
      `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rIdStyles" Type="${REL}/styles" Target="styles.xml"/><Relationship Id="rIdNumbering" Type="${REL}/numbering" Target="numbering.xml"/><Relationship Id="rIdHeader" Type="${REL}/header" Target="header1.xml"/><Relationship Id="rIdFooter" Type="${REL}/footer" Target="footer1.xml"/><Relationship Id="rIdImage" Type="${REL}/image" Target="media/image1.png"/></Relationships>`,
    ),
    "word/styles.xml": strToU8(
      `<w:styles ${NS}><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri"/><w:sz w:val="22"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="160" w:line="259" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style><w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:pPr><w:keepNext/></w:pPr><w:rPr><w:rFonts w:ascii="Cambria" w:hAnsi="Cambria"/><w:b/><w:sz w:val="32"/></w:rPr></w:style><w:style w:type="table" w:styleId="TableGrid"><w:name w:val="Table Grid"/><w:tblPr><w:tblBorders><w:top w:val="single" w:sz="4"/><w:left w:val="single" w:sz="4"/><w:bottom w:val="single" w:sz="4"/><w:right w:val="single" w:sz="4"/><w:insideH w:val="single" w:sz="4"/><w:insideV w:val="single" w:sz="4"/></w:tblBorders></w:tblPr><w:pPr><w:spacing w:after="0"/></w:pPr></w:style></w:styles>`,
    ),
    "word/numbering.xml": strToU8(
      `<w:numbering ${NS}><w:abstractNum w:abstractNumId="0"><w:lvl w:ilvl="0"><w:numFmt w:val="bullet"/><w:lvlText w:val="\uF0B7"/><w:pPr><w:ind w:left="720" w:hanging="360"/></w:pPr><w:rPr><w:rFonts w:ascii="Symbol" w:hAnsi="Symbol"/></w:rPr></w:lvl></w:abstractNum><w:abstractNum w:abstractNumId="1"><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="decimal"/><w:lvlText w:val="%1."/><w:pPr><w:ind w:left="720" w:hanging="360"/></w:pPr></w:lvl></w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num><w:num w:numId="2"><w:abstractNumId w:val="1"/></w:num></w:numbering>`,
    ),
    "word/header1.xml": strToU8(
      `<w:hdr ${NS}>${p("Quarterly Header", '<w:jc w:val="right"/>')}</w:hdr>`,
    ),
    "word/footer1.xml": strToU8(
      `<w:ftr ${NS}><w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:t xml:space="preserve">Page </w:t></w:r><w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> PAGE </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:t>1</w:t></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r><w:r><w:t xml:space="preserve"> of </w:t></w:r><w:fldSimple w:instr=" NUMPAGES "><w:r><w:t>1</w:t></w:r></w:fldSimple></w:p></w:ftr>`,
    ),
  };
  if (png) files["word/media/image1.png"] = new Uint8Array(png);
  return {
    name,
    mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    buffer: Buffer.from(zipSync(files)),
  };
}

const REPORT_BODY = [
  p("Annual Report", '<w:pStyle w:val="Heading1"/>'),
  `<w:p><w:r><w:t xml:space="preserve">Plain words, </w:t></w:r><w:r><w:rPr><w:b/></w:rPr><w:t xml:space="preserve">bold words</w:t></w:r><w:r><w:t xml:space="preserve"> and </w:t></w:r><w:r><w:rPr><w:i/></w:rPr><w:t>italic words</w:t></w:r><w:r><w:t>.</w:t></w:r></w:p>`,
  p(HINDI.join(" ")),
  item("First point", 1),
  item("Second point", 1),
  item("Step one", 2),
  item("Step two", 2),
  `<w:tbl><w:tblPr><w:tblStyle w:val="TableGrid"/></w:tblPr><w:tblGrid><w:gridCol w:w="3000"/><w:gridCol w:w="3000"/></w:tblGrid><w:tr>${cell("Item")}${cell("Amount")}</w:tr><w:tr>${cell("Rent")}${cell("12,000")}</w:tr></w:tbl>`,
  picture,
  '<w:p><w:r><w:br w:type="page"/></w:r></w:p>',
  p("The second page."),
].join("");

async function download(page: Page, name: string): Promise<Buffer> {
  const [saved] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Download PDF" }).click(),
  ]);
  expect(saved.suggestedFilename()).toBe(name);
  return readFileSync((await saved.path()) ?? "");
}

/** Each ActualText span of a page's content: its text, and how many glyphs it draws. */
async function actualTexts(buffer: Buffer): Promise<Array<{ text: string; glyphs: number }>> {
  const document = await PDFDocument.load(buffer);
  const found: Array<{ text: string; glyphs: number }> = [];
  for (const page of document.getPages()) {
    const contents = page.node.Contents();
    const streams = contents instanceof PDFArray ? contents.asArray() : contents ? [contents] : [];
    for (const ref of streams) {
      const stream = document.context.lookup(ref) as PDFRawStream;
      const content = Buffer.from(decodePDFRawStream(stream).decode()).toString("latin1");
      for (const match of content.matchAll(
        /\/ActualText <FEFF([0-9A-F]*)>[\s\S]*?<([0-9A-F]*)> Tj[\s\S]*?EMC/gi,
      )) {
        const hex = match[1] ?? "";
        let text = "";
        for (let at = 0; at < hex.length; at += 4)
          text += String.fromCharCode(Number.parseInt(hex.slice(at, at + 4), 16));
        found.push({ text, glyphs: (match[2] ?? "").length / 4 });
      }
    }
  }
  return found;
}

const sortedLetters = (text: string) =>
  [...text]
    .filter((char) => /\p{Script=Devanagari}/u.test(char))
    .sort()
    .join("");

test("turns headings, Hindi, lists, a table, a picture, a header and page numbers into a PDF", async ({
  page,
}) => {
  const errors = collectErrors(page);
  const violations = await watchViolations(page);
  await openTool(page, PATH);
  const png = await makeTestPng(page, "chart.png", { width: 300, height: 200 });
  await file(page).setInputFiles(docx("report.docx", REPORT_BODY, png.buffer));
  await expect(page.locator("#word-to-pdf-original")).toContainText("report.docx");
  await convert(page).click();
  await expect(summary(page)).toContainText("2 pages: report.pdf,", { timeout: 90_000 });
  await expect(page.locator("#word-to-pdf-notes")).toHaveCount(0);

  const pdf = await download(page, "report.pdf");
  expect(await pdfPages(pdf)).toEqual([
    { width: 595, height: 842, rotation: 0 },
    { width: 595, height: 842, rotation: 0 },
  ]);
  expect(await pdfImageCounts(pdf)).toEqual([1, 0]);
  // PDF.js gives each drawn run as an item; the helper joins them with spaces.
  const [first, second] = (await pdfTexts(pdf)).map((text) => text.replace(/\s+/g, " "));
  for (const words of [
    "Quarterly Header",
    "Annual Report",
    "Plain words, bold words and italic words",
    "First point",
    "Step two",
    "Item",
    "12,000",
    "Page 1 of 2",
  ])
    expect(first, words).toContain(words);
  expect(first).toMatch(/•\s*First point/);
  expect(first).toMatch(/2\.\s*Step two/);
  expect(second).toContain("The second page.");
  expect(second).toContain("Page 2 of 2");

  // Hindi: shaped (a conjunct draws fewer glyphs than it has letters), with its words in typed
  // order as ActualText, and every one of its letters found by PDF.js.
  const spans = await actualTexts(pdf);
  expect(spans.map((span) => span.text)).toEqual(HINDI);
  const conjunct = spans.find((span) => span.text === "क्षत्रिय");
  expect(conjunct?.glyphs).toBeLessThan([..."क्षत्रिय"].length);
  expect(sortedLetters(first ?? "")).toBe(sortedLetters(HINDI.join("")));
  expect(errors).toEqual([]);
  expect(await violations()).toEqual([]);
});

test("names what the PDF cannot show: another script and a chart", async ({ page }) => {
  await openTool(page, PATH);
  await file(page).setInputFiles(docx("notes.docx", `${p("Tamil: தமிழ்")}${chart}`));
  await convert(page).click();
  await expect(summary(page)).toContainText("1 page: notes.pdf,", { timeout: 90_000 });
  const notes = page.locator("#word-to-pdf-notes li");
  await expect(notes).toHaveText([
    "This tool has no font for some of the text, so it shows as empty boxes: Tamil (5 characters). It draws English and other Latin, Greek and Cyrillic text, and Hindi and other Devanagari text.",
    "1 text box, shape or chart was left out.",
  ]);
});

/** A .docx whose index says its document part is 10 bytes, though it unpacks to far more. */
function bombDocx() {
  const file = docx("bomb.docx", p("x".repeat(5000)));
  const bytes = file.buffer;
  const name = Buffer.from("word/document.xml");
  for (let at = 0; at < bytes.length - 46; at++) {
    if (bytes.readUInt32LE(at) !== 0x02014b50) continue;
    const length = bytes.readUInt16LE(at + 28);
    if (bytes.subarray(at + 46, at + 46 + length).equals(name)) bytes.writeUInt32LE(10, at + 24);
  }
  return file;
}

test("refuses an old .doc, a protected file, a damaged one, a zip bomb and one over 50 MB", async ({
  page,
}, testInfo) => {
  await openTool(page, PATH);
  await file(page).setInputFiles({
    name: "old.doc",
    mimeType: "application/msword",
    buffer: Buffer.from("old"),
  });
  await expect(page.getByText("old.doc: This is an older Word file (.doc).")).toBeVisible();

  const ole = Buffer.alloc(1024);
  Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]).copy(ole);
  await file(page).setInputFiles({ name: "locked.docx", mimeType: "", buffer: ole });
  await convert(page).click();
  await expect(page.getByRole("alert")).toHaveText(
    "locked.docx: This Word file is protected with a password, or it is an older .doc file. Remove the password, or save it as .docx, then try again.",
    { timeout: 60_000 },
  );

  await file(page).setInputFiles({
    name: "broken.docx",
    mimeType: "",
    buffer: Buffer.from("not a zip at all"),
  });
  await convert(page).click();
  await expect(page.getByRole("alert")).toHaveText(
    "broken.docx: This file is not a Word document (.docx).",
    {
      timeout: 60_000,
    },
  );

  await file(page).setInputFiles(bombDocx());
  await convert(page).click();
  await expect(page.getByRole("alert")).toHaveText(
    "bomb.docx: A part of this file unpacks to more than it says, so it was not opened.",
    { timeout: 60_000 },
  );

  const over = testInfo.outputPath("over.docx");
  writeFileSync(over, Buffer.alloc(LIMIT + 1));
  await file(page).setInputFiles(over);
  await expect(page.getByText("over.docx: This file is larger than 50 MB.")).toBeVisible();
  await expect(convert(page)).toHaveCount(0);
});

for (const theme of ["light", "dark"] as const) {
  test(`axe finds no violations with a result and notes shown, ${theme} theme`, async ({
    page,
  }) => {
    await useTheme(page, theme);
    await openTool(page, PATH);
    await file(page).setInputFiles(docx("notes.docx", `${p("Tamil: தமிழ்")}${chart}`));
    await convert(page).click();
    await expect(summary(page)).toContainText("1 page", { timeout: 90_000 });
    await expectNoAxeViolations(page);
  });
}

test("structured data and Quick facts match the page and the manifest", async ({ page }) => {
  await openTool(page, PATH);
  await expectStructuredData(page, manifest, PATH);
  await expectQuickFacts(page, manifest);
});
