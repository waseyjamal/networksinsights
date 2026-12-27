import { readFileSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import { MESSAGES } from "../../../tools/pdf/excel-to-pdf/logic";
import manifest from "../../../tools/pdf/excel-to-pdf/tool.config";
import { edgeURL } from "./edge";
import { collectErrors } from "./helpers";
import { makeTestPng } from "./support/test-image";
import { pdfImageCounts, pdfPages, pdfTexts } from "./support/test-pdf";
import { numberCell, quotation, testWorkbook, textCell } from "./support/test-workbook";
import {
  expectNoAxeViolations,
  expectQuickFacts,
  expectStructuredData,
  openTool,
  useTheme,
  watchViolations,
} from "./tool-page";

// Excel to PDF Converter against `wrangler dev` (real CSP and headers). The workbooks are written at
// run time (support/test-workbook.ts): a quotation with rupee amounts, Hindi, a merged title and a
// logo, and a long list with a repeated header row. The saved PDF is read back in Node with pdf-lib
// and PDF.js: its pages, its pictures and its text.

test.use({ baseURL: edgeURL, locale: "en-IN" });

const PATH = "/excel-to-pdf/";
const input = (page: Page) => page.locator("#excel-to-pdf-file");
const xlsx = (name: string, buffer: Buffer) => ({
  name,
  mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  buffer,
});

const LIST = {
  name: "Stock list",
  xml: `<sheetData><row r="1">${textCell("A1", "Code")}${textCell("B1", "Stock")}</row>${Array.from(
    { length: 99 },
    (_, i) =>
      `<row r="${i + 2}">${textCell(`A${i + 2}`, `P-${i + 1}`)}${numberCell(`B${i + 2}`, i)}</row>`,
  ).join("")}</sheetData>`,
};

async function workbook(page: Page, extras = false): Promise<Buffer> {
  const logo = await makeTestPng(page, "logo.png", { width: 200, height: 120 });
  const sheet = quotation({ logo: new Uint8Array(logo.buffer), extras });
  const secret = {
    name: "Costs",
    hidden: true,
    xml: `<sheetData><row r="1">${textCell("A1", "secret")}</row></sheetData>`,
  };
  return testWorkbook([sheet, LIST, secret], {
    styles: sheet.styles,
    files: sheet.files,
    names: `<definedName name="_xlnm.Print_Titles" localSheetId="1">'Stock list'!$1:$1</definedName>`,
  });
}

async function convert(page: Page) {
  await page.getByRole("button", { name: "Convert to PDF" }).click();
  await expect(page.locator("#excel-to-pdf-summary")).toBeVisible({ timeout: 30_000 });
  const [saved] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Download PDF" }).click(),
  ]);
  return { name: saved.suggestedFilename(), bytes: readFileSync((await saved.path()) ?? "") };
}

test("draws a quotation and a long list: formats, Hindi, the logo and repeated headers", async ({
  page,
}) => {
  const errors = collectErrors(page);
  const violations = await watchViolations(page);
  await openTool(page, PATH);
  await input(page).setInputFiles(xlsx("quotation.xlsx", await workbook(page)));
  await expect(page.locator("#excel-to-pdf-original")).toContainText("quotation.xlsx: 3 sheets,");
  await expect(page.getByLabel("Costs (hidden)")).not.toBeChecked();
  await expect(page.getByLabel("Dates and digits")).toHaveValue("in");
  const { name, bytes } = await convert(page);
  expect(name).toBe("quotation.pdf");
  const pages = await pdfPages(bytes);
  expect(pages).toHaveLength(4);
  expect(pages[0]).toEqual({ width: 595, height: 842, rotation: 0 });
  expect((await pdfImageCounts(bytes))[0]).toBe(1);
  const texts = (await pdfTexts(bytes)).map((text) => text.replace(/\s+/g, " "));
  for (const part of [
    "Quotation for office furniture",
    "05/02/2026",
    "₹ 11,999.50",
    "₹ 4,16,928.46",
    "18%",
    // PDF.js reads the glyphs in the order they are drawn (ADR 0087), so a word without a reph.
    "लकड़ी",
    "quotation.xlsx",
    "Page 1 of 4",
  ])
    expect(texts[0]).toContain(part);
  // The header row stands on every page of the list, and no row is lost or repeated.
  for (const text of texts.slice(1)) expect(text).toMatch(/Code Stock/);
  const codes = texts.slice(1).flatMap((text) => text.match(/P-\d+/g) ?? []);
  expect(codes).toEqual(Array.from({ length: 99 }, (_, i) => `P-${i + 1}`));
  expect(texts.join(" ")).not.toContain("secret");
  expect(errors).toEqual([]);
  expect(await violations()).toEqual([]);
});

test("follows the sheets, paper and direction chosen, and names what it left out", async ({
  page,
}) => {
  await openTool(page, PATH);
  await input(page).setInputFiles(xlsx("quotation.xlsx", await workbook(page, true)));
  await page.getByLabel("Stock list").uncheck();
  await page.getByLabel("Paper").selectOption("letter");
  await page.getByLabel("Direction").selectOption("landscape");
  const { bytes } = await convert(page);
  expect(await pdfPages(bytes)).toEqual([{ width: 792, height: 612, rotation: 0 }]);
  const notes = page.locator("#excel-to-pdf-notes");
  await expect(notes).toContainText("1 chart was left out.");
  await expect(notes).toContainText("They are used on: Quotation.");
  await expect(notes).toContainText("1 formula has no saved result");
  await expect(notes).toContainText("Tamil (7 characters)");

  await page.getByLabel("Quotation").uncheck();
  await expect(page.locator("#excel-to-pdf-summary")).toHaveCount(0);
  await page.getByRole("button", { name: "Convert to PDF" }).click();
  await expect(page.getByText(MESSAGES.noSheets)).toBeVisible();
});

test("refuses old, protected and damaged files, and a package that is not a workbook", async ({
  page,
}) => {
  await openTool(page, PATH);
  const ole = Buffer.concat([Buffer.from("d0cf11e0a1b11ae1", "hex"), Buffer.alloc(600)]);
  const good = await workbook(page);
  const damaged = Buffer.from(good);
  damaged.fill(0x55, 60, 400);
  for (const [name, bytes, message] of [
    ["old.xls", ole, MESSAGES.oldExcel],
    ["locked.xlsx", ole, MESSAGES.oldExcel],
    ["text.xlsx", Buffer.from("just text"), MESSAGES.notExcel],
    ["damaged.xlsx", damaged, MESSAGES.damaged],
  ] as const) {
    await input(page).setInputFiles(xlsx(name, bytes));
    await expect(page.getByRole("alert")).toHaveText(`${name}: ${message}`);
  }
});

for (const theme of ["light", "dark"] as const) {
  test(`axe finds no violations with a result, ${theme} theme`, async ({ page }) => {
    await useTheme(page, theme);
    await openTool(page, PATH);
    await input(page).setInputFiles(xlsx("quotation.xlsx", await workbook(page, true)));
    await page.getByRole("button", { name: "Convert to PDF" }).click();
    await expect(page.locator("#excel-to-pdf-notes")).toBeVisible({ timeout: 30_000 });
    await expectNoAxeViolations(page);
  });
}

test("structured data and Quick facts are the manifest's", async ({ page }) => {
  await openTool(page, PATH);
  await expectStructuredData(page, manifest, PATH);
  await expectQuickFacts(page, manifest);
});
