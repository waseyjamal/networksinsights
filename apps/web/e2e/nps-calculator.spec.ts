import { expect, type Page, test } from "@playwright/test";
import manifest from "../../../tools/calculators/nps-calculator/tool.config";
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

// NPS Calculator against `wrangler dev` (real CSP and headers): the corpus, the exit rules at their edges, and their source.

test.use({ baseURL: edgeURL });

const PATH = "/nps-calculator/";
const stat = (page: Page, id: string) => page.locator(`[data-stat="${id}"] dd`);

test("estimates the corpus, the lump sum and the pension", async ({ page }) => {
  const errors = collectErrors(page);
  const violations = await watchViolations(page);
  await openTool(page, PATH);
  await expect(stat(page, "corpus")).toHaveText("₹85,71,903");
  await expect(stat(page, "lump")).toHaveText("₹51,43,142");
  await expect(stat(page, "pension")).toHaveText("₹17,144");
  await page.getByLabel("Share for the annuity (%)").fill("20");
  await expect(stat(page, "lump")).toHaveText("₹68,57,523");
  await expect(page.locator("#nps-raised")).toHaveCount(0);
  await page.getByLabel("Subscriber").selectOption("government");
  await expect(stat(page, "lump")).toHaveText("₹51,43,142");
  await expect(page.locator("#nps-raised")).toBeVisible();
  expect(errors).toEqual([]);
  expect(await violations()).toEqual([]);
});

test("applies the rule for the size of the corpus", async ({ page }) => {
  await openTool(page, PATH);
  await page.getByLabel("Your age now").fill("59");
  await page.getByLabel("Paid in every month (₹)").fill("0");
  await page.getByLabel("Expected yearly return (%)").fill("0");
  await page.getByLabel("Share for the annuity (%)").fill("0");
  const corpus = page.getByLabel("In the account now (₹)");
  const rule = page.locator("#nps-rule");
  await corpus.fill("8,00,000");
  await expect(rule).toContainText("take the whole corpus");
  await expect(stat(page, "lump")).toHaveText("₹8,00,000");
  await corpus.fill("10,00,000");
  await expect(rule).toContainText("Between ₹8 lakh and ₹12 lakh you can choose");
  await expect(stat(page, "lump")).toHaveText("₹8,00,000");
  await corpus.fill("20,00,000");
  await expect(rule).toHaveText("At least ₹4,00,000 of this corpus must buy an annuity.");
});

test("checks the way out, saves the table and names its source", async ({ page }) => {
  await openTool(page, PATH);
  const leaving = page.getByLabel("How you leave");
  await leaving.selectOption("early");
  await expect(page.locator(".ni-field__error")).toHaveText(
    "From age 60 the normal exit rules apply.",
  );
  await expect(stat(page, "corpus")).toHaveText("–");
  await leaving.selectOption("late");
  await page.getByLabel("Subscriber").selectOption("government");
  await expect(leaving).toHaveValue("normal");
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Save the table as CSV" }).click();
  expect((await download).suggestedFilename()).toBe("nps-corpus.csv");
  await page.locator("summary", { hasText: "Source of the exit rules, read on" }).click();
  await expect(page.locator("#nps-sources a")).toHaveAttribute(
    "href",
    /^https:\/\/npstrust\.org\.in\//,
  );
});

test("fits a narrow phone", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await openTool(page, PATH);
  const wide = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(wide).toBeLessThanOrEqual(320);
});

for (const theme of ["light", "dark"] as const) {
  test(`axe finds no violations, ${theme} theme`, async ({ page }) => {
    await useTheme(page, theme);
    await openTool(page, PATH);
    await page.locator("summary", { hasText: "Source of the exit rules" }).click();
    await expectNoAxeViolations(page);
    await page.getByLabel("Your age now").fill("");
    await expect(page.locator(".ni-field__error")).toBeVisible();
    await expectNoAxeViolations(page);
  });
}

test("structured data and Quick facts match the page and the manifest", async ({ page }) => {
  await openTool(page, PATH);
  await expectStructuredData(page, manifest, PATH);
  await expectQuickFacts(page, manifest);
});
