import { readFileSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import { strFromU8, unzipSync } from "fflate";
import { PDFDocument, rgb, StandardFonts } from "../../../tools/node_modules/pdf-lib/cjs/index.js";
import { MESSAGES } from "../../../tools/pdf/pdf-table-to-excel/logic";
import manifest from "../../../tools/pdf/pdf-table-to-excel/tool.config";
import { edgeURL } from "./edge";
import { collectErrors } from "./helpers";
import {
  expectNoAxeViolations,
  expectQuickFacts,
  expectStructuredData,
  openTool,
  useTheme,
  watchViolations,
} from "./tool-page";

// PDF Table to Excel against `wrangler dev` (real CSP and headers). The PDFs are written at run time
// with pdf-lib: a two-page bank statement in Helvetica with a title, a header repeated on page 2,
// amounts right-aligned in three columns and a description that wraps onto a second line; and a
// page with a drawing and no text. PDF.js reads the real positions of the words in the browser, and
// the preview, the CSV and the workbook are checked cell by cell.

test.use({ baseURL: edgeURL });

const PATH = "/pdf-table-to-excel/";

/** A two-page statement on 600 × 800 pages: words placed by their left edge, or by their right edge. */
async function statementPdf(): Promise<Buffer> {
  const document = await PDFDocument.create();
  const font = await document.embedFont(StandardFonts.Helvetica);
  const page1 = document.addPage([600, 800]);
  const page2 = document.addPage([600, 800]);
  const at = (page: typeof page1, text: string, x: number, y: number, size = 10) =>
    page.drawText(text, { x, y, size, font, color: rgb(0, 0, 0) });
  const right = (page: typeof page1, text: string, end: number, y: number) =>
    at(page, text, end - font.widthOfTextAtSize(text, 10), y);
  const header = (page: typeof page1, y: number) => {
    at(page, "Date", 50, y);
    at(page, "Description", 120, y);
    at(page, "Debit", 390, y);
    at(page, "Credit", 460, y);
    at(page, "Balance", 525, y);
  };
  at(page1, "ACME BANK STATEMENT", 50, 760, 14);
  header(page1, 700);
  at(page1, "01/02/2026", 50, 685);
  at(page1, "Opening balance", 120, 685);
  right(page1, "1,000.00", 570, 685);
  at(page1, "02/02/2026", 50, 670);
  at(page1, "Card payment to Corner", 120, 670);
  right(page1, "45.50", 420, 670);
  right(page1, "954.50", 570, 670);
  at(page1, "Shop London", 120, 658);
  at(page1, "03/02/2026", 50, 643);
  at(page1, "Salary", 120, 643);
  right(page1, "2,500.00", 490, 643);
  right(page1, "3,454.50", 570, 643);
  header(page2, 740);
  at(page2, "04/02/2026", 50, 725);
  at(page2, "Rent", 120, 725);
  right(page2, "(1,200.00)", 420, 725);
  right(page2, "2,254.50", 570, 725);
  return Buffer.from(await document.save());
}

async function drawingPdf(): Promise<Buffer> {
  const document = await PDFDocument.create();
  document.addPage([300, 300]).drawRectangle({ x: 50, y: 50, width: 200, height: 200 });
  return Buffer.from(await document.save());
}

const pdf = (name: string, buffer: Buffer) => ({ name, mimeType: "application/pdf", buffer });
const input = (page: Page) => page.locator("#pdf-table-to-excel-file");
const find = (page: Page) => page.getByRole("button", { name: "Find tables" });

const EXPECTED = [
  ["", "ACME BANK STATEMENT", "", "", ""],
  ["Date", "Description", "Debit", "Credit", "Balance"],
  ["01/02/2026", "Opening balance", "", "", "1,000.00"],
  ["02/02/2026", "Card payment to Corner Shop London", "45.50", "", "954.50"],
  ["03/02/2026", "Salary", "", "2,500.00", "3,454.50"],
  ["04/02/2026", "Rent", "(1,200.00)", "", "2,254.50"],
];

async function previewRows(page: Page, table: number) {
  return page
    .locator(`#pdf-table-to-excel-table-${table} tbody tr`)
    .evaluateAll((rows) =>
      rows.map((row) => [...row.children].slice(1).map((cell) => cell.textContent ?? "")),
    );
}

async function open(page: Page, file: ReturnType<typeof pdf>) {
  await input(page).setInputFiles(file);
  await expect(page.locator("#pdf-table-to-excel-original")).toBeVisible();
}

test("turns a two-page statement into one table, previews it, and saves the same rows as Excel and CSV", async ({
  page,
}) => {
  const errors = collectErrors(page);
  const violations = await watchViolations(page);
  await openTool(page, PATH);
  await open(page, pdf("statement.pdf", await statementPdf()));
  await expect(page.locator("#pdf-table-to-excel-original")).toContainText(
    "statement.pdf: 2 pages,",
  );
  await find(page).click();
  await expect(page.locator("#pdf-table-to-excel-summary")).toHaveText(
    "2 pages read, 1 table found. Check the preview, then download.",
  );
  await expect(page.locator("#pdf-table-to-excel-table-1-name")).toHaveText(
    "Table: 6 rows, 5 columns",
  );
  expect(await previewRows(page, 1)).toEqual(EXPECTED);

  const [csv] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Download CSV" }).click(),
  ]);
  expect(csv.suggestedFilename()).toBe("statement.csv");
  expect(readFileSync((await csv.path()) ?? "", "utf8")).toBe(
    "\uFEFF,ACME BANK STATEMENT,,,\r\n" +
      "Date,Description,Debit,Credit,Balance\r\n" +
      "01/02/2026,Opening balance,,,1000.00\r\n" +
      "02/02/2026,Card payment to Corner Shop London,45.50,,954.50\r\n" +
      "03/02/2026,Salary,,2500.00,3454.50\r\n" +
      "04/02/2026,Rent,-1200.00,,2254.50\r\n",
  );

  const [xlsx] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Download Excel (.xlsx)" }).click(),
  ]);
  expect(xlsx.suggestedFilename()).toBe("statement.xlsx");
  const files = unzipSync(new Uint8Array(readFileSync((await xlsx.path()) ?? "")));
  expect(Object.keys(files).sort()).toEqual([
    "[Content_Types].xml",
    "_rels/.rels",
    "xl/_rels/workbook.xml.rels",
    "xl/styles.xml",
    "xl/workbook.xml",
    "xl/worksheets/sheet1.xml",
  ]);
  const sheet = strFromU8(files["xl/worksheets/sheet1.xml"] ?? new Uint8Array());
  expect(sheet).toContain('<c r="E3" s="1"><v>1000.00</v></c>');
  expect(sheet).toContain('<c r="C6" s="1"><v>-1200.00</v></c>');
  expect(sheet).toContain(
    '<c r="B4" t="inlineStr"><is><t xml:space="preserve">Card payment to Corner Shop London</t></is></c>',
  );
  expect(strFromU8(files["xl/workbook.xml"] ?? new Uint8Array())).toContain('<sheet name="Table"');

  expect(errors).toEqual([]);
  expect(await violations()).toEqual([]);
});

