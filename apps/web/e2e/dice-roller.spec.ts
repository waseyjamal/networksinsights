import { expect, type Page, test } from "@playwright/test";
import manifest from "../../../tools/generators/dice-roller/tool.config";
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

// Dice Roller against `wrangler dev` (real CSP and headers): dice buttons and typed notation roll
// within range, dropped dice are marked and left out of the total, the odds are the exact ones,
// and bad notation is refused with the reason.

test.use({ baseURL: edgeURL });

const PATH = "/dice-roller/";
const total = (page: Page) => page.locator("#dice-roller-total");
const notation = (page: Page) => page.locator("#dice-roller-notation");

async function totalValue(page: Page): Promise<number> {
  await expect(total(page)).toHaveAttribute("data-total", /^-?\d+$/);
  return Number(await total(page).getAttribute("data-total"));
}

test("dice buttons roll within range", async ({ page }) => {
  const errors = collectErrors(page);
  const violations = await watchViolations(page);
  await openTool(page, PATH);
  await page.getByLabel("How many").fill("3");
  for (let i = 0; i < 10; i += 1) {
    await page.getByRole("button", { name: "d6", exact: true }).click();
    const value = await totalValue(page);
    expect(value).toBeGreaterThanOrEqual(3);
    expect(value).toBeLessThanOrEqual(18);
  }
  await expect(notation(page)).toHaveValue("3d6");
  await expect(page.locator("[data-term='0'] li")).toHaveCount(3);
  await expect(page.locator("#dice-roller-history li")).toHaveCount(10);
  expect(errors).toEqual([]);
  expect(await violations()).toEqual([]);
});

test("keep highest drops a die and leaves it out of the total", async ({ page }) => {
  await openTool(page, PATH);
  await page.getByRole("button", { name: "Ability score (4d6kh3)" }).click();
  const dice = page.locator("[data-term='0'] li");
  await expect(dice).toHaveCount(4);
  await expect(page.locator("[data-term='0'] li", { hasText: "dropped" })).toHaveCount(1);
  const faces = (await dice.locator("span[aria-hidden]").allTextContents()).map(Number);
  const kept = [...faces].sort((a, b) => b - a).slice(0, 3);
  expect(await totalValue(page)).toBe(kept.reduce((sum, face) => sum + face, 0));
});

test("shows the exact odds", async ({ page }) => {
  await openTool(page, PATH);
  await notation(page).fill("4d6kh3");
  await expect(page.locator("#dice-roller-stats")).toHaveText(
    "Lowest 3, highest 18, average 12.24.",
  );
  await page.getByLabel("Chance of at least").fill("15");
  await expect(page.locator("#dice-roller-chance")).toHaveText("23.1%");
  await notation(page).fill("2d20kh1");
  await expect(page.locator("#dice-roller-chance")).toHaveText("51.0%");
  await page.locator("summary", { hasText: "Every total and its chance" }).click();
  await expect(
    page.locator("#dice-roller-table tr", {
      has: page.getByRole("rowheader", { name: "1", exact: true }),
    }),
  ).toHaveText(/^1\s*0\.25%\s*100%$/);
});

test("typed notation rolls with a modifier, and exploding dice have no odds", async ({ page }) => {
  await openTool(page, PATH);
  await notation(page).fill("1d4+10");
  await page.getByRole("button", { name: "Roll", exact: true }).click();
  const value = await totalValue(page);
  expect(value).toBeGreaterThanOrEqual(11);
  expect(value).toBeLessThanOrEqual(14);
  await expect(page.getByRole("heading", { name: "Result of 1d4 + 10" })).toBeVisible();
  await notation(page).fill("3d6!");
  await expect(page.locator(".ni-alert")).toHaveText(
    "Exploding dice have no highest total, so the odds are not shown.",
  );
});

test("refuses bad notation and says why", async ({ page }) => {
  await openTool(page, PATH);
  await notation(page).fill("2x6");
  await expect(page.locator(".ni-field__error")).toHaveText("“2x6” is not a die or a number.");
  await expect(page.getByRole("button", { name: "Roll", exact: true })).toBeDisabled();
  await notation(page).fill("3d1");
  await expect(page.locator(".ni-field__error")).toHaveText("Dice have 2 to 1000 sides.");
  await page.getByLabel("How many").fill("0");
  await expect(page.getByRole("button", { name: "d20", exact: true })).toBeDisabled();
});

for (const theme of ["light", "dark"] as const) {
  test(`axe finds no violations, ${theme} theme`, async ({ page }) => {
    await useTheme(page, theme);
    await openTool(page, PATH);
    await page.getByRole("button", { name: "Ability score (4d6kh3)" }).click();
    await page.getByLabel("Chance of at least").fill("15");
    await page.locator("summary", { hasText: "Every total and its chance" }).click();
    await expect(page.locator("#dice-roller-table")).toBeVisible();
    await expectNoAxeViolations(page);
  });
}

test("structured data and Quick facts match the page and the manifest", async ({ page }) => {
  await openTool(page, PATH);
  await expectStructuredData(page, manifest, PATH);
  await expectQuickFacts(page, manifest);
});
