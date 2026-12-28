import { readFileSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import { unzipSync } from "fflate";
import manifest from "../../../tools/generators/certificate-maker/tool.config";
import { edgeURL } from "./edge";
import { collectErrors } from "./helpers";
import { pdfPlaces } from "./support/pdf-places";
import { makeTestPng } from "./support/test-image";
import { pdfPages, pdfTexts } from "./support/test-pdf";
import { testWorkbook, textCell } from "./support/test-workbook";
import {
  expectNoAxeViolations,
  expectQuickFacts,
  expectStructuredData,
  openTool,
  useTheme,
  watchViolations,
} from "./tool-page";

// Bulk Certificate Maker against `wrangler dev` (real CSP and headers). The saved PDFs are read back
// in Node: a page for each person, and each name in the middle of its page.

test.use({ baseURL: edgeURL });

const PATH = "/certificate-maker/";
const names = (page: Page) => page.getByLabel("Names", { exact: true });
const facts = (page: Page) => page.locator("#certificate-maker-facts");

async function save(page: Page) {
  const [saved] = await Promise.all([
    page.waitForEvent("download", { timeout: 30_000 }),
    page.getByRole("button", { name: /^Download certificates/ }).click(),
  ]);
  return { name: saved.suggestedFilename(), bytes: readFileSync((await saved.path()) ?? "") };
}

test("makes a page for each person, with the name in the middle", async ({ page }) => {
  const errors = collectErrors(page);
  const violations = await watchViolations(page);
  // The fonts wait until there is a name to set.
  const fonts: string[] = [];
  page.on("request", (request) => {
    if (request.url().includes("/vendor/expo-google-fonts")) fonts.push(request.url());
  });
  await openTool(page, PATH);
  await expect(page.getByRole("button", { name: "Download certificates (PDF)" })).toBeDisabled();
  expect(fonts).toEqual([]);
  await names(page).fill("Asha Rao\nकमला देवी\nImran Khan");
  await expect(facts(page)).toContainText("3 certificates ready.", { timeout: 30_000 });
  await page.getByRole("button", { name: "Next person" }).click();
  await expect(page.locator("#certificate-maker-canvas-label")).toHaveText("Certificate 2 of 3");
  const { name, bytes } = await save(page);
  expect(name).toBe("certificates.pdf");
  expect(await pdfPages(bytes)).toEqual(
    [1, 2, 3].map(() => ({ width: 842, height: 595, rotation: 0 })),
  );
  const pages = await pdfPlaces(bytes);
  for (const [index, person] of ["Asha Rao", "कमला", "Imran Khan"].entries()) {
    const texts = pages[index]?.texts ?? [];
    expect(texts.some(({ text }) => text.includes("Certificate of Achievement"))).toBe(true);
    if (person === "कमला") continue;
    const own = texts.filter(({ text }) => person.includes(text) && text.length > 2);
    const left = Math.min(...own.map(({ x }) => x));
    const right = Math.max(...own.map(({ x, width }) => x + width));
    expect((left + right) / 2).toBeCloseTo(297 / 2, 0);
  }
  expect((await pdfTexts(bytes))[1]).toContain("कमला");
  expect(errors).toEqual([]);
  expect(await violations()).toEqual([]);
});

test("a text can be chosen from a list instead of on the certificate", async ({ page }) => {
  await openTool(page, PATH);
  const list = page.getByLabel("Text or picture to change");
  const names = (await list.locator("option").allTextContents()).slice(1);
  expect(names.length).toBeGreaterThan(2);
  for (const [index, name] of names.entries()) {
    await list.selectOption({ index: index + 1 });
    await expect(page.locator(".ni-pagecanvas__item[aria-pressed=true]")).toHaveCount(1);
    await expect(list.locator("option:checked")).toHaveText(name);
  }
});

test("fills in every column of an Excel file, and makes a ZIP with a PDF for each person", async ({
  page,
}) => {
  await openTool(page, PATH);
  const rows = [
    ["Roll no", "Student name", "Class"],
    ["1", "Dr. Asha Rao", "7 B"],
    ["2", "Ravi/Kumar", "8 A"],
  ];
  const xml = rows
    .map(
      (row, r) =>
        `<row r="${r + 1}">${row.map((value, c) => textCell(`${"ABC"[c]}${r + 1}`, value)).join("")}</row>`,
    )
    .join("");
  await page.locator("#certificate-maker-list-file").setInputFiles({
    name: "class.xlsx",
    mimeType: "application/octet-stream",
    buffer: testWorkbook([{ name: "Class", xml: `<sheetData>${xml}</sheetData>` }]),
  });
  await expect(page.getByLabel("Column with the names")).toHaveValue("1");
  await page.getByRole("button", { name: /^Text: for good work/ }).focus();
  const text = page.getByLabel("Text", { exact: true });
  await text.fill("of class {Clas}");
  await expect(page.getByText("No column is called Clas.")).toBeVisible();
  await text.fill("of class {Class}");
  await expect(facts(page)).toContainText("2 certificates ready.", { timeout: 30_000 });
  await page.getByLabel("Save as").selectOption("zip");
  const { name, bytes } = await save(page);
  expect(name).toBe("certificates.zip");
  const files = unzipSync(new Uint8Array(bytes));
  expect(Object.keys(files)).toEqual([
    "1 Dr. Asha Rao.pdf",
    expect.stringMatching(/^2 Ravi.Kumar\.pdf$/),
  ]);
  const second = Object.values(files)[1] ?? new Uint8Array();
  expect(await pdfPages(Buffer.from(second))).toHaveLength(1);
  const words = (await pdfTexts(Buffer.from(second)))[0] ?? "";
  expect(words).toContain("of class 8 A");
  expect(words).not.toContain("Asha");
});

test("moves parts with the mouse and the keys, on a background of the visitor's own", async ({
  page,
}) => {
  await openTool(page, PATH);
  await names(page).fill("Asha Rao");
  await page.getByLabel("Design").selectOption("own");
  await expect(page.getByRole("button", { name: "Download certificates (PDF)" })).toBeDisabled();
  await page
    .locator("#certificate-maker-background")
    .setInputFiles(await makeTestPng(page, "frame.png", { width: 840, height: 594 }));
  await expect(facts(page)).toContainText("1 certificate ready.", { timeout: 30_000 });
  await page
    .locator("#certificate-maker-logo")
    .setInputFiles(await makeTestPng(page, "logo.png", { width: 200, height: 100 }));
  const logo = page.getByRole("button", { name: "Logo", exact: true });
  await expect(logo).toBeVisible();
  await expect(page.getByLabel("Width (%)")).toHaveValue("19.8");
  await page.getByLabel("Width (%)").fill("20");
  await page.getByLabel("From the left (%)").fill("10");
  await page.getByLabel("From the top (%)").fill("5");
  await logo.focus();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Shift+ArrowDown");
  await expect(page.getByLabel("From the top (%)")).toHaveValue("15");

  const title = page.getByRole("button", { name: /^Text: Certificate/ });
  await title.scrollIntoViewIfNeeded();
  const canvas = await page.locator("#certificate-maker-canvas").boundingBox();
  const box = await title.boundingBox();
  if (!canvas || !box) throw new Error("nothing to drag");
  // At its right end: the logo lies over its left one.
  const [x, y] = [box.x + box.width - 20, box.y + box.height / 2];
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x, y + canvas.height * 0.3, { steps: 4 });
  await page.mouse.up();
  await expect(page.getByLabel("From the top (%)")).toHaveValue(/^4[67]/);

  const [places] = await pdfPlaces((await save(page)).bytes);
  const [frame, mark] = places?.images ?? [];
  // The whole background, as large as A4 lets it be, and the logo where it was put.
  expect(frame?.height).toBeCloseTo(210, 0);
  expect(mark?.x).toBeCloseTo(0.11 * 297, 0);
  expect(mark?.y).toBeCloseTo(0.15 * 210, 0);
  expect(mark?.width).toBeCloseTo(0.2 * 297, 0);
  expect(mark?.height).toBeCloseTo(0.1 * 297, 0);
  expect(places?.texts.find(({ text }) => text.startsWith("Certificate"))?.y).toBeGreaterThan(
    0.47 * 210,
  );
});

