import { readFileSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import manifest from "../../../tools/generators/handwriting-worksheet-maker/tool.config";
import { edgeURL } from "./edge";
import { collectErrors } from "./helpers";
import { pdfPlaces } from "./support/pdf-places";
import { pdfPages } from "./support/test-pdf";
import {
  expectNoAxeViolations,
  expectQuickFacts,
  expectStructuredData,
  openTool,
  useTheme,
  watchViolations,
} from "./tool-page";

// Handwriting Worksheet Maker against `wrangler dev` (real CSP and headers). The saved PDFs are read
// back in Node: the ruled lines are measured in millimetres, and the letters must stand on them.

test.use({ baseURL: edgeURL });

const PATH = "/handwriting-worksheet-maker/";
const words = (page: Page) => page.getByLabel("Words to practise");
const facts = (page: Page) => page.locator("#handwriting-worksheet-maker-facts");
const download = (page: Page) => page.getByRole("button", { name: "Download worksheet (PDF)" });

async function save(page: Page) {
  const [saved] = await Promise.all([
    page.waitForEvent("download", { timeout: 30_000 }),
    download(page).click(),
  ]);
  return { name: saved.suggestedFilename(), bytes: readFileSync((await saved.path()) ?? "") };
}

test("makes a sheet whose lines are the chosen height apart", async ({ page }) => {
  const errors = collectErrors(page);
  const violations = await watchViolations(page);
  const fonts: string[] = [];
  page.on("request", (request) => {
    if (request.url().includes("/vendor/expo-google-fonts")) fonts.push(request.url());
  });
  await openTool(page, PATH);
  await expect(download(page)).toBeDisabled();
  expect(fonts).toEqual([]);
  await words(page).fill("Asha\nकमल");
  await page.getByLabel("Height of the letters").selectOption("20");
  await page.getByLabel("Heading (optional)").fill("My words");
  await expect(facts(page)).toHaveText("1 page, letters 20 mm high.", { timeout: 30_000 });
  // The joined letters are not needed, so they are not fetched.
  expect(fonts.some((url) => url.includes("andika"))).toBe(true);
  expect(fonts.some((url) => url.includes("playwrite"))).toBe(false);

  const { name, bytes } = await save(page);
  expect(name).toBe("handwriting-worksheet.pdf");
  const [sheet] = await pdfPlaces(bytes);
  expect(sheet?.texts.map(({ text }) => text).join(" ")).toContain("My words");
  // Lines right across the page: four for each of the four rows.
  const lines = (sheet?.shapes ?? []).filter(({ width, height }) => width > 170 && height < 1);
  expect(lines).toHaveLength(16);
  const rows = [0, 4, 8, 12].map((at) =>
    lines
      .map((line) => line.y + line.height / 2)
      .sort((a, b) => a - b)
      .slice(at, at + 4),
  );
  for (const [index, [first = 0, second = 0, third = 0]] of rows.entries()) {
    // English: the top line to the base line. Hindi: the head line to the base line.
    const height = index < 2 ? third - first : third - second;
    expect(Math.abs(height - 20)).toBeLessThan(0.1);
  }
  await expect(page.locator("#handwriting-worksheet-maker-message")).toContainText("1 page saved.");
  expect(errors).toEqual([]);
  expect(await violations()).toEqual([]);
});

test("draws the preview and turns the pages of a ready-made set", async ({ page, browserName }) => {
  await openTool(page, PATH);
  await page.getByLabel("Add ready-made lines").selectOption({ label: "A a to Z z" });
  await expect(words(page)).toHaveValue(/^A a\nB b\n[\s\S]*Z z$/);
  await expect(facts(page)).toContainText("4 pages", { timeout: 30_000 });
  await page.getByRole("button", { name: "Next page" }).click();
  await expect(page.getByText("Page 2 of 4")).toBeVisible();
  // Playwright's WebKit on Windows cannot draw in a worker; the sheet is made all the same.
  if (browserName !== "webkit")
    await expect(page.locator("#handwriting-worksheet-maker-preview")).toHaveAttribute(
      "alt",
      "Page 2 of the worksheet",
    );
  const { bytes } = await save(page);
  expect(await pdfPages(bytes)).toHaveLength(4);
});

test("turns the paper and takes joined letters in outlines", async ({ page }) => {
  await openTool(page, PATH);
  await words(page).fill("Good morning");
  await page.getByLabel("English letters").selectOption("joined");
  await page.getByLabel("Letters to trace").selectOption("outline");
  await page.getByLabel("Direction").selectOption("landscape");
  await page.getByLabel("Paper").selectOption("letter");
  await expect(facts(page)).toContainText("1 page", { timeout: 30_000 });
  const { bytes } = await save(page);
  expect(await pdfPages(bytes)).toEqual([{ width: 792, height: 612, rotation: 0 }]);
});

test("lists what it cannot trace, and says when it is too much", async ({ page }) => {
  await openTool(page, PATH);
  await words(page).fill("வணக்கம்\nhippopotamus\nok");
  await page.getByLabel("Height of the letters").selectOption("25");
  const table = page.locator("#handwriting-worksheet-maker-problem-table");
  await expect(table).toContainText("Tamil", { timeout: 30_000 });
  await expect(table).toContainText("It is wider than the page.");
  await expect(facts(page)).toContainText("1 page");

  await words(page).fill("a\n".repeat(200));
  await expect(page.locator("#handwriting-worksheet-maker-many")).toContainText(
    "20 can be made at a time",
    { timeout: 30_000 },
  );
  await expect(download(page)).toBeDisabled();
});

for (const theme of ["light", "dark"] as const) {
  test(`axe finds no violations with a preview and a text left out, ${theme} theme`, async ({
    page,
  }) => {
    await useTheme(page, theme);
    await openTool(page, PATH);
    await words(page).fill("Asha\nவணக்கம்");
    await expect(facts(page)).toContainText("1 page", { timeout: 30_000 });
    await expectNoAxeViolations(page);
  });
}

test("structured data and Quick facts are the manifest's", async ({ page }) => {
  await openTool(page, PATH);
  await expectStructuredData(page, manifest, PATH);
  await expectQuickFacts(page, manifest);
});
