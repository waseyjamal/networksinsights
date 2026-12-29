import { expect, type Page, test } from "@playwright/test";
import manifest from "../../../tools/date-time/online-timer/tool.config";
import { permissionsPolicy } from "../src/config/headers";
import { recordSounds, soundRuns } from "./clock-audio";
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

// Online Timer against `wrangler dev` (real CSP and headers). The page's clock is Playwright's, so
// a five-minute timer takes no time here; the sound is checked by what is handed to the browser.

test.use({ baseURL: edgeURL });

const PATH = "/online-timer/";
const KEY = "ni-tool-online-timer";
const START = new Date("2026-12-23T10:00:00");
const item = (page: Page, id = 1) => page.locator(`[data-timer="${id}"]`);
const digits = (page: Page, id = 1) => page.locator(`#online-timer-${id}-time`);
const preset = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true }).click();

async function open(page: Page, hash = "") {
  await page.clock.install({ time: START });
  await openTool(page, `${PATH}${hash}`);
  await page.clock.pauseAt(new Date(START.getTime() + 60_000));
}

test("counts down, says time is up, and stops", async ({ page }) => {
  const errors = collectErrors(page);
  const violations = await watchViolations(page);
  await open(page);
  await expect(page.getByText("No timer yet.")).toBeVisible();
  const title = await page.title();
  await preset(page, "5 min");
  await expect(digits(page)).toHaveText("5:00");
  // The new timer stands above the form, where a phone shows it at once (ADR 0103).
  const [timer, form] = await Promise.all([
    item(page).boundingBox(),
    page
      .locator("form")
      .filter({ has: page.getByLabel("Minutes") })
      .boundingBox(),
  ]);
  expect((timer?.y ?? 0) + (timer?.height ?? 0)).toBeLessThanOrEqual(form?.y ?? 0);
  await page.clock.runFor(61_000);
  await expect(digits(page)).toHaveText("3:59");
  await expect(page).toHaveTitle(`3:59 · ${title}`);
  // One jump, as after a tab that slept: no tick is needed for the time to be right.
  await page.clock.fastForward(239_000);
  await expect(item(page)).toHaveAttribute("data-state", "done");
  await expect(digits(page)).toHaveText("0:00");
  await expect(page.locator("#online-timer-announce")).toHaveText("5 min timer: time is up.");
  await expect(page).toHaveTitle(`Time is up · ${title}`);
  await page.getByRole("button", { name: "Stop", exact: true }).click();
  await expect(item(page)).toHaveAttribute("data-state", "paused");
  await expect(digits(page)).toHaveText("5:00");
  await expect(page).toHaveTitle(title);
  expect(errors).toEqual([]);
  expect(await violations()).toEqual([]);
});

test("hands the ring to the browser's audio system ahead of time", async ({ page }) => {
  const handed = await recordSounds(page);
  await open(page);
  await preset(page, "10 min");
  if (!(await soundRuns(page))) {
    // No sound output, as in Firefox on CI's Linux: the page must say so instead.
    await page.clock.runFor(3000);
    await expect(page.locator("#online-timer-sound-problem")).toContainText("not playing sound");
    return;
  }
  await expect.poll(async () => (await handed()).filter((one) => !one.stopped).length).toBe(1);
  const ring = (await handed()).find((one) => !one.stopped);
  expect(ring?.ahead).toBeGreaterThan(595);
  expect(ring?.ahead).toBeLessThan(601);
  await expect(page.locator("#online-timer-sound-problem")).toHaveCount(0);
  await page.getByRole("button", { name: "Pause" }).click();
  await expect.poll(async () => (await handed()).every((one) => one.stopped)).toBe(true);
});

test("pauses, adds a minute, repeats, and runs several at once", async ({ page }) => {
  await open(page);
  await page.getByLabel("Minutes").fill("0");
  await page.getByLabel("Seconds").fill("30");
  await page.getByLabel("Name (optional)").fill("Plank");
  await page.getByLabel("Repeat: ring and start again by itself").check();
  await page.getByRole("button", { name: "Start timer" }).click();
  await preset(page, "3 min");
  await expect(page.locator("#online-timer-list > li")).toHaveCount(2);
  await item(page, 2).getByRole("button", { name: "Pause" }).click();
  await item(page, 2).getByRole("button", { name: "+1 minute" }).click();
  await expect(digits(page, 2)).toHaveText("4:00");
  await page.clock.fastForward(95_000);
  await expect(page.locator("#online-timer-1-note")).toContainText("3 rounds done.");
  await expect(digits(page, 1)).toHaveText("0:25");
  await expect(digits(page, 2)).toHaveText("4:00");
  await page.getByRole("button", { name: "Delete Plank" }).click();
  await expect(page.locator("#online-timer-list > li")).toHaveCount(1);
});

