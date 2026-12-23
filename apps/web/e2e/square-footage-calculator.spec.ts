import { expect, type Page, test } from "@playwright/test";
import manifest from "../../../tools/calculators/square-footage-calculator/tool.config";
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

// Square Footage Calculator against `wrangler dev` (real CSP and headers): feet and inches, shapes
// that add up or are taken away, metres, boxes and cost, and wrong sides.

test.use({ baseURL: edgeURL });

const PATH = "/square-footage-calculator/";
const stat = (page: Page, id: string) => page.locator(`[data-stat="${id}"] dd`);
const buy = (page: Page) => page.locator("#sqft-buy");

test("adds rooms and takes areas away", async ({ page }) => {
  const errors = collectErrors(page);
  const violations = await watchViolations(page);
  await openTool(page, PATH);
  await expect(stat(page, "sqft")).toHaveText("125");
  await expect(stat(page, "sqyd")).toHaveText("13.89");
  await expect(stat(page, "m2")).toHaveText("11.61");
  await page.getByRole("button", { name: "Add an area" }).click();
  await expect(stat(page, "sqft")).toHaveText("125");
  await expect(page.locator(".ni-field__error")).toHaveCount(0);
  const second = page.locator('[data-shape="2"]');
  await second.getByLabel("Shape").selectOption("lshape");
  await second.getByLabel("Full length").fill("20");
  await expect(stat(page, "sqft")).toHaveText("–");
  await second.getByLabel("Full width").fill("15");
  await second.getByLabel("Corner length").fill("8 ft");
  await second.getByLabel("Corner width").fill("60 in");
  await expect(stat(page, "sqft")).toHaveText("385");
  await second.getByLabel("Take this area away").check();
  await expect(page.locator(".ni-alert")).toHaveText(
    "The areas taken away are larger than the rest.",
  );
  await page.getByRole("button", { name: "Remove area 1" }).click();
  await expect(page.locator("[data-shape]")).toHaveCount(1);
  await page.getByLabel("Take this area away").uncheck();
  await expect(stat(page, "sqft")).toHaveText("260");
  expect(errors).toEqual([]);
  expect(await violations()).toEqual([]);
});

test("counts boxes and cost", async ({ page }) => {
  await openTool(page, PATH);
  await expect(buy(page)).toHaveText("137.5 sq ft with waste");
  await page.locator("#sqft-price").fill("45");
  await page.getByLabel("The price is for").selectOption("box");
  await expect(page.locator(".ni-field__error")).toHaveText(
    "Enter what one box covers to use a price per box.",
  );
  await page.locator("#sqft-box").fill("22");
  await expect(buy(page)).toHaveText("137.5 sq ft with waste, 7 boxes, cost 315.00");
});

test("works in metres and names a wrong side", async ({ page }) => {
  await openTool(page, PATH);
  await page.getByLabel("Measured in").selectOption("metres");
  await expect(page.locator(".ni-field__error")).toHaveText("Enter metres, such as 3.75.");
  await page.getByLabel("Length").fill("4");
  await page.getByLabel("Width").fill("2.5");
  await expect(stat(page, "m2")).toHaveText("10");
  await expect(stat(page, "sqft")).toHaveText("107.64");
  await expect(buy(page)).toHaveText("11 m² with waste");
});

for (const theme of ["light", "dark"] as const) {
  test(`axe finds no violations, ${theme} theme`, async ({ page }) => {
    await useTheme(page, theme);
    await openTool(page, PATH);
    await expectNoAxeViolations(page);
    await page.getByRole("button", { name: "Add an area" }).click();
    await page.locator('[data-shape="2"]').getByLabel("Length").fill("x");
    await expect(page.locator(".ni-field__error")).toHaveCount(2);
    await expectNoAxeViolations(page);
  });
}

test("structured data and Quick facts match the page and the manifest", async ({ page }) => {
  await openTool(page, PATH);
  await expectStructuredData(page, manifest, PATH);
  await expectQuickFacts(page, manifest);
});
