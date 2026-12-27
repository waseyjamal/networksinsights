import { readFileSync, writeFileSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import { strFromU8, unzipSync } from "fflate";
import { PDFDocument, StandardFonts } from "../../../tools/node_modules/pdf-lib/cjs/index.js";
import manifest from "../../../tools/pdf/pdf-to-word/tool.config";
import { edgeURL } from "./edge";
import { collectErrors } from "./helpers";
import { makeTestPng } from "./support/test-image";
import { makeTestPdf, type TestPdf } from "./support/test-pdf";
import {
  expectNoAxeViolations,
  expectQuickFacts,
  expectStructuredData,
  openTool,
  useTheme,
  watchViolations,
} from "./tool-page";

// PDF to Word against `wrangler dev` (real CSP and headers): PDF.js, inside the tool's own worker,
// reads a PDF made here with a title, a picture, bold words, a hyphenated word and two columns.
// The downloaded .docx is unpacked and its document.xml read: the text in reading order, the
// heading, the bold run, the picture and the page break. Also: a PDF of pictures only (as a scan
// is), chosen pages, protected and damaged PDFs, and the 50 MB limit.

test.use({ baseURL: edgeURL });
test.setTimeout(180_000);

const PATH = "/pdf-to-word/";
const LIMIT = manifest.limits?.maxInputBytes ?? 0;
const file = (page: Page) => page.locator("#pdf-to-word-file");
const convert = (page: Page) => page.getByRole("button", { name: "Convert to Word" });
const summary = (page: Page) => page.locator("#pdf-to-word-summary");

async function opened(page: Page, text: string) {
  await expect(page.locator("#pdf-to-word-original")).toContainText(text, { timeout: 60_000 });
}

const LEFT = [
  "The left column starts here and runs",
  "down the page for a few lines of text",
  "before the right column begins on the",
  "same page, as in a newsletter layout.",
];
const RIGHT = [
  "The right column is read after the left",
  "one, from its top line to its last line,",
  "the order a person reads two columns in",
  "and the order this tool writes them in.",
];

/** The test PDF: page 1 has a title, a picture and two paragraphs; page 2 has two columns. */
async function reportPdf(page: Page): Promise<TestPdf> {
  const document = await PDFDocument.create();
  const regular = await document.embedFont(StandardFonts.Helvetica);
  const bold = await document.embedFont(StandardFonts.HelveticaBold);
  const png = (await makeTestPng(page, "logo.png", { width: 300, height: 200 })).buffer;
  const picture = await document.embedPng(png);

  const first = document.addPage([595, 842]);
  first.drawText("Annual Report", { x: 72, y: 770, size: 24, font: bold });
  first.drawImage(picture, { x: 72, y: 540, width: 300, height: 200 });
  const start = "Plain words come first and then ";
  first.drawText(start, { x: 72, y: 500, size: 11, font: regular });
  first.drawText("bold words", {
    x: 72 + regular.widthOfTextAtSize(start, 11),
    y: 500,
    size: 11,
    font: bold,
  });
  first.drawText("follow in the same line, which goes on to the next one where the exam-", {
    x: 72,
    y: 486,
    size: 11,
    font: regular,
  });
  first.drawText("ple ends the first paragraph.", { x: 72, y: 472, size: 11, font: regular });
  first.drawText("A second paragraph stands after a gap.", {
    x: 72,
    y: 440,
    size: 11,
    font: regular,
  });

  const second = document.addPage([595, 842]);
  second.drawText("Two Columns", { x: 220, y: 770, size: 18, font: bold });
  for (const [index, line] of LEFT.entries())
    second.drawText(line, { x: 72, y: 720 - index * 14, size: 11, font: regular });
  for (const [index, line] of RIGHT.entries())
    second.drawText(line, { x: 320, y: 720 - index * 14, size: 11, font: regular });
  return {
    name: "report.pdf",
    mimeType: "application/pdf",
    buffer: Buffer.from(await document.save()),
  };
}

/** A PDF whose only page is a picture, as a scanned page is. */
async function scanPdf(page: Page): Promise<TestPdf> {
  const document = await PDFDocument.create();
  const picture = await document.embedPng(
    (await makeTestPng(page, "scan.png", { width: 400, height: 560 })).buffer,
  );
  document.addPage([400, 560]).drawImage(picture, { x: 0, y: 0, width: 400, height: 560 });
  return {
    name: "scan.pdf",
    mimeType: "application/pdf",
    buffer: Buffer.from(await document.save()),
  };
}

interface Docx {
  files: Record<string, Uint8Array>;
  xml: string;
  /** Each paragraph of the body: its text, and its whole XML. */
  paragraphs: Array<{ text: string; xml: string }>;
}

async function download(page: Page, name: string): Promise<Docx> {
  const [saved] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Download Word file (.docx)" }).click(),
  ]);
  expect(saved.suggestedFilename()).toBe(name);
  const files = unzipSync(new Uint8Array(readFileSync((await saved.path()) ?? "")));
  const xml = strFromU8(files["word/document.xml"] ?? new Uint8Array());
  const fromXml = (text: string) =>
    text
      .replaceAll("&lt;", "<")
      .replaceAll("&gt;", ">")
      .replaceAll("&quot;", '"')
      .replaceAll("&amp;", "&");
  const paragraphs = [...xml.matchAll(/<w:p>.*?<\/w:p>|<w:p\/>/g)].map(([whole]) => ({
    xml: whole,
    text: fromXml(
      [...whole.matchAll(/<w:t[^>]*>([^<]*)<\/w:t>|<w:tab\/>/g)]
        .map((match) => (match[0] === "<w:tab/>" ? "\t" : (match[1] ?? "")))
        .join(""),
    ),
  }));
  return { files, xml, paragraphs };
}