test("keeps the timers over a reload, and deletes them", async ({ page }) => {
  await open(page);
  await preset(page, "15 min");
  await page.clock.runFor(60_000);
  await openTool(page, PATH);
  await expect(digits(page)).toHaveText(/^1[34]:[0-9]{2}$/);
  await page.getByRole("button", { name: "Delete all timers" }).click();
  await expect(page.locator("#online-timer-list")).toHaveCount(0);
  expect(await page.evaluate((key) => localStorage.getItem(key), KEY)).toBeNull();
});

test("a link fills the form in, and a wrong length is refused", async ({ page }) => {
  await open(page, "#t=1h30m5s&name=Bread+%26+salt");
  await expect(page.getByLabel("Hours")).toHaveValue("1");
  await expect(page.getByLabel("Minutes")).toHaveValue("30");
  await expect(page.getByLabel("Seconds")).toHaveValue("5");
  await expect(page.getByLabel("Name (optional)")).toHaveValue("Bread & salt");
  await expect(page.locator("#online-timer-list")).toHaveCount(0);
  await page.getByLabel("Hours").fill("100");
  await page.getByRole("button", { name: "Start timer" }).click();
  await expect(page.locator("#online-timer-error")).toContainText("The longest timer is 99 hours");
});

test("only a page named for it may keep the screen on", async ({ page, request }) => {
  const headers = (await request.get(PATH)).headers();
  expect(headers["permissions-policy"]).toBe(permissionsPolicy(["screen-wake-lock"]));
  const other = (await request.get("/stopwatch/")).headers();
  expect(other["permissions-policy"]).toBe(permissionsPolicy());

  // A stand-in lock: a headless browser may have no screen to keep on.
  await page.addInitScript(() => {
    const log: string[] = [];
    (window as unknown as { __locks: string[] }).__locks = log;
    Object.defineProperty(navigator, "wakeLock", {
      configurable: true,
      value: {
        request: async (type: string) => {
          log.push(`request ${type}`);
          return Object.assign(new EventTarget(), {
            released: false,
            release: async () => void log.push("release"),
          });
        },
      },
    });
  });
  const locks = () => page.evaluate(() => (window as unknown as { __locks: string[] }).__locks);
  await open(page);
  expect(await locks()).toEqual([]);
  await preset(page, "5 min");
  await expect(page.locator("#online-timer-screen-state")).toHaveAttribute("data-screen", "on");
  await page.getByLabel("Keep the screen on while a timer runs").uncheck();
  await expect(page.locator("#online-timer-screen-state")).toHaveAttribute("data-screen", "off");
  expect(await locks()).toEqual(["request screen", "release"]);
});

test("the browser's own policy lets Chromium keep the screen on here only", async ({
  page,
  browserName,
}) => {
  test.skip(browserName !== "chromium", "only Chromium reads this policy");
  const allowed = () =>
    page.evaluate(() =>
      (
        document as unknown as { featurePolicy: { allowsFeature(name: string): boolean } }
      ).featurePolicy.allowsFeature("screen-wake-lock"),
    );
  await page.goto(PATH);
  expect(await allowed()).toBe(true);
  await page.goto("/stopwatch/");
  expect(await allowed()).toBe(false);
});

for (const theme of ["light", "dark"] as const) {
  test(`axe finds no violations while running and ringing, ${theme} theme`, async ({ page }) => {
    await useTheme(page, theme);
    await open(page);
    await preset(page, "1 min");
    await preset(page, "5 min");
    await page.clock.fastForward(61_000);
    await expect(item(page, 1)).toHaveAttribute("data-state", "done");
    await page.clock.resume();
    await expectNoAxeViolations(page);
  });
}

test("structured data and Quick facts are the manifest's", async ({ page }) => {
  await openTool(page, PATH);
  await expectStructuredData(page, manifest, PATH);
  await expectQuickFacts(page, manifest);
});
