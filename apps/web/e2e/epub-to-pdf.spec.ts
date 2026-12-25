import { readFileSync, writeFileSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import { strToU8, type Zippable, zipSync } from "fflate";
import {
  PDFDict,
  PDFDocument,
  PDFHexString,
  PDFName,
} from "../../../tools/node_modules/pdf-lib/cjs/index.js";
import manifest from "../../../tools/pdf/epub-to-pdf/tool.config";
import { edgeURL } from "./edge";
import { collectErrors } from "./helpers";
import { makeTestPng, padTo } from "./support/test-image";
import { pdfImageCounts, pdfPages, pdfTexts } from "./support/test-pdf";
import {
  expectNoAxeViolations,
  expectQuickFacts,
  expectStructuredData,
  openTool,
  useTheme,
  watchViolations,
} from "./tool-page";

// EPUB to PDF against `wrangler dev` (real CSP and headers). The book is made here: two chapters with a
// table, a list, a picture, Hindi, a link between chapters and a script that must never run. The PDF is
// read back with pdf-lib (bookmarks, links, page size) and PDF.js (words, pictures).

test.use({ baseURL: edgeURL });
test.setTimeout(180_000);

const ID = "epub-to-pdf";
const PATH = `/${ID}/`;
const LIMIT = manifest.limits?.maxInputBytes ?? 0;
const part = (page: Page, name: string) => page.locator(`#${ID}-${name}`);
const make = (page: Page) => page.getByRole("button", { name: "Download PDF" });

const page1 = `<h1 id="top">The First Morning</h1><p class="lead">It was a <em>quiet</em> day in Pune. See <a href="two.xhtml#river">the river</a>.</p><p>नमस्ते दुनिया</p><script>document.title = "ran"</script><img src="../images/map.png" alt="A map"/>`;
const page2 = `<h1 id="two">The River</h1><p id="river">Water, everywhere.</p><ul><li>One boat</li><li>Two boats</li></ul><table><tr><th>Day</th><th>Level</th></tr><tr><td>Monday</td><td>4 m</td></tr></table>`;

function epub(name: string, png: Buffer | null, extra: Zippable = {}, words = "") {
  const xhtml = (body: string) =>
    strToU8(
      `<?xml version="1.0" encoding="utf-8"?><!DOCTYPE html><html xmlns="http://www.w3.org/1999/xhtml"><head><title>x</title><link rel="stylesheet" href="../book.css"/></head><body>${body}</body></html>`,
    );
  const files: Zippable = {
    mimetype: [strToU8("application/epub+zip"), { level: 0 }],
    "META-INF/container.xml": strToU8(
      `<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OPS/book.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`,
    ),
    "OPS/book.opf": strToU8(
      `<package xmlns="http://www.idpf.org/2007/opf" version="3.0"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>A Year by the River</dc:title><dc:creator>Asha Rao</dc:creator><dc:language>en</dc:language></metadata><manifest><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/><item id="one" href="text/one.xhtml" media-type="application/xhtml+xml"/><item id="two" href="text/two.xhtml" media-type="application/xhtml+xml"/><item id="css" href="book.css" media-type="text/css"/><item id="map" href="images/map.png" media-type="image/png"/></manifest><spine><itemref idref="one"/><itemref idref="two"/></spine></package>`,
    ),
    "OPS/nav.xhtml": strToU8(
      `<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><body><nav epub:type="toc"><ol><li><a href="text/one.xhtml">The First Morning</a></li><li><a href="text/two.xhtml">The River</a></li></ol></nav></body></html>`,
    ),
    "OPS/book.css": strToU8(".lead { text-indent: 1em }"),
    "OPS/text/one.xhtml": xhtml(page1 + words),
    "OPS/text/two.xhtml": xhtml(page2),
    ...(png ? { "OPS/images/map.png": [new Uint8Array(png), { level: 0 }] } : {}),
    ...extra,
  };
  return { name, mimeType: "application/epub+zip", buffer: Buffer.from(zipSync(files)) };
}

async function download(page: Page, name: string): Promise<Buffer> {
  const [saved] = await Promise.all([
    page.waitForEvent("download", { timeout: 120_000 }),
    make(page).click(),
  ]);
  expect(saved.suggestedFilename()).toBe(name);
  return readFileSync((await saved.path()) ?? "");
}

/** The words of the bookmarks, in order. */
function bookmarks(document: PDFDocument): string[] {
  const outlines = document.catalog.lookupMaybe(PDFName.of("Outlines"), PDFDict);
  const titles: string[] = [];
  let item = outlines?.lookupMaybe(PDFName.of("First"), PDFDict);
  while (item) {
    const title = item.lookup(PDFName.of("Title"));
    if (title instanceof PDFHexString) titles.push(title.decodeText());
    item = item.lookupMaybe(PDFName.of("Next"), PDFDict);
  }
  return titles;
}

test("turns a book into a PDF with its words, picture, table, contents and bookmarks", async ({
  page,
}) => {
  const errors = collectErrors(page);
  const violations = await watchViolations(page);
  const requests: string[] = [];
  page.on("request", (request) => requests.push(new URL(request.url()).origin));
  await openTool(page, PATH);
  const png = await makeTestPng(page, "map.png", { width: 300, height: 200 });
  await part(page, "file").setInputFiles(epub("river.epub", png.buffer));
  await expect(part(page, "facts")).toContainText("A Year by the River", { timeout: 60_000 });
  await expect(part(page, "facts")).toContainText("Asha Rao");
  await expect(part(page, "preview")).toBeVisible({ timeout: 60_000 });
  const bytes = await download(page, "river.pdf");
  await expect(part(page, "result")).toContainText("river.pdf");

  const document = await PDFDocument.load(bytes);
  expect(document.getTitle()).toBe("A Year by the River");
  expect(document.getAuthor()).toBe("Asha Rao");
  expect(bookmarks(document)).toEqual(expect.arrayContaining(["The First Morning", "The River"]));
  const links = document.getPages().flatMap((one) => one.node.Annots()?.asArray() ?? []);
  // Two in the contents and one between the chapters.
  expect(links.length).toBeGreaterThanOrEqual(3);
  // A5.
  expect((await pdfPages(bytes))[0]).toMatchObject({ width: 420, height: 595 });
  // Kerned letters are items of their own ("Monda" and "y"), so spaces are left out.
  const words = (await pdfTexts(bytes)).join("").replace(/\s+/g, "");
  for (const wanted of ["The First Morning", "Water, everywhere.", "Two boats", "Monday", "4 m"])
    expect(words).toContain(wanted.replaceAll(" ", ""));
  expect((await pdfImageCounts(bytes)).reduce((sum, count) => sum + count, 0)).toBe(1);
  expect(await page.title()).not.toBe("ran");
  expect(new Set(requests)).toEqual(new Set([edgeURL]));
  expect(errors).toEqual([]);
  expect(await violations()).toEqual([]);
});

test("uses the page size, text size and other choices", async ({ page }) => {
  await openTool(page, PATH);
  const words = "<p>Many words to fill a page with. </p>".repeat(60);
  await part(page, "file").setInputFiles(epub("long.epub", null, {}, words));
  await expect(part(page, "facts")).toBeVisible({ timeout: 60_000 });
  await part(page, "paper").selectOption("letter");
  await part(page, "contents").uncheck();
  const small = await download(page, "long.pdf");
  await part(page, "size").selectOption("14");
  const large = await download(page, "long.pdf");
  const [first] = await pdfPages(small);
  expect(first).toMatchObject({ width: 612, height: 792 });
  expect((await pdfPages(large)).length).toBeGreaterThan((await pdfPages(small)).length);
  // The picture the book names is not in the file.
  await expect(part(page, "notes")).toContainText("picture");
});

test("names scripts it has no letters for before the PDF is made", async ({ page }) => {
  await openTool(page, PATH);
  await part(page, "file").setInputFiles(epub("cn.epub", null, {}, "<p>中文字</p>"));
  await expect(part(page, "missing")).toBeVisible({ timeout: 60_000 });
});

test("refuses copy-protected, damaged and oversized books", async ({ page }, testInfo) => {
  await openTool(page, PATH);
  const lock = `<encryption xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><EncryptedData xmlns="http://www.w3.org/2001/04/xmlenc#"><EncryptionMethod Algorithm="http://www.w3.org/2001/04/xmlenc#aes128-cbc"/><CipherData><CipherReference URI="OPS/text/one.xhtml"/></CipherData></EncryptedData></encryption>`;
  await part(page, "file").setInputFiles(
    epub("shop.epub", null, { "META-INF/encryption.xml": strToU8(lock) }),
  );
  await expect(page.getByText(/shop\.epub: This book is copy-protected/)).toBeVisible({
    timeout: 60_000,
  });
  await part(page, "file").setInputFiles({
    name: "broken.epub",
    mimeType: "application/epub+zip",
    buffer: Buffer.from("not a book"),
  });
  await expect(page.getByText(/broken\.epub: This file is not an EPUB/)).toBeVisible({
    timeout: 60_000,
  });
  const over = testInfo.outputPath("over.epub");
  writeFileSync(over, padTo(epub("over.epub", null), LIMIT + 1).buffer);
  await part(page, "file").setInputFiles(over);
  await expect(page.getByText("over.epub: This file is larger than 100 MB.")).toBeVisible();
});

for (const theme of ["light", "dark"] as const) {
  test(`axe finds no violations with a book open, ${theme} theme`, async ({ page }) => {
    await useTheme(page, theme);
    await openTool(page, PATH);
    await part(page, "file").setInputFiles(epub("river.epub", null));
    await expect(part(page, "preview")).toBeVisible({ timeout: 60_000 });
    await download(page, "river.pdf");
    await expectNoAxeViolations(page);
  });
}

test("structured data and Quick facts match the page and the manifest", async ({ page }) => {
  await openTool(page, PATH);
  await expectStructuredData(page, manifest, PATH);
  await expectQuickFacts(page, manifest);
});
