import { expect, type Page, test } from "@playwright/test";
import manifest from "../../../tools/calculators/calorie-deficit-calculator/tool.config";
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

// Calorie Deficit Calculator against `wrangler dev` (real CSP and headers): the published equation,
// the least intake, the refusals that protect a visitor, both unit systems, and the sources.

test.use({ baseURL: edgeURL });

const PATH = "/calorie-deficit-calculator/";
const stat = (page: Page, id: string) => page.locator(`[data-stat="${id}"] dd`);

test("estimates use, intake and time", async ({ page }) => {
  const errors = collectErrors(page);
  const violations = await watchViolations(page);
  await openTool(page, PATH);
  await expect(stat(page, "resting")).toHaveText("1,500");
  await expect(stat(page, "burn")).toHaveText("2,320");
  await expect(stat(page, "intake")).toHaveText("1,820");
  await expect(stat(page, "deficit")).toHaveText("500");
  await expect(page.locator("#deficit-time")).toHaveText(
    "Estimated time to 70.0 kg: about 27 weeks. The simple 3,500-calorie rule would say 23.",
  );
  await expect(page.locator("#deficit-table tbody tr").last()).toHaveText(/27\s*70.0 kg\s*2,160/);
  await page.getByLabel("Equation for").selectOption("male");
  await expect(stat(page, "resting")).toHaveText("1,660");
  expect(errors).toEqual([]);
  expect(await violations()).toEqual([]);
});

test("never shows less than the least intake", async ({ page }) => {
  await openTool(page, PATH);
  await page.getByLabel("Weight now (kg)").fill("60");
  await page.getByLabel("Goal weight (kg)").fill("55");
  await page.getByLabel("Activity").selectOption("sitting");
  await page.getByLabel("Pace at the start").selectOption("2");
  await expect(stat(page, "intake")).toHaveText("1,200");
  await expect(page.locator("#deficit-raised")).toContainText("less than 1,200 calories a day");
});

test("refuses an underweight goal, an underweight body and ages outside the study", async ({
  page,
}) => {
  await openTool(page, PATH);
  const error = page.locator(".ni-field__error");
  await page.getByLabel("Goal weight (kg)").fill("45");
  await expect(error).toHaveText("For this height the lowest goal is 50.4 kg, a BMI of 18.5.");
  await expect(stat(page, "intake")).toHaveText("–");
  await page.getByLabel("Weight now (kg)").fill("48");
  await expect(page.locator(".ni-alert", { hasText: "Please talk to a doctor" })).toBeVisible();
  await expect(stat(page, "intake")).toHaveText("–");
  await page.getByLabel("Age").fill("16");
  await expect(error).toHaveText(/^Enter an age from 19 to 78/);
});

test("keeps the same person when the units change, and lists its sources", async ({ page }) => {
  await openTool(page, PATH);
  await page.getByLabel("Units").selectOption("imperial");
  await expect(page.getByLabel("Weight now (lb)")).toHaveValue("176.4");
  await expect(page.getByLabel("Goal weight (lb)")).toHaveValue("154.3");
  await expect(stat(page, "burn")).toHaveText("2,320");
  await page.locator("summary", { hasText: "Sources, read on 2026-12-23" }).click();
  await expect(page.locator("#deficit-sources a")).toHaveCount(6);
});

for (const theme of ["light", "dark"] as const) {
  test(`axe finds no violations, ${theme} theme`, async ({ page }) => {
    await useTheme(page, theme);
    await openTool(page, PATH);
    await page.locator("summary", { hasText: "Sources" }).click();
    await expect(page.locator("#deficit-sources")).toBeVisible();
    await expectNoAxeViolations(page);
    await page.getByLabel("Goal weight (kg)").fill("45");
    await expect(page.locator(".ni-field__error")).toBeVisible();
    await expectNoAxeViolations(page);
  });
}

test("structured data and Quick facts match the page and the manifest", async ({ page }) => {
  await openTool(page, PATH);
  await expectStructuredData(page, manifest, PATH);
  await expectQuickFacts(page, manifest);
});
