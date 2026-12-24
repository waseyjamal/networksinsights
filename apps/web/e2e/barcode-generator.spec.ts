import { readFileSync } from "node:fs";
import { inflateSync } from "node:zlib";
import { expect, type Page, test } from "@playwright/test";
import { unzipSync } from "fflate";
import { type BarcodeType, encode } from "../../../tools/generators/barcode-generator/logic";
import manifest from "../../../tools/generators/barcode-generator/tool.config";
import { edgeURL } from "./edge";
import { collectErrors } from "./helpers";
import { pdfPlaces } from "./support/pdf-places";
import { pdfPages, pdfTexts } from "./support/test-pdf";
import { numberCell, testWorkbook, textCell } from "./support/test-workbook";
import {
  expectNoAxeViolations,
  expectQuickFacts,
  expectStructuredData,
  openTool,
  useTheme,
  watchViolations,
} from "./tool-page";

// Barcode Generator against `wrangler dev` (real CSP and headers). The saved files are read back in
// Node: the bars of a PNG are measured pixel by pixel and must be the widths of the standard, and the
// bars of a label sheet must lie inside their label, in millimetres.

test.use({ baseURL: edgeURL });

const PATH = "/barcode-generator/";
const type = (page: Page) => page.getByLabel("Type of barcode");

async function save(page: Page, name: RegExp) {
  const [saved] = await Promise.all([
    page.waitForEvent("download", { timeout: 30_000 }),
    page.getByRole("button", { name }).click(),
  ]);
  return { name: saved.suggestedFilename(), bytes: readFileSync((await saved.path()) ?? "") };
}

/** A grey PNG as Barcode Generator writes it: one IDAT, every row stored as "Up". */
function readPng(bytes: Uint8Array) {
  const file = Buffer.from(bytes);
  expect(file.subarray(1, 4).toString("latin1")).toBe("PNG");
  const [width, height] = [file.readUInt32BE(16), file.readUInt32BE(20)];
  let [at, perMetre] = [8, 0];
  let raw = Buffer.alloc(0);
  while (at < file.length) {
    const length = file.readUInt32BE(at);
    const name = file.toString("latin1", at + 4, at + 8);
    if (name === "pHYs") perMetre = file.readUInt32BE(at + 8);
    if (name === "IDAT") raw = inflateSync(file.subarray(at + 8, at + 8 + length));
    at += 12 + length;
  }
  const rows: Uint8Array[] = [];
  let above = new Uint8Array(width);
  for (let y = 0; y < height; y++) {
    const row = above.map((value, x) => value + (raw[y * (width + 1) + 1 + x] ?? 0));
    rows.push(row);
    above = row;
  }
  return { width, height, rows, dpi: Math.round(perMetre * 0.0254) };
}

/** The widths of the bars and spaces on the row a third of the way down, in modules. */
function measure(bytes: Uint8Array, pixels: number): number[] {
  const { rows, height } = readPng(bytes);
  const row = rows[Math.floor(height / 3)] ?? new Uint8Array();
  const runs = Buffer.from(row.map((value) => (value < 128 ? 49 : 48)))
    .toString("latin1")
    .replace(/^0+|0+$/g, "")
    .match(/1+|0+/g);
  return (runs ?? []).map((run) => run.length / pixels);
}

const widths = (kind: BarcodeType, value: string) => {
  const result = encode(kind, value);
  return result.ok ? result.code.widths : [];
};

