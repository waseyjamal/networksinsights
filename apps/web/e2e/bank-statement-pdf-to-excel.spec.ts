import { readFileSync } from "node:fs";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { strFromU8, unzipSync } from "fflate";
import { openWorkbook, readSheet } from "../../../packages/tool-sdk/src/xlsx";
import { PDFDocument, StandardFonts } from "../../../tools/node_modules/pdf-lib/cjs/index.js";
import { MESSAGES } from "../../../tools/pdf/bank-statement-pdf-to-excel/logic";
import manifest from "../../../tools/pdf/bank-statement-pdf-to-excel/tool.config";
import { edgeURL } from "./edge";
import { collectErrors } from "./helpers";
import { lockPdf } from "./support/lock-pdf";
import {
  expectNoAxeViolations,
  expectQuickFacts,
  expectStructuredData,
  openTool,
  useTheme,
  watchViolations,
} from "./tool-page";

// Bank Statement PDF to Excel against `wrangler dev` (real CSP and headers). The statements are
// made up and written at run time with pdf-lib: April and May, whose balances follow each other,
// May locked with a password. PDF.js reads them in the browser; the table, the CSV and the workbook
// are checked cell by cell.

test.use({ baseURL: edgeURL });

const PATH = "/bank-statement-pdf-to-excel/";
const ID = "#bank-statement-pdf-to-excel";

type Row = [date: string, text: string, out: string, into: string, balance: string];

async function statementPdf(rows: readonly Row[]): Promise<Buffer> {
  const document = await PDFDocument.create();
  const font = await document.embedFont(StandardFonts.Helvetica);
  const page = document.addPage([600, 800]);
  const at = (text: string, x: number, y: number) => page.drawText(text, { x, y, size: 10, font });
  const right = (text: string, end: number, y: number) =>
    at(text, end - font.widthOfTextAtSize(text, 10), y);
  at("Example Bank, account statement", 50, 760);
  at("Date", 50, 700);
  at("Narration", 130, 700);
  right("Withdrawal", 400, 700);
  right("Deposit", 480, 700);
  right("Balance", 570, 700);
  let y = 680;
  for (const [date, text, out, into, balance] of rows) {
    at(date, 50, y);
    const [first = "", second] = text.split("|");
    at(first, 130, y);
    if (second) at(second, 130, y - 12);
    if (out) right(out, 400, y);
    if (into) right(into, 480, y);
    right(balance, 570, y);
    y -= 30;
  }
  at("Page 1 of 1", 270, 40);
  return Buffer.from(await document.save());
}

const APRIL: Row[] = [
  ["02/04/2026", "Card payment to|Corner Shop", "1,250.00", "", "1,48,750.00"],
  ["15/04/2026", "Salary", "", "85,000.00", "2,33,750.00"],
];
const MAY: Row[] = [["20/05/2026", "Rent", "30,000.00", "", "2,03,750.00"]];

const pdf = (name: string, buffer: Buffer) => ({ name, mimeType: "application/pdf", buffer });
const input = (page: Page) => page.locator(`${ID}-file`);
const table = (page: Page) => page.locator(`${ID}-table`);

const cells = (locator: Locator) =>
  locator
    .locator("tbody tr")
    .evaluateAll((rows) => rows.map((row) => [...row.children].map((cell) => cell.textContent)));

async function save(page: Page, button: string) {
  const [file] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: button }).click(),
  ]);
  return { name: file.suggestedFilename(), bytes: readFileSync((await file.path()) ?? "") };
}