test("lists the names that cannot be set, and makes the others", async ({ page }) => {
  await openTool(page, PATH);
  await names(page).fill(`Asha Rao\nராஜா\n${"Wolfeschlegelsteinhausen ".repeat(8)}`);
  const table = page.locator("#certificate-maker-problem-table");
  await expect(table).toContainText("Tamil letters", { timeout: 30_000 });
  await expect(table).toContainText("too long for its line");
  await expect(facts(page)).toContainText("1 certificate ready.");
  expect(await pdfPages((await save(page)).bytes)).toHaveLength(1);
});

for (const theme of ["light", "dark"] as const) {
  test(`axe finds no violations with a preview and a text selected, ${theme} theme`, async ({
    page,
  }) => {
    await useTheme(page, theme);
    await openTool(page, PATH);
    await names(page).fill("Asha Rao\nImran Khan");
    await expect(facts(page)).toContainText("2 certificates ready.", { timeout: 30_000 });
    await expect(page.getByLabel("Text", { exact: true })).toBeVisible();
    await expectNoAxeViolations(page);
  });
}

test("structured data and Quick facts are the manifest's", async ({ page }) => {
  await openTool(page, PATH);
  await expectStructuredData(page, manifest, PATH);
  await expectQuickFacts(page, manifest);
});
