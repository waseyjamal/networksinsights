import { expect, type Page, test } from "@playwright/test";
import manifest from "../../../tools/developer/cron-expression-explainer/tool.config";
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

// Cron Expression Explainer against `wrangler dev` (real CSP and headers), with the browser's
// clock fixed on a Friday afternoon and its zone set to India: it explains the sample, lists the
// next runs in UTC and then in the browser's own zone, warns about the either-day rule, explains
// @reboot, and refuses Quartz syntax with the reason.

test.use({ baseURL: edgeURL, timezoneId: "Asia/Kolkata" });

const PATH = "/cron-expression-explainer/";
const FRIDAY = new Date("2026-12-18T15:00:00Z");
const box = (page: Page) => page.locator("#cron-expression-explainer-input");
const summary = (page: Page) => page.locator("#cron-expression-explainer-summary");
const next = (page: Page) => page.locator("#cron-expression-explainer-next li");

test.beforeEach(async ({ page }) => {
  await page.clock.setFixedTime(FRIDAY);
});

test("explains the sample and lists its next runs in UTC, then in the browser's zone", async ({
  page,
}) => {
  const errors = collectErrors(page);
  const violations = await watchViolations(page);
  await openTool(page, PATH);
  await expect(summary(page)).toHaveText("At 09:30, on Monday through Friday.");
  await expect(next(page)).toHaveCount(10);
  await expect(next(page).first()).toHaveText("2026-12-21 09:30, Monday");
  await expect(next(page).nth(1)).toHaveText("2026-12-22 09:30, Tuesday");
  // Chromium names India's zone by its older IANA name, Asia/Calcutta; both are the same zone.
  await expect(page.getByText(/Yours is Asia\/(Kolkata|Calcutta)\./)).toBeVisible();

  // The browser's own zone is second in the list, after UTC.
  await page.locator("#cron-expression-explainer-zone").selectOption({ index: 1 });
  await expect(page.locator("#cron-expression-explainer-next-title")).toHaveText(
    /^Next 10 run times, Asia\/(Kolkata|Calcutta)$/,
  );
  await expect(next(page).first()).toHaveText("2026-12-21 09:30, Monday");
  expect(errors).toEqual([]);
  expect(await violations()).toEqual([]);
});

test("each field is explained, and examples fill the box", async ({ page }) => {
  await openTool(page, PATH);
  await page.getByRole("button", { name: /^\*\/15 \* \* \* \*/ }).click();
  await expect(box(page)).toHaveValue("*/15 * * * *");
  await expect(summary(page)).toHaveText("Every 15 minutes.");
  await expect(next(page).first()).toHaveText("2026-12-18 15:15, Friday");
  const minute = page
    .locator("#cron-expression-explainer-fields tr", {
      has: page.getByRole("rowheader", { name: "Minute", exact: true }),
    })
    .locator("td");
  await expect(minute.last()).toHaveText("0, 15, 30 and 45");
});

test("the either-day rule, @weekly, @reboot and a date that never comes", async ({ page }) => {
  await openTool(page, PATH);
  await box(page).fill("0 9 1 * 1");
  await expect(summary(page)).toHaveText("At 09:00, on day 1 of the month or on Monday.");
  await expect(page.locator("#cron-expression-explainer-either")).toBeVisible();
  await expect(next(page).nth(1)).toHaveText("2026-12-28 09:00, Monday");
  await expect(next(page).nth(2)).toHaveText("2027-01-01 09:00, Friday");

  await box(page).fill("@weekly");
  await expect(summary(page)).toHaveText("At 00:00, on Sunday.");
  await expect(page.getByText("stands for")).toContainText("0 0 * * 0");

  await box(page).fill("@reboot");
  await expect(page.locator("#cron-expression-explainer-reboot")).toBeVisible();
  await expect(next(page)).toHaveCount(0);

  await box(page).fill("0 0 30 2 *");
  await expect(page.locator("#cron-expression-explainer-never")).toBeVisible();
});

test("refuses Quartz syntax and a bad field with the reason", async ({ page }) => {
  await openTool(page, PATH);
  await box(page).fill("0 0 12 * * ?");
  await expect(page.locator(".ni-field__error")).toContainText(
    "Six or seven fields, with seconds or a year, are the Quartz and Spring format",
  );
  await box(page).fill("61 * * * *");
  await expect(page.locator(".ni-field__error")).toHaveText(
    `Minute "61": 61 is out of range; this field takes 0 to 59.`,
  );
  await expect(summary(page)).toHaveCount(0);
});

for (const theme of ["light", "dark"] as const) {
  test(`axe finds no violations, ${theme} theme`, async ({ page }) => {
    await useTheme(page, theme);
    await openTool(page, PATH);
    await box(page).fill("0 9 1 * 1");
    await expect(next(page)).toHaveCount(10);
    await expectNoAxeViolations(page);
  });
}

test("structured data and Quick facts match the page and the manifest", async ({ page }) => {
  await openTool(page, PATH);
  await expectStructuredData(page, manifest, PATH);
  await expectQuickFacts(page, manifest);
});