test("one table a page, and a wrapped line on its own row, when the options are unticked", async ({
  page,
}) => {
  await openTool(page, PATH);
  await open(page, pdf("statement.pdf", await statementPdf()));
  await find(page).click();
  await expect(page.locator("#pdf-table-to-excel-table-1-name")).toBeVisible();
  // The preview follows the options at once, with no new read of the PDF.
  await page.getByLabel("Put every page in one table").uncheck();
  await expect(page.locator("#pdf-table-to-excel-table-1-name")).toHaveText(
    "Page 1: 5 rows, 5 columns",
  );
  await expect(page.locator("#pdf-table-to-excel-table-2-name")).toHaveText(
    "Page 2: 2 rows, 5 columns",
  );
  expect((await previewRows(page, 2))[0]).toEqual(EXPECTED[1]);
  await page.getByLabel("Join a description that runs onto the next line").uncheck();
  await expect(page.locator("#pdf-table-to-excel-table-1-name")).toHaveText(
    "Page 1: 6 rows, 5 columns",
  );
  expect(await previewRows(page, 1)).toContainEqual(["", "Shop London", "", "", ""]);
});

test("says when a PDF has no text, and reads only the pages chosen", async ({ page }) => {
  await openTool(page, PATH);
  await open(page, pdf("drawing.pdf", await drawingPdf()));
  await find(page).click();
  await expect(page.getByText(MESSAGES.noText)).toBeVisible();
  await expect(page.getByRole("link", { name: "The OCR tool" })).toHaveAttribute("href", "/ocr/");

  await open(page, pdf("statement.pdf", await statementPdf()));
  await page.locator("#pdf-table-to-excel-which").selectOption("chosen");
  await page.locator("#pdf-table-to-excel-pages").fill("3");
  await find(page).click();
  await expect(page.getByRole("alert")).toHaveText(MESSAGES.outside(3, 2));
  await page.locator("#pdf-table-to-excel-pages").fill("2");
  await find(page).click();
  await expect(page.locator("#pdf-table-to-excel-summary")).toHaveText(
    "1 page read, 1 table found. Check the preview, then download.",
  );
  expect(await previewRows(page, 1)).toEqual([EXPECTED[1], EXPECTED[5]]);
});

test("refuses a file that is not a PDF", async ({ page }) => {
  await openTool(page, PATH);
  await input(page).setInputFiles({
    name: "notes.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("text"),
  });
  await expect(page.getByText(`notes.txt: ${MESSAGES.notAPdf}`)).toBeVisible();
});

for (const theme of ["light", "dark"] as const) {
  test(`axe finds no violations with a preview, ${theme} theme`, async ({ page }) => {
    await useTheme(page, theme);
    await openTool(page, PATH);
    await open(page, pdf("statement.pdf", await statementPdf()));
    await find(page).click();
    await expect(page.locator("#pdf-table-to-excel-table-1")).toBeVisible();
    await expectNoAxeViolations(page);
  });
}

test("structured data and Quick facts are the manifest's", async ({ page }) => {
  await openTool(page, PATH);
  await expectStructuredData(page, manifest, PATH);
  await expectQuickFacts(page, manifest);
});
