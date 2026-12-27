import { expect, type Page, test } from "@playwright/test";
import manifest from "../../../tools/generators/random-number-generator/tool.config";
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

// Random Number Generator against `wrangler dev` (real CSP and headers): draws stay in range, never
// repeat when told not to, respect what is left out, and impossible draws say why.

test.use({ baseURL: edgeURL });

const PATH = "/random-number-generator/";
const drawButton = (page: Page) => page.locator("#rng-draw");
const tiles = async (page: Page) =>
  (await page.locator("#rng-tiles li").allTextContents()).map(Number);
const list = async (page: Page) => (await page.locator("#rng-list").inputValue()).split("\n");

test("draws one number in range, again and again", async ({ page }) => {
  const errors = collectErrors(page);
  const violations = await watchViolations(page);
  await openTool(page, PATH);
  await page.getByLabel("Lowest", { exact: true }).fill("-3");
  await page.getByLabel("Highest", { exact: true }).fill("3");
  for (let i = 1; i <= 10; i += 1) {
    await drawButton(page).click();
    await expect(page.locator(`[data-draws="${i}"]`)).toBeVisible();
    const [value = Number.NaN] = await tiles(page);
    expect(value).toBeGreaterThanOrEqual(-3);
    expect(value).toBeLessThanOrEqual(3);
  }
  expect(errors).toEqual([]);
  expect(await violations()).toEqual([]);
});

test("the lottery preset draws six different numbers in order", async ({ page }) => {
  await openTool(page, PATH);
  await page.getByRole("button", { name: "6 of 49" }).click();
  const drawn = await tiles(page);
  expect(new Set(drawn).size).toBe(6);
  expect(drawn).toEqual([...drawn].sort((a, b) => a - b));
  await expect(page.locator('[data-stat="sum"] dd')).toHaveText(
    String(drawn.reduce((sum, value) => sum + value, 0)),
  );
});

test("a full draw without repeats leaves out what it was told to", async ({ page }) => {
  await openTool(page, PATH);
  await page.getByLabel("Highest", { exact: true }).fill("250");
  await page.getByLabel("Leave out").fill("17, 101 to 120");
  await expect(page.locator("#rng-available")).toHaveText(
    "229 possible numbers, each equally likely.",
  );
  await page.getByLabel("How many").fill("229");
  await page.getByLabel("Order").selectOption("ascending");
  await drawButton(page).click();
  const expected = Array.from({ length: 250 }, (_, i) => i + 1).filter(
    (n) => n !== 17 && (n < 101 || n > 120),
  );
  expect(await list(page)).toEqual(expected.map(String));
});

test("decimals keep to multiples, and the CSV holds the draw", async ({ page }) => {
  await openTool(page, PATH);
  await page.getByLabel("Lowest", { exact: true }).fill("0");
  await page.getByLabel("Highest", { exact: true }).fill("1");
  await page.getByLabel("Decimal places").selectOption("2");
  await page.getByLabel("Only multiples of").fill("0.25");
  await page.getByLabel("How many").fill("5");
  await page.getByLabel("Order").selectOption("descending");
  await drawButton(page).click();
  const all = ["1.00", "0.75", "0.50", "0.25", "0.00"];
  expect(await list(page)).toEqual(all);
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Save as CSV" }).click();
  const stream = await (await download).createReadStream();
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(chunk as Buffer);
  expect(Buffer.concat(chunks).toString("utf8")).toBe(
    `Position,Number\r\n${all.map((value, i) => `${i + 1},${value}`).join("\r\n")}\r\n`,
  );
});

test("draws 10,000 numbers and refuses what cannot be drawn", async ({ page }) => {
  await openTool(page, PATH);
  await page.getByLabel("Highest", { exact: true }).fill("10000");
  await page.getByLabel("How many").fill("10000");
  await drawButton(page).click();
  await expect(page.getByText("10,000 numbers drawn.")).toBeVisible();
  expect(new Set(await list(page)).size).toBe(10_000);
  const error = page.locator(".ni-field__error");
  await page.getByLabel("Highest", { exact: true }).fill("49");
  await expect(error).toHaveText(/^Only 49 different numbers fit these settings\./);
  await expect(drawButton(page)).toBeDisabled();
  await page.getByLabel("No repeats").uncheck();
  await expect(drawButton(page)).toBeEnabled();
  await page.getByLabel("Highest", { exact: true }).fill("0");
  await expect(error).toHaveText("The highest number must not be below the lowest.");
});

for (const theme of ["light", "dark"] as const) {
  test(`axe finds no violations, ${theme} theme`, async ({ page }) => {
    await useTheme(page, theme);
    await openTool(page, PATH);
    await page.getByRole("button", { name: "6 of 49" }).click();
    await page.getByLabel("Leave out").fill("x");
    await expect(page.locator(".ni-field__error")).toBeVisible();
    await expect(page.locator("#rng-list")).toBeVisible();
    await expectNoAxeViolations(page);
  });
}

test("structured data and Quick facts match the page and the manifest", async ({ page }) => {
  await openTool(page, PATH);
  await expectStructuredData(page, manifest, PATH);
  await expectQuickFacts(page, manifest);
});
