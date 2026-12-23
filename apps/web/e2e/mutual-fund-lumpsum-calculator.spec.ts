import { expect, type Page, test } from "@playwright/test";
import manifest from "../../../tools/calculators/mutual-fund-lumpsum-calculator/tool.config";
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

// Mutual Fund Lumpsum Calculator against `wrangler dev` (real CSP and headers): growth, a goal, the return earned and the file.

test.use({ baseURL: edgeURL });

const PATH = "/mutual-fund-lumpsum-calculator/";
const stat = (page: Page, id: string) => page.locator(`[data-stat="${id}"] dd`);

test("estimates growth, with inflation, a cost and other returns", async ({ page }) => {
  const errors = collectErrors(page);
  const violations = await watchViolations(page);
  await openTool(page, PATH);
  await expect(stat(page, "value")).toHaveText("₹3,10,585");
  await expect(stat(page, "real")).toHaveText("₹1,73,429");
  await expect(page.locator("#lumpsum-sentence")).toContainText(
    "₹1,00,000 (1.00 lakh) could become ₹3,10,585 (3.11 lakh) in 10 years.",
  );
  await expect(page.locator("#lumpsum-scenarios tbody tr").nth(1)).toHaveText(/9.00%\s*₹2,36,736/);
  await page.getByLabel("Yearly inflation (%)").first().fill("");
  await expect(stat(page, "real")).toHaveCount(0);
  await page.getByLabel("Yearly fund cost (%)").fill("1");
  await expect(stat(page, "value")).toHaveText("₹2,80,887");
  await expect(stat(page, "cost")).toHaveText("₹29,697");
  expect(errors).toEqual([]);
  expect(await violations()).toEqual([]);
});

test("saves the yearly table", async ({ page }) => {
  await openTool(page, PATH);
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Save the table as CSV" }).click();
  expect((await download).suggestedFilename()).toBe("lumpsum-growth.csv");
});

test("works back from a goal and measures a past return", async ({ page }) => {
  await openTool(page, PATH);
  await page.getByRole("tab", { name: "Goal" }).click();
  await expect(stat(page, "needed")).toHaveText("₹2,39,392");
  await page.getByRole("tab", { name: "Past return" }).click();
  await expect(stat(page, "cagr")).toHaveText("12.47%");
  await page.getByLabel("Years held").fill("0");
  await expect(page.locator(".ni-field__error")).toHaveText("Enter at least one month.");
  await page.getByLabel("And months").fill("6");
  await expect(page.locator(".ni-alert", { hasText: "less than a year" })).toBeVisible();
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
    await expectNoAxeViolations(page);
    await page.getByLabel("Years", { exact: true }).fill("0");
    await expect(page.locator(".ni-field__error")).toBeVisible();
    await expectNoAxeViolations(page);
    for (const name of ["Goal", "Past return"]) {
      await page.getByRole("tab", { name }).click();
      await expectNoAxeViolations(page);
    }
  });
}

test("structured data and Quick facts match the page and the manifest", async ({ page }) => {
  await openTool(page, PATH);
  await expectStructuredData(page, manifest, PATH);
  await expectQuickFacts(page, manifest);
});
