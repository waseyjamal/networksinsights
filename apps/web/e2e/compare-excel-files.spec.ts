import { readFileSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import { strFromU8, unzipSync } from "fflate";
import { openWorkbook, readSheet } from "../../../packages/tool-sdk/src/xlsx";
import { MESSAGES } from "../../../tools/converters/compare-excel-files/logic";
import manifest from "../../../tools/converters/compare-excel-files/tool.config";
import { edgeURL } from "./edge";
import { collectErrors } from "./helpers";
import { numberCell, testWorkbook, textCell } from "./support/test-workbook";
import {
  expectNoAxeViolations,
  expectQuickFacts,
  expectStructuredData,
  openTool,
  useTheme,
  watchViolations,
} from "./tool-page";

// Compare Two Excel Files against `wrangler dev` (real CSP and headers). Two versions of a price
// list are written at run time as real workbooks: sorted differently, one price changed, one item
// new and one gone. The list on the page and the cells of the saved report are checked.

test.use({ baseURL: edgeURL });

const PATH = "/compare-excel-files/";
const ID = "#compare-excel-files";

type Item = [code: string, name: string, price: number];
const OLD: Item[] = [
  ["A-101", "Pen", 2],
  ["A-102", "Cup", 19.5],
  ["A-103", "Bag", 30],
];
const NEW: Item[] = [
  ["A-103", "Bag", 30],
  ["A-102", "Cup", 21],
  ["A-140", "Hat", 12],
];

const sheet = (name: string, items: readonly Item[]) => ({
  name,
  xml: `<sheetData><row r="1">${["SKU", "Item", "Price"].map((text, i) => textCell(`${"ABC"[i]}1`, text)).join("")}</row>${items
    .map(
      ([code, text, price], i) =>
        `<row r="${i + 2}">${textCell(`A${i + 2}`, code)}${textCell(`B${i + 2}`, text)}${numberCell(`C${i + 2}`, price)}</row>`,
    )
    .join("")}</sheetData>`,
});
const xlsx = (name: string, buffer: Buffer) => ({
  name,
  mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  buffer,
});
const csv = (name: string, text: string) => ({
  name,
  mimeType: "text/csv",
  buffer: Buffer.from(text),
});

const rows = (page: Page) =>
  page
    .locator(`${ID}-table tbody tr`)
    .evaluateAll((all) => all.map((row) => [...row.children].map((cell) => cell.textContent)));

async function choose(page: Page, left: ReturnType<typeof xlsx>, right: ReturnType<typeof xlsx>) {
  await page.locator(`${ID}-left`).setInputFiles(left);
  await page.locator(`${ID}-right`).setInputFiles(right);
}

test("finds the ID column, lists the real changes, and saves a coloured report", async ({
  page,
}) => {
  const errors = collectErrors(page);
  const violations = await watchViolations(page);
  await openTool(page, PATH);
  await choose(
    page,
    xlsx("old.xlsx", testWorkbook([sheet("Prices", OLD)])),
    xlsx("new.xlsx", testWorkbook([sheet("Prices", NEW)])),
  );
  await expect(page.locator(`${ID}-result`)).toContainText("Rows matched by SKU.");
  const expected = [
    ["Removed", "2", "A-101", "Whole row", "A-101 | Pen | 2", ""],
    ["Changed", "3", "A-102", "Price", "19.5", "21"],
    ["Added", "4", "A-140", "Whole row", "", "A-140 | Hat | 12"],
  ];
  expect(await rows(page)).toEqual(expected);
  await expect(page.locator(`${ID}-count`)).toHaveText("3 changes");

  const [saved] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Download coloured report" }).click(),
  ]);
  expect(saved.suggestedFilename()).toBe("new-changes.xlsx");
  const files = unzipSync(new Uint8Array(readFileSync((await saved.path()) ?? "")));
  const book = openWorkbook((path) => (files[path] ? strFromU8(files[path]) : null));
  expect(book.sheets.map(({ name }) => name)).toEqual(["Summary", "Changes", "Prices"]);
  const changed = readSheet(book, 2)
    .rows.flatMap((row) => row.cells)
    .find((cell) => cell.value === "19.5 → 21");
  expect(book.styles[changed?.style ?? 0]?.fill).toBe("FEF3C7");
  expect(errors).toEqual([]);
  expect(await violations()).toEqual([]);

  // By order, the sorted rows no longer find each other.
  await page.getByLabel("Match rows by").selectOption("order");
  await expect(page.locator(`${ID}-result`)).toContainText("Rows matched by their order.");
  expect(await rows(page)).not.toEqual(expected);
});

test("compares a workbook with a CSV, sheets by choice, and says when nothing differs", async ({
  page,
}) => {
  await openTool(page, PATH);
  await choose(
    page,
    xlsx("book.xlsx", testWorkbook([sheet("Old", OLD), sheet("New", NEW)])),
    csv("export.csv", "SKU;Item;Price\r\nA-103;Bag;30.00\r\nA-102;cup;21\r\nA-140;Hat;12\r\n"),
  );
  await expect(page.locator(`${ID}-table`)).toBeVisible();
  await page.getByLabel("Sheets").selectOption("choice");
  await page.getByLabel("Sheet of the older file").selectOption("New");
  await expect(page.locator(`${ID}-count`)).toHaveText("1 change");
  expect(await rows(page)).toEqual([["Changed", "3", "A-102", "Item", "Cup", "cup"]]);
  await page.getByLabel("Ignore capital letters").check();
  await expect(page.getByText("Every value is the same in both files.")).toBeVisible();
});

test("refuses old, protected and damaged files in words", async ({ page }) => {
  await openTool(page, PATH);
  const ole = Buffer.concat([Buffer.from("d0cf11e0a1b11ae1", "hex"), Buffer.alloc(600)]);
  const left = page.locator(`${ID}-left`);
  for (const [file, message] of [
    [xlsx("old.xls", ole), MESSAGES.oldExcel],
    [xlsx("locked.xlsx", ole), MESSAGES.oldExcel],
    [xlsx("text.xlsx", Buffer.from("just text")), MESSAGES.notExcel],
    [csv("empty.csv", "\r\n"), MESSAGES.empty],
  ] as const) {
    await left.setInputFiles(file);
    await expect(page.getByRole("alert")).toHaveText(`${file.name}: ${message}`);
  }
});

for (const theme of ["light", "dark"] as const) {
  test(`axe finds no violations with a comparison, ${theme} theme`, async ({ page }) => {
    await useTheme(page, theme);
    await openTool(page, PATH);
    await choose(
      page,
      csv("old.csv", "SKU,Price\nA1,1\nA2,2"),
      csv("new.csv", "SKU,Price\nA1,1\nA2,3"),
    );
    await expect(page.locator(`${ID}-table`)).toBeVisible();
    await expectNoAxeViolations(page);
  });
}

test("structured data and Quick facts are the manifest's", async ({ page }) => {
  await openTool(page, PATH);
  await expectStructuredData(page, manifest, PATH);
  await expectQuickFacts(page, manifest);
});