test("joins two months, opens the locked one, checks the balances, and saves Excel and CSV", async ({
  page,
}) => {
  const errors = collectErrors(page);
  const violations = await watchViolations(page);
  await openTool(page, PATH);
  // May first: the dates decide the order, not the order the files were added in.
  await input(page).setInputFiles([
    pdf("may.pdf", await lockPdf(await statementPdf(MAY), "secret 1")),
    pdf("april.pdf", await statementPdf(APRIL)),
  ]);
  const password = page.getByLabel("Password of this PDF");
  await password.fill("wrong");
  await password.press("Enter");
  await expect(page.getByText(MESSAGES.wrongPassword)).toBeVisible();
  await password.fill("secret 1");
  await page.getByRole("button", { name: "Open", exact: true }).click();
  await expect(password).toHaveCount(0);
  await expect(page.locator(`${ID}-summary`)).toHaveText("3 rows");
  expect(await cells(table(page))).toEqual([
    [
      "1",
      "2026-04-02",
      "Card payment to Corner Shop",
      "1,250.00",
      "",
      "148,750.00",
      "",
      "april.pdf",
    ],
    ["2", "2026-04-15", "Salary", "", "85,000.00", "233,750.00", "OK", "april.pdf"],
    ["3", "2026-05-20", "Rent", "30,000.00", "", "203,750.00", "", "may.pdf"],
  ]);
  await expect(page.locator(`${ID}-check`)).toContainText("Every balance adds up");

  const csv = await save(page, "Download CSV");
  expect(csv.name).toBe("bank-statements.csv");
  expect(csv.bytes.toString("utf8")).toBe(
    "\uFEFFDate,Description,Debit,Credit,Balance,Check,File\r\n" +
      "2026-04-02,Card payment to Corner Shop,1250.00,,148750.00,,april.pdf\r\n" +
      "2026-04-15,Salary,,85000.00,233750.00,OK,april.pdf\r\n" +
      "2026-05-20,Rent,30000.00,,203750.00,,may.pdf\r\n",
  );
  const xlsx = await save(page, "Download Excel (.xlsx)");
  expect(xlsx.name).toBe("bank-statements.xlsx");
  const files = unzipSync(new Uint8Array(xlsx.bytes));
  const book = openWorkbook((path) => (files[path] ? strFromU8(files[path]) : null));
  expect(readSheet(book, 0).rows[2]?.cells.map((cell) => cell.value)).toEqual([
    46127,
    "Salary",
    85000,
    233750,
    "OK",
    "april.pdf",
  ]);
  expect(readSheet(book, 1).name).toBe("Summary");
  expect(errors).toEqual([]);
  expect(await violations()).toEqual([]);
});

test("names the row that does not add up and the missing month, and follows a changed column", async ({
  page,
}) => {
  await openTool(page, PATH);
  const wrong: Row[] = [APRIL[0] as Row, ["15/04/2026", "Salary", "", "58,000.00", "2,33,750.00"]];
  const june: Row[] = [["20/06/2026", "Rent", "30,000.00", "", "1,00,000.00"]];
  await input(page).setInputFiles([
    pdf("april.pdf", await statementPdf(wrong)),
    pdf("june.pdf", await statementPdf(june)),
  ]);
  await expect(page.locator(`${ID}-check`)).toContainText("1 balance does not add up");
  await expect(page.locator(`${ID}-check`)).toContainText(
    "Row 2, page 1 of april.pdf: off by 27,000.00",
  );
  await expect(
    page.getByText("april.pdf ends at 233,750.00, but june.pdf starts at 130,000.00."),
  ).toBeVisible();

  await page.getByRole("button", { name: "Remove june.pdf" }).click();
  await page.locator("summary", { hasText: "Change what a column holds" }).click();
  await page.getByLabel("Withdrawal").selectOption("credit");
  // One column a role: the Deposit column no longer has it.
  await expect(page.getByLabel("Deposit")).toHaveValue("skip");
  expect((await cells(table(page)))[0]?.slice(3, 5)).toEqual(["", "1,250.00"]);
});

test("refuses a file that is not a PDF, a damaged one and one with no text", async ({ page }) => {
  await openTool(page, PATH);
  const empty = await PDFDocument.create();
  empty.addPage([300, 300]).drawRectangle({ x: 50, y: 50, width: 100, height: 100 });
  await input(page).setInputFiles([
    { name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("text") },
    pdf("broken.pdf", Buffer.from("not a PDF at all")),
    pdf("scan.pdf", Buffer.from(await empty.save())),
  ]);
  await expect(page.getByText(`notes.txt: ${MESSAGES.notAPdf}`)).toBeVisible();
  await expect(page.getByText(MESSAGES.unreadable)).toBeVisible();
  await expect(page.getByText(MESSAGES.noText)).toBeVisible();
  await expect(page.getByRole("button", { name: "Download CSV" })).toHaveCount(0);
});

for (const theme of ["light", "dark"] as const) {
  test(`axe finds no violations with a table and a locked file, ${theme} theme`, async ({
    page,
  }) => {
    await useTheme(page, theme);
    await openTool(page, PATH);
    await input(page).setInputFiles([
      pdf("april.pdf", await statementPdf(APRIL)),
      pdf("may.pdf", await lockPdf(await statementPdf(MAY), "x")),
    ]);
    await expect(table(page)).toBeVisible();
    await expect(page.getByLabel("Password of this PDF")).toBeVisible();
    await page.locator("summary", { hasText: "Change what a column holds" }).click();
    await expectNoAxeViolations(page);
  });
}

test("structured data and Quick facts are the manifest's", async ({ page }) => {
  await openTool(page, PATH);
  await expectStructuredData(page, manifest, PATH);
  await expectQuickFacts(page, manifest);
});
