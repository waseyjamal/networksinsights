import { readFile } from "node:fs/promises";
import { expect, type Page, test } from "@playwright/test";
import manifest from "../../../tools/date-time/stopwatch/tool.config";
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

// Stopwatch against `wrangler dev` (real CSP and headers), on Playwright's clock, so every time is
// exact.

test.use({ baseURL: edgeURL });

const PATH = "/stopwatch/";
const KEY = "ni-tool-stopwatch";
const START = new Date("2026-12-23T10:00:00");
const digits = (page: Page) => page.locator("#stopwatch-face-time");
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

async function open(page: Page) {
  await page.clock.install({ time: START });
  await openTool(page, PATH);
  await page.clock.pauseAt(new Date(START.getTime() + 60_000));
}

/** Three laps, then 4.5 seconds more, stopped at 1:35.50. */
async function threeLaps(page: Page) {
  await button(page, "Start").click();
  for (const ms of [30_120, 28_870, 32_010]) {
    await page.clock.fastForward(ms);
    await button(page, "Lap").click();
  }
  await page.clock.fastForward(4500);
  await button(page, "Stop").click();
}

test("times laps, and marks the fastest and the slowest", async ({ page }) => {
  const errors = collectErrors(page);
  const violations = await watchViolations(page);
  await open(page);
  await expect(digits(page)).toHaveText("0:00.00");
  await threeLaps(page);
  await expect(digits(page)).toHaveText("1:35.50");
  await expect(page.locator("#stopwatch-laps tbody tr")).toHaveText([
    "30:32.011:31.00Slowest",
    "20:28.870:58.99Fastest",
    "10:30.120:30.12",
  ]);
  await expect(page.locator('[data-stat="average"] dd')).toHaveText("0:30.33");
  await expect(page.locator("#stopwatch-face-note")).toHaveText("Lap 4: 0:04.50");
  // Stopped is stopped.
  await page.clock.fastForward(10_000);
  await expect(digits(page)).toHaveText("1:35.50");
  await button(page, "Resume").click();
  await page.clock.fastForward(1000);
  await button(page, "Stop").click();
  await expect(digits(page)).toHaveText("1:36.50");
  expect(errors).toEqual([]);
  expect(await violations()).toEqual([]);
});

test("runs from the keyboard, and a key is never counted twice", async ({ page }) => {
  await open(page);
  await page.keyboard.press("Space");
  await expect(button(page, "Stop")).toBeVisible();
  await page.clock.fastForward(2000);
  await page.keyboard.press("l");
  await expect(page.locator("#stopwatch-laps tbody tr")).toHaveCount(1);
  // R does nothing to a running watch.
  await page.keyboard.press("r");
  await expect(page.locator("#stopwatch-laps tbody tr")).toHaveCount(1);
  // On the focused button the space bar presses that button, once.
  await page.locator("#stopwatch-toggle").focus();
  await page.keyboard.press("Space");
  await expect(button(page, "Resume")).toBeVisible();
  await page.keyboard.press("r");
  await expect(digits(page)).toHaveText("0:00.00");
  await expect(page.locator("#stopwatch-laps")).toHaveCount(0);
});

test("goes on through a reload, and Reset deletes what is kept", async ({ page }) => {
  await open(page);
  await button(page, "Start").click();
  await page.clock.fastForward(65_000);
  await button(page, "Lap").click();
  await openTool(page, PATH);
  await expect(digits(page)).toHaveText(/^1:[0-9]{2}\.[0-9]{2}$/);
  await expect(page.locator("#stopwatch-laps tbody tr")).toHaveCount(1);
  await button(page, "Stop").click();
  await button(page, "Reset").click();
  await expect(digits(page)).toHaveText("0:00.00");
  expect(await page.evaluate((key) => localStorage.getItem(key), KEY)).toBeNull();
});

test("saves the laps as CSV", async ({ page }) => {
  await open(page);
  await threeLaps(page);
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    button(page, "Save as CSV").click(),
  ]);
  expect(download.suggestedFilename()).toBe("stopwatch-laps.csv");
  expect((await readFile(await download.path(), "utf8")).split("\r\n")).toEqual([
    "Lap,Lap time,Total time,Lap seconds,Total seconds",
    "1,0:30.12,0:30.12,30.12,30.12",
    "2,0:28.87,0:58.99,28.87,58.99",
    "3,0:32.01,1:31.00,32.01,91.00",
    "4,0:04.50,1:35.50,4.50,95.50",
  ]);
});

for (const theme of ["light", "dark"] as const) {
  test(`axe finds no violations with laps, ${theme} theme`, async ({ page }) => {
    await useTheme(page, theme);
    await open(page);
    await threeLaps(page);
    await page.clock.resume();
    await expectNoAxeViolations(page);
  });
}

test("structured data and Quick facts are the manifest's", async ({ page }) => {
  await openTool(page, PATH);
  await expectStructuredData(page, manifest, PATH);
  await expectQuickFacts(page, manifest);
});
