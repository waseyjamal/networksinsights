import { expect, type Page, test } from "@playwright/test";
import manifest from "../../../tools/calculators/time-calculator/tool.config";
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

// Time Calculator against `wrangler dev` (real CSP and headers): durations added and taken away,
// the meaning of one colon, a wrong line, and a week of work with breaks, a night shift and pay.

test.use({ baseURL: edgeURL });

const PATH = "/time-calculator/";
const stat = (page: Page, id: string) => page.locator(`[data-stat="${id}"] dd`);

async function savedText(page: Page, button: string): Promise<string> {
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: button }).click();
  const stream = await (await download).createReadStream();
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString("utf8");
}

test("adds and takes away durations", async ({ page }) => {
  const errors = collectErrors(page);
  const violations = await watchViolations(page);
  await openTool(page, PATH);
  const total = page.locator("#time-total");
  await expect(total).toHaveText("3 h 55 min");
  await expect(stat(page, "hours")).toHaveText("3.9167");
  await expect(stat(page, "clock")).toHaveText("3:55:00");
  const lines = page.locator("#time-lines");
  await lines.fill("3:45\n4:20");
  await page.getByLabel(/^A time with one colon/).selectOption("ms");
  await expect(total).toHaveText("8 min 5 s");
  await lines.fill("3:45\nsoon");
  await expect(page.locator(".ni-field__error")).toHaveText(
    "Line 2, “soon”, is not a duration. Write 1:30 or 1h 30m.",
  );
  await expect(total).toHaveText("–");
  expect(errors).toEqual([]);
  expect(await violations()).toEqual([]);
});

test("totals a week with a night shift and pay", async ({ page }) => {
  await openTool(page, PATH);
  await page.getByRole("tab", { name: "Work hours" }).click();
  await expect(stat(page, "week")).toHaveText("7:45");
  await page.locator("#time-start-1").fill("22:00");
  await expect(page.locator(".ni-field__error")).toHaveText("Enter the end time.");
  await page.locator("#time-end-1").fill("06:00");
  await page.locator("#time-rest-1").fill("30");
  await expect(page.locator('[data-day="1"]')).toHaveText("7:30, ends the next day");
  await expect(stat(page, "week")).toHaveText("15:15");
  await expect(stat(page, "decimal")).toHaveText("15.25");
  await page.getByLabel("Pay per hour (optional)").fill("20");
  await expect(stat(page, "pay")).toHaveText("305.00");
  const lines = (await savedText(page, "Save as CSV")).trimEnd().split("\r\n");
  expect(lines[2]).toBe("Tuesday,22:00,06:00,30,7:30,7.50");
  expect(lines.at(-1)).toBe("Total,,,,15:15,15.25");
  await page.getByRole("button", { name: "Copy Monday to Friday" }).click();
  await expect(stat(page, "week")).toHaveText("38:45");
});

for (const theme of ["light", "dark"] as const) {
  test(`axe finds no violations, ${theme} theme`, async ({ page }) => {
    await useTheme(page, theme);
    await openTool(page, PATH);
    await expectNoAxeViolations(page);
    await page.getByRole("tab", { name: "Work hours" }).click();
    await page.locator("#time-end-0").fill("09:00");
    await expect(page.locator(".ni-field__error")).toBeVisible();
    await expectNoAxeViolations(page);
  });
}

test("structured data and Quick facts match the page and the manifest", async ({ page }) => {
  await openTool(page, PATH);
  await expectStructuredData(page, manifest, PATH);
  await expectQuickFacts(page, manifest);
});