test("adds a check digit, previews the code and saves it as PNG and SVG", async ({ page }) => {
  const errors = collectErrors(page);
  const violations = await watchViolations(page);
  await openTool(page, PATH);
  await expect(page.getByRole("button", { name: "Download PNG" })).toBeDisabled();
  await page.getByLabel("Number or text").fill("890123456789");
  await page.getByLabel("Line above the bars").fill("चाय Tea 250 g");
  await expect(page.locator("#barcode-generator-notes")).toHaveText("Check digit 0 added.");
  await expect(page.getByRole("img", { name: "Barcode of 8901234567890" })).toBeVisible();

  const png = await save(page, /^Download PNG$/);
  expect(png.name).toBe("ean13-8901234567890.png");
  const { width, dpi } = readPng(png.bytes);
  expect(dpi).toBe(600);
  // 0.33 mm is 8 pixels at 600 dots per inch, and the code is 113 modules wide with its margins.
  expect(width).toBe(113 * 8);
  expect(measure(png.bytes, 8)).toEqual(widths("ean13", "8901234567890"));

  await page.getByLabel("Save as").selectOption("svg");
  const svg = await save(page, /^Download SVG$/);
  expect(svg.bytes.toString("utf8")).toContain('width="37.29mm"');
  // The letters are outlines, so the file needs no font.
  expect(svg.bytes.toString("utf8")).not.toContain("<text");
  expect(errors).toEqual([]);
  expect(await violations()).toEqual([]);
});

test("explains a wrong code, and takes the sizes of each type", async ({ page }) => {
  await openTool(page, PATH);
  await page.getByLabel("Number or text").fill("8901234567894");
  await expect(page.locator("#barcode-generator-value-error")).toContainText("it is 0, not 4");
  await expect(page.getByRole("button", { name: "Download PNG" })).toBeDisabled();

  await type(page).selectOption("gs1-128");
  await expect(page.getByLabel("Narrowest bar (mm)")).toHaveValue("0.495");
  await page.getByLabel("Number or text").fill("(01)09501101530003(10)ABC123");
  await expect(page.getByRole("img", { name: /^Barcode of \(01\)/ })).toBeVisible();
  await page.getByLabel("Narrowest bar (mm)").fill("9");
  await expect(page.getByText("The narrowest bar is 0.19 to 2 mm wide.")).toBeVisible();
  await type(page).selectOption("ean13");
  await page.getByLabel("Narrowest bar (mm)").fill("0.2");
  await expect(page.getByText("outside that range")).toBeVisible();
});

test("makes a series as a ZIP, and a list from Excel with its lost zeros put back", async ({
  page,
}) => {
  await openTool(page, PATH);
  await type(page).selectOption("code128");
  await page.getByLabel("Make").selectOption("series");
  await page.getByLabel("First number").fill("SHELF-0098");
  await page.getByLabel("How many").fill("3");
  await expect(page.locator("#barcode-generator-notes")).toContainText(
    "The last one is SHELF-0100.",
  );
  await page.getByLabel("Sharpness of the PNG").selectOption("300");
  const series = await save(page, /^Download 3 PNG files \(ZIP\)$/);
  const files = unzipSync(new Uint8Array(series.bytes));
  expect(Object.keys(files)).toEqual(["1-SHELF-0098.png", "2-SHELF-0099.png", "3-SHELF-0100.png"]);
  expect(measure(files["3-SHELF-0100.png"] ?? new Uint8Array(), 4)).toEqual(
    widths("code128", "SHELF-0100"),
  );

  await type(page).selectOption("upca");
  await page.getByLabel("Make").selectOption("list");
  const rows = [
    ["Name", "UPC"],
    ["Tissues", 36000291452],
    ["Cards", 725272730706],
    ["Broken", 725272730700],
  ] as const;
  const xml = rows
    .map(
      ([name, code], index) =>
        `<row r="${index + 1}">${textCell(`A${index + 1}`, name)}${typeof code === "number" ? numberCell(`B${index + 1}`, code) : textCell(`B${index + 1}`, code)}</row>`,
    )
    .join("");
  const buffer = testWorkbook([{ name: "Stock", xml: `<sheetData>${xml}</sheetData>` }]);
  await page.locator("#barcode-generator-list-file").setInputFiles({
    name: "stock.xlsx",
    mimeType: "application/octet-stream",
    buffer,
  });
  await expect(page.locator("#barcode-generator-list-source")).toHaveText("stock.xlsx: 3 rows");
  await page.getByLabel("Column with the codes").selectOption({ label: "UPC" });
  await page.getByLabel("Line above the bars").selectOption({ label: "Name" });
  await expect(page.getByLabel(/Put back the zeros at the start of 1 number/)).toBeChecked();
  await expect(page.locator("#barcode-generator-problems")).toContainText("1 code cannot be made");
  await expect(page.locator("#barcode-generator-problem-table")).toContainText("725272730700");
  const list = await save(page, /^Download 2 PNG files \(ZIP\)$/);
  expect(Object.keys(unzipSync(new Uint8Array(list.bytes)))).toEqual([
    "1-036000291452.png",
    "2-725272730706.png",
  ]);
});