test("rebuilds the headings, paragraphs, bold run, picture and columns, and downloads the .docx", async ({
  page,
}) => {
  const errors = collectErrors(page);
  const violations = await watchViolations(page);
  await openTool(page, PATH);
  await file(page).setInputFiles(await reportPdf(page));
  await opened(page, "report.pdf: 2 pages");
  await convert(page).click();
  await expect(summary(page)).toContainText(
    "2 pages converted: 6 paragraphs, 2 headings and 1 picture.",
    { timeout: 60_000 },
  );
  await expect(page.locator("#pdf-to-word-preview")).toContainText("Annual Report");

  const docx = await download(page, "report.docx");
  expect(docx.paragraphs.map((paragraph) => paragraph.text)).toEqual([
    "Annual Report",
    "",
    "Plain words come first and then bold words follow in the same line, which goes on to the next one where the example ends the first paragraph.",
    "A second paragraph stands after a gap.",
    "Two Columns",
    LEFT.join(" "),
    RIGHT.join(" "),
  ]);
  const [title, picture, body, , columns] = docx.paragraphs;
  expect(title?.xml).toContain('<w:pStyle w:val="Heading1"/>');
  expect(columns?.xml).toContain('<w:pStyle w:val="Heading2"/>');
  expect(columns?.xml).toContain("<w:pageBreakBefore/>");
  expect(picture?.xml).toContain("<w:drawing>");
  expect(body?.xml).toMatch(
    /<w:r><w:rPr><w:b\/><w:bCs\/><\/w:rPr><w:t xml:space="preserve">bold words /,
  );
  expect(Object.keys(docx.files).filter((path) => path.startsWith("word/media/"))).toEqual([
    "word/media/image1.png",
  ]);
  const png = docx.files["word/media/image1.png"] ?? new Uint8Array();
  expect([...png.subarray(1, 4)]).toEqual([0x50, 0x4e, 0x47]);
  expect(errors).toEqual([]);
  expect(await violations()).toEqual([]);
});

test("converts only the chosen pages, and lets the pages flow on with no page breaks", async ({
  page,
}) => {
  await openTool(page, PATH);
  await file(page).setInputFiles(await reportPdf(page));
  await opened(page, "2 pages");
  await page.locator("#pdf-to-word-which").selectOption("chosen");
  await page.locator("#pdf-to-word-pages").fill("3");
  await convert(page).click();
  await expect(page.getByRole("alert")).toHaveText("Page 3 does not exist: this PDF has 2 pages.");
  await page.locator("#pdf-to-word-pages").fill("2");
  await convert(page).click();
  await expect(summary(page)).toContainText(
    "1 page converted: 3 paragraphs, 1 heading and 0 pictures.",
    {
      timeout: 60_000,
    },
  );
  expect((await download(page, "report.docx")).paragraphs[0]?.text).toBe("Two Columns");

  await page.locator("#pdf-to-word-which").selectOption("all");
  await page.getByLabel("Start each PDF page on a new page in Word").uncheck();
  await convert(page).click();
  await expect(summary(page)).toContainText("2 pages converted", { timeout: 60_000 });
  expect((await download(page, "report.docx")).xml).not.toContain("<w:pageBreakBefore/>");
});

test("keeps a scanned page as a picture and points to OCR", async ({ page }) => {
  await openTool(page, PATH);
  await file(page).setInputFiles(await scanPdf(page));
  await opened(page, "scan.pdf: 1 page");
  await convert(page).click();
  await expect(page.getByText(/This PDF has no text, only pictures of pages/)).toBeVisible({
    timeout: 60_000,
  });
  await expect(page.getByRole("link", { name: "Open the OCR tool" })).toHaveAttribute(
    "href",
    "/ocr/",
  );
  const docx = await download(page, "scan.docx");
  expect(docx.paragraphs).toHaveLength(1);
  expect(docx.paragraphs[0]?.xml).toContain("<w:drawing>");
});

test("refuses a password-protected PDF, a damaged one and one over 50 MB", async ({
  page,
}, testInfo) => {
  await openTool(page, PATH);
  await file(page).setInputFiles(makeTestPdf("locked.pdf", 1, { encrypted: true }));
  await expect(
    page.getByText(
      "locked.pdf: This PDF is protected with a password. Remove the password first, then try again.",
    ),
  ).toBeVisible({ timeout: 60_000 });
  await file(page).setInputFiles({
    name: "broken.pdf",
    mimeType: "application/pdf",
    buffer: Buffer.from("%PDF-1.7 nothing here at all"),
  });
  await expect(
    page.getByText("broken.pdf: This PDF could not be read. It may be damaged or not a real PDF."),
  ).toBeVisible({ timeout: 60_000 });
  const over = testInfo.outputPath("over.pdf");
  writeFileSync(over, makeTestPdf("over.pdf", 1, { padding: LIMIT + 1 }).buffer);
  await file(page).setInputFiles(over);
  await expect(page.getByText("over.pdf: This file is larger than 50 MB.")).toBeVisible();
});

for (const theme of ["light", "dark"] as const) {
  test(`axe finds no violations with a result shown, ${theme} theme`, async ({ page }) => {
    await useTheme(page, theme);
    await openTool(page, PATH);
    await file(page).setInputFiles(await reportPdf(page));
    await opened(page, "2 pages");
    await convert(page).click();
    await expect(summary(page)).toContainText("2 pages converted", { timeout: 60_000 });
    await expectNoAxeViolations(page);
  });
}

test("structured data and Quick facts match the page and the manifest", async ({ page }) => {
  await openTool(page, PATH);
  await expectStructuredData(page, manifest, PATH);
  await expectQuickFacts(page, manifest);
});
