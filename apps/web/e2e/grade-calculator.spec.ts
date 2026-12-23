import { expect, type Page, test } from "@playwright/test";
import manifest from "../../../tools/calculators/grade-calculator/tool.config";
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

// Grade Calculator against `wrangler dev` (real CSP and headers): the weighted grade, wrong boxes,
// an edited letter scale, and the score needed on the final, also when it is certain or impossible.

test.use({ baseURL: edgeURL });

const PATH = "/grade-calculator/";
const stat = (page: Page, id: string) => page.locator(`[data-stat="${id}"] dd`);
const tab = (page: Page, name: string) => page.getByRole("tab", { name });

test("weights the marks and leaves out what has none", async ({ page }) => {
  const errors = collectErrors(page);
  const violations = await watchViolations(page);
  await openTool(page, PATH);
  await expect(stat(page, "average")).toHaveText("81.6%");
  await expect(stat(page, "letter")).toHaveText("B");
  await expect(stat(page, "marked")).toHaveText("50");
  await page.getByRole("button", { name: "Add an item" }).click();
  await page.getByLabel("Mark 4").fill("100");
  await expect(page.locator(".ni-field__error")).toHaveText("Enter the weight.");
  await expect(stat(page, "average")).toHaveText("–");
  await page.getByLabel("Weight 4").fill("50");
  await expect(stat(page, "average")).toHaveText("90.8%");
  await page.getByRole("button", { name: "Remove item 2" }).click();
  await expect(stat(page, "average")).toHaveText("97.14%");
  expect(errors).toEqual([]);
  expect(await violations()).toEqual([]);
});

test("uses an edited letter scale", async ({ page }) => {
  await openTool(page, PATH);
  await page.locator("summary", { hasText: "Letter scale" }).click();
  await page.locator("#grade-scale").fill("Merit 80\nPass 50");
  await expect(stat(page, "letter")).toHaveText("Merit");
  await page.locator("#grade-scale").fill("Merit");
  await expect(page.locator(".ni-field__error")).toHaveText("“Merit” should look like: B 80");
});

test("finds the score for the final", async ({ page }) => {
  await openTool(page, PATH);
  await page.getByRole("button", { name: "Use this grade in Final exam" }).click();
  await expect(page.locator("#grade-carried")).toHaveText(
    "Carried over: 81.6% so far, 50% still to come.",
  );
  await tab(page, "Final exam").click();
  await expect(page.locator("#grade-exam-current")).toHaveValue("81.6");
  await expect(page.locator("#grade-exam-weight")).toHaveValue("50");
  await page.locator("#grade-exam-current").fill("82");
  await page.locator("#grade-exam-weight").fill("30");
  const needed = page.locator("#grade-needed");
  await expect(needed).toContainText("You need 92%");
  await expect(page.locator("#grade-table tbody tr").last()).toHaveText(/100%\s*87.4%\s*B/);
  await page.locator("#grade-exam-target").fill("90");
  await expect(needed).toContainText("Out of reach");
  await expect(needed).toContainText("you finish at 87.4%");
  await page.locator("#grade-exam-target").fill("50");
  await expect(needed).toContainText("Already secured");
});

for (const theme of ["light", "dark"] as const) {
  test(`axe finds no violations, ${theme} theme`, async ({ page }) => {
    await useTheme(page, theme);
    await openTool(page, PATH);
    await expectNoAxeViolations(page);
    await tab(page, "Final exam").click();
    await page.locator("#grade-exam-weight").fill("0");
    await expect(page.locator(".ni-field__error")).toBeVisible();
    await expectNoAxeViolations(page);
  });
}

test("structured data and Quick facts match the page and the manifest", async ({ page }) => {
  await openTool(page, PATH);
  await expectStructuredData(page, manifest, PATH);
  await expectQuickFacts(page, manifest);
});