test("prints labels exactly on the sheet, from the label chosen", async ({ page }) => {
  await openTool(page, PATH);
  await page.getByLabel("Number or text").fill("8901234567890");
  await page.getByLabel("Line above the bars").fill("Tea 250 g");
  await page.getByLabel("Save as").selectOption("labels");
  await page.getByLabel("Start at label").fill("5");
  await page.getByLabel("How many labels").fill("20");
  const { name, bytes } = await save(page, /^Download label sheet \(PDF\)$/);
  expect(name).toBe("barcode-labels.pdf");
  await expect(page.locator("#barcode-generator-message")).toContainText("20 labels on 2 sheets");
  expect(await pdfPages(bytes)).toEqual([
    { width: 595, height: 842, rotation: 0 },
    { width: 595, height: 842, rotation: 0 },
  ]);
  expect((await pdfTexts(bytes))[1]?.replace(/\s/g, "")).toContain("8901234567890");
  const [first, second] = await pdfPlaces(bytes);
  // Labels 5 to 21 on the first sheet, the other three on the second.
  expect([first?.shapes.length, second?.shapes.length]).toEqual([17, 3]);
  first?.shapes.forEach((bars, index) => {
    const at = index + 4;
    const left = 7.25 + (at % 3) * 66;
    const top = 15.15 + Math.floor(at / 3) * 38.1;
    // The bars of an EAN-13 are 95 modules of 0.33 mm, and stand in the middle of the label but for
    // the margins, which are 11 and 7 modules.
    expect(bars.width).toBeCloseTo(95 * 0.33, 1);
    expect(bars.x).toBeCloseTo(left + (63.5 - 113 * 0.33) / 2 + 11 * 0.33, 1);
    expect(bars.y).toBeGreaterThan(top + 1.5);
    expect(bars.y + bars.height).toBeLessThan(top + 38.1 - 1.5);
  });

  const test = await save(page, /^Download test page$/);
  const [sheet] = await pdfPlaces(test.bytes);
  expect(sheet?.shapes).toHaveLength(21);
  expect(sheet?.shapes[20]?.x).toBeCloseTo(7.25 + 132, 1);
  expect(sheet?.shapes[20]?.y).toBeCloseTo(15.15 + 6 * 38.1, 1);
});

for (const theme of ["light", "dark"] as const) {
  test(`axe finds no violations with a list and a label sheet, ${theme} theme`, async ({
    page,
  }) => {
    await useTheme(page, theme);
    await openTool(page, PATH);
    await page.getByLabel("Make").selectOption("list");
    await page.getByLabel("Codes, one a line").fill("8901234567890\n4006381333931\n123");
    await page.getByLabel("Save as").selectOption("labels");
    await page.getByLabel("Label sheet").selectOption("custom");
    await expect(page.getByLabel("Label width (mm)")).toHaveValue("64");
    await expect(page.locator("#barcode-generator-problem-table")).toBeVisible();
    await expectNoAxeViolations(page);
  });
}

test("structured data and Quick facts are the manifest's", async ({ page }) => {
  await openTool(page, PATH);
  await expectStructuredData(page, manifest, PATH);
  await expectQuickFacts(page, manifest);
});
