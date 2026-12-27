import { expect, type Page, test } from "@playwright/test";
import manifest from "../../../tools/calculators/fraction-calculator/tool.config";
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

// Fraction Calculator against `wrangler dev` (real CSP and headers): every operation, the working,
// repeating decimals, going on with an answer, and refusals that name the box.

test.use({ baseURL: edgeURL });

const PATH = "/fraction-calculator/";
const stat = (page: Page, id: string) => page.locator(`[data-stat="${id}"] dd`);
const answer = (page: Page) => page.locator("#fraction-answer");
const operation = (page: Page) => page.getByLabel("Operation");

test("adds with the working shown", async ({ page }) => {
  const errors = collectErrors(page);
  const violations = await watchViolations(page);
  await openTool(page, PATH);
  await expect(answer(page)).toHaveText("13/6");
  await expect(stat(page, "mixed")).toHaveText("2 1/6");
  await expect(stat(page, "decimal")).toHaveText("2.1(6)");
  await expect(page.locator("#fraction-steps .font-mono")).toHaveText([
    "1 1/2 = (1 × 2 + 1)/2 = 3/2",
    "3/2 = 9/6 and 2/3 = 4/6",
    "9/6 + 4/6 = 13/6",
    "13/6 = 2 1/6",
  ]);
  expect(errors).toEqual([]);
  expect(await violations()).toEqual([]);
});

test("does the other operations and goes on with an answer", async ({ page }) => {
  await openTool(page, PATH);
  await operation(page).selectOption("subtract");
  await expect(answer(page)).toHaveText("5/6");
  await operation(page).selectOption("multiply");
  await expect(answer(page)).toHaveText("1");
  await operation(page).selectOption("divide");
  await expect(answer(page)).toHaveText("9/4");
  await page.getByRole("button", { name: "Go on with the answer" }).click();
  await expect(page.getByLabel("First number")).toHaveValue("9/4");
  await page.getByLabel("First number").fill("1/3");
  await page.getByLabel("Second number").fill("0.33");
  await operation(page).selectOption("compare");
  await expect(answer(page)).toHaveText("1/3 > 0.33");
  await expect(page.locator("#fraction-relation")).toHaveText(
    "The first number is greater than the second.",
  );
  await operation(page).selectOption("simplify");
  await expect(page.getByLabel("Second number")).toHaveCount(0);
  await page.getByLabel("First number").fill("6/8");
  await expect(answer(page)).toHaveText("3/4");
});

test("refuses a zero bottom number and dividing by zero", async ({ page }) => {
  await openTool(page, PATH);
  const error = page.locator(".ni-field__error");
  await page.getByLabel("Second number").fill("1/0");
  await expect(error).toHaveText("The bottom number cannot be 0.");
  await expect(answer(page)).toHaveText("–");
  await page.getByLabel("Second number").fill("0");
  await expect(answer(page)).toHaveText("3/2");
  await operation(page).selectOption("divide");
  await expect(error).toHaveText("Dividing by 0 has no answer.");
});

for (const theme of ["light", "dark"] as const) {
  test(`axe finds no violations, ${theme} theme`, async ({ page }) => {
    await useTheme(page, theme);
    await openTool(page, PATH);
    await expectNoAxeViolations(page);
    await page.getByLabel("Second number").fill("x");
    await expect(page.locator(".ni-field__error")).toBeVisible();
    await expectNoAxeViolations(page);
  });
}

test("structured data and Quick facts match the page and the manifest", async ({ page }) => {
  await openTool(page, PATH);
  await expectStructuredData(page, manifest, PATH);
  await expectQuickFacts(page, manifest);
});
