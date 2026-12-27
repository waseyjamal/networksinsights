import { expect, type Page, test } from "@playwright/test";
import manifest from "../../../tools/date-time/day-of-the-year/tool.config";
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

// Day of the Year against `wrangler dev` (real CSP and headers): today from the device's clock, the
// change at midnight, any date to its number, a number to its date, and the table and file of a year.

test.use({ baseURL: edgeURL });

const PATH = "/day-of-the-year/";
const day = (page: Page) => page.locator("#doy-day");
const stat = (page: Page, id: string) => page.locator(`[data-stat="${id}"] dd`);

test("shows today and moves on at midnight", async ({ page }) => {
  const errors = collectErrors(page);
  const violations = await watchViolations(page);
  await page.clock.install({ time: new Date(2026, 11, 23, 23, 59, 50) });
  await openTool(page, PATH);
  await expect(day(page)).toHaveText("Day 357");
  await expect(page.locator("#doy-sentence")).toHaveText(
    "Wednesday, 23 December 2026 is day 357 of 365.",
  );
  await expect(stat(page, "left")).toHaveText("8");
  await expect(stat(page, "passed")).toHaveText("97.8%");
  await expect(stat(page, "week")).toHaveText("2026-W52");
  await expect(stat(page, "ordinal")).toHaveText("2026-357");
  await expect(stat(page, "julian")).toHaveText("26357");
  await page.clock.runFor(15_000);
  await expect(day(page)).toHaveText("Day 358");
  expect(errors).toEqual([]);
  expect(await violations()).toEqual([]);
});

test("numbers a chosen date and comes back to today", async ({ page }) => {
  await page.clock.install({ time: new Date(2026, 11, 23, 12) });
  await openTool(page, PATH);
  await page.getByLabel("Date", { exact: true }).fill("2028-07-04");
  await expect(day(page)).toHaveText("Day 186");
  await expect(stat(page, "left")).toHaveText("180");
  await page.getByLabel("Date", { exact: true }).fill("2027-01-01");
  await expect(stat(page, "week")).toHaveText("2026-W53");
  await page.getByRole("button", { name: "Today" }).click();
  await expect(day(page)).toHaveText("Day 357");
});

test("finds the date of a day number", async ({ page }) => {
  await page.clock.install({ time: new Date(2026, 11, 23, 12) });
  await openTool(page, PATH);
  const answer = page.locator("#doy-answer");
  await page.getByLabel("Day number", { exact: true }).fill("256");
  await expect(answer).toHaveText("Sunday, 13 September 2026");
  await page.getByLabel("Year", { exact: true }).fill("2028");
  await expect(answer).toHaveText("Tuesday, 12 September 2028");
  await page.getByLabel("Day number", { exact: true }).fill("366");
  await expect(answer).toHaveText("Sunday, 31 December 2028");
  await page.getByLabel("Year", { exact: true }).fill("2027");
  await expect(page.locator(".ni-field__error")).toHaveText(
    "2027 is not a leap year, so its last day is 365.",
  );
});

test("lists and saves a whole year", async ({ page }) => {
  await openTool(page, PATH);
  await page.getByLabel("Year", { exact: true }).fill("2028");
  await page.locator("summary", { hasText: "Every day number of 2028 (366 days)" }).click();
  await expect(page.locator("#doy-table tbody tr").nth(28).locator("td").nth(1)).toHaveText("60");
  await expect(page.locator("#doy-table tbody tr").nth(30).locator("td").nth(11)).toHaveText("366");
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Save 2028 as CSV" }).click();
  const file = await download;
  expect(file.suggestedFilename()).toBe("day-numbers-2028.csv");
  const stream = await file.createReadStream();
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(chunk as Buffer);
  const lines = Buffer.concat(chunks).toString("utf8").trimEnd().split("\r\n");
  expect(lines).toHaveLength(367);
  expect(lines[60]).toBe("2028-02-29,Tuesday,60,306,2028-W09,2028-060");
});

for (const theme of ["light", "dark"] as const) {
  test(`axe finds no violations, ${theme} theme`, async ({ page }) => {
    await useTheme(page, theme);
    await openTool(page, PATH);
    await expect(day(page)).toHaveText(/^Day \d+$/);
    await page.locator("summary", { hasText: "Every day number of" }).click();
    await expect(page.locator("#doy-table")).toBeVisible();
    await expectNoAxeViolations(page);
  });
}

test("structured data and Quick facts match the page and the manifest", async ({ page }) => {
  await openTool(page, PATH);
  await expectStructuredData(page, manifest, PATH);
  await expectQuickFacts(page, manifest);
});
