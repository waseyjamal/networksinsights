import { expect, type Page, test } from "@playwright/test";
import manifest from "../../../tools/calculators/gpa-calculator/tool.config";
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

// GPA Calculator against `wrangler dev` (real CSP and headers): a term, earlier terms, the scales and a target.

test.use({ baseURL: edgeURL });

const PATH = "/gpa-calculator/";
const stat = (page: Page, id: string) => page.locator(`[data-stat="${id}"] dd`);

test("works out the term and the cumulative GPA", async ({ page }) => {
  const errors = collectErrors(page);
  const violations = await watchViolations(page);
  await openTool(page, PATH);
  await expect(stat(page, "term")).toHaveText("3.42");
  await expect(stat(page, "overall")).toHaveText("3.42");
  await page.getByLabel("GPA before this term (optional)").fill("3.2");
  await expect(page.locator(".ni-field__error")).toHaveText("Enter the credits behind that GPA.");
  await page.getByLabel("Credits before this term").fill("30");
  await expect(stat(page, "overall")).toHaveText("3.26");
  await page.getByRole("button", { name: "Add a course" }).click();
  await page.getByLabel("Grade 4").selectOption("F");
  await page.getByLabel("Credits 4").fill("2");
  await expect(stat(page, "term")).toHaveText("2.85");
  await page.getByRole("button", { name: "Remove course 4" }).click();
  await expect(stat(page, "term")).toHaveText("3.42");
  expect(errors).toEqual([]);
  expect(await violations()).toEqual([]);
});

test("changes the scale, its points and the weight of a course", async ({ page }) => {
  await openTool(page, PATH);
  await page.getByLabel("Weighted: extra points for harder courses").check();
  await page.getByLabel("Level 1").selectOption("1");
  await expect(stat(page, "term")).toHaveText("3.72");
  await page.getByLabel("Scale", { exact: true }).selectOption("ten");
  // B+ is 7, B is 6 and A is 8 here, with one extra point on the first course.
  await expect(stat(page, "term")).toHaveText("7.30");
  await page.locator("summary", { hasText: "Points for each grade" }).click();
  await page.getByLabel("Grade and points, one per line").fill("A 5\nB");
  await expect(page.locator(".ni-field__error")).toContainText("Line 2");
});

test("finds the average for a target, also from the figures of the first tab", async ({ page }) => {
  await openTool(page, PATH);
  await page.getByRole("button", { name: "Use this in Target" }).click();
  await expect(page.locator("#gpa-carried")).toContainText("3.42 over 10 credits");
  await page.getByRole("tab", { name: "Target" }).click();
  await expect(page.getByLabel("GPA now")).toHaveValue("3.42");
  await page.getByLabel("GPA now").fill("3.2");
  await page.getByLabel("Credits so far").fill("60");
  await expect(page.locator("#gpa-needed")).toContainText("You need 3.80");
  await page.getByLabel("GPA you want").fill("3.7");
  await expect(page.locator("#gpa-needed")).toContainText("Out of reach");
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
    await page.getByLabel("Weighted: extra points for harder courses").check();
    await page.locator("summary", { hasText: "Points for each grade" }).click();
    await page.getByLabel("Credits 1").fill("x");
    await expect(page.locator(".ni-field__error")).toBeVisible();
    await expectNoAxeViolations(page);
    await page.getByRole("tab", { name: "Target" }).click();
    await expectNoAxeViolations(page);
  });
}

test("structured data and Quick facts match the page and the manifest", async ({ page }) => {
  await openTool(page, PATH);
  await expectStructuredData(page, manifest, PATH);
  await expectQuickFacts(page, manifest);
});
