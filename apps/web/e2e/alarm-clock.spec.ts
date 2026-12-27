import { expect, type Page, test } from "@playwright/test";
import manifest from "../../../tools/date-time/alarm-clock/tool.config";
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

// Alarm Clock against `wrangler dev` (real CSP and headers), in New York on Playwright's clock, so
// a night passes at once and the change to daylight saving time can be crossed.

test.use({ baseURL: edgeURL, timezoneId: "America/New_York", locale: "en-US" });

const PATH = "/alarm-clock/";
const KEY = "ni-tool-alarm-clock";
const HOUR = 3_600_000;
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const face = (page: Page, part: "label" | "time" | "note") =>
  page.locator(`#alarm-clock-face-${part}`);
const alarm = (page: Page, id = 1) => page.locator(`[data-alarm="${id}"]`);

/** Opens the page shortly before `at` and stops its clock there. */
async function open(page: Page, at: string) {
  const time = new Date(at);
  await page.clock.install({ time: new Date(time.getTime() - 60_000) });
  await openTool(page, PATH);
  await page.clock.pauseAt(time);
}

async function setAlarm(page: Page, time: string, name = "") {
  await page.getByLabel("Alarm time").fill(time);
  await page.getByLabel("Name (optional)").fill(name);
  await button(page, "Set alarm").click();
}

test("rings at its time, snoozes, rings again and stops", async ({ page }) => {
  const errors = collectErrors(page);
  const violations = await watchViolations(page);
  // 23:40 in New York, in winter.
  await open(page, "2026-12-23T23:40:00-05:00");
  await expect(face(page, "time")).toHaveText("11:40:00 PM");
  await expect(face(page, "note")).toHaveText("No alarm is set.");
  // The tab shows the time only once an alarm is set.
  const title = await page.locator('meta[property="og:title"]').getAttribute("content");
  await expect(page).toHaveTitle(title ?? "");
  await setAlarm(page, "07:00", "Wake up");
  await expect(page).toHaveTitle(`11:40 PM · ${title}`);
  await expect(face(page, "note")).toHaveText("The next alarm rings in 7 h 20 min.");
  await expect(alarm(page)).toContainText("7:00 AM");
  await expect(alarm(page)).toContainText("Wake up · Once");

  await page.clock.fastForward(7 * HOUR + 20 * 60_000);
  await expect(face(page, "note")).toHaveText("The alarm is ringing.");
  await expect(face(page, "label")).toHaveText("Wake up");
  await expect(page.locator("#alarm-clock-announce")).toHaveText("Wake up: ringing now.");
  await expect(page).toHaveTitle(/^Alarm · /);
  await button(page, "Snooze 9 min").click();
  await expect(alarm(page)).toContainText("Snoozed: rings in 9 min");
  await page.clock.fastForward(9 * 60_000);
  await expect(face(page, "note")).toHaveText("The alarm is ringing.");
  await button(page, "Stop").click();
  await expect(face(page, "note")).toHaveText("No alarm is set.");
  await expect(alarm(page)).toHaveAttribute("data-on", "false");
  expect(errors).toEqual([]);
  expect(await violations()).toEqual([]);
});

test("stays at its time on the clock when daylight saving time starts", async ({ page }) => {
  // The clocks go from 02:00 to 03:00 on 2027-03-14, so the night is an hour shorter.
  await open(page, "2027-03-13T23:00:00-05:00");
  await button(page, "Every day").click();
  await setAlarm(page, "07:00");
  await expect(face(page, "note")).toHaveText("The next alarm rings in 7 h.");
  await page.clock.fastForward(7 * HOUR);
  await expect(face(page, "time")).toHaveText("7:00:00 AM");
  await expect(face(page, "note")).toHaveText("The alarm is ringing.");
  await button(page, "Stop").click();
  await expect(face(page, "note")).toHaveText(/rings in (?:24 h|1 d|23 h 59 min)\.$/);
});

test("weekday alarms wait for Monday, and the switch turns one off and on", async ({ page }) => {
  // A Friday, after the alarm's time.
  await open(page, "2026-12-25T09:30:00-05:00");
  await button(page, "Weekdays").click();
  await setAlarm(page, "08:30", "Stand-up");
  await expect(alarm(page)).toContainText("Stand-up · Weekdays");
  await expect(alarm(page)).toContainText("Rings in 2 d 23 h.");
  await page.getByRole("switch", { name: "8:30 AM Stand-up, on" }).uncheck();
  await expect(alarm(page)).toContainText("Off.");
  await expect(face(page, "note")).toHaveText("No alarm is set.");
  await page.getByRole("switch", { name: "8:30 AM Stand-up, on" }).check();
  await expect(alarm(page)).toContainText("Rings in 2 d 23 h.");
});

test("the first click on the page counts, on a checkbox too", async ({ page }) => {
  // That click also unlocks the sound, which must not undo the tick.
  await openTool(page, PATH);
  await page.getByRole("checkbox", { name: "Wednesday" }).click();
  await expect(page.getByRole("checkbox", { name: "Wednesday" })).toBeChecked();
  await button(page, "Set alarm").click();
  await expect(alarm(page)).toContainText("Alarm · Wed");
});

test("says which alarm nobody stopped", async ({ page }) => {
  await open(page, "2026-12-23T12:00:00-05:00");
  await setAlarm(page, "12:30");
  await page.clock.fastForward(HOUR);
  await expect(alarm(page)).toHaveAttribute("data-on", "false");
  await expect(alarm(page)).toContainText("Nobody stopped it on");
  await expect(face(page, "note")).toHaveText("No alarm is set.");
});

test("hands the ring to the browser's audio system ahead of time", async ({ page }) => {
  const handed = await recordSounds(page);
  await open(page, "2026-12-23T12:00:00-05:00");
  await setAlarm(page, "13:00");
  if (!(await soundRuns(page))) {
    await page.clock.runFor(3000);
    await expect(page.locator("#alarm-clock-sound-problem")).toContainText("not playing sound");
    return;
  }
  await expect.poll(async () => (await handed()).filter((one) => !one.stopped).length).toBe(1);
  const ring = (await handed()).find((one) => !one.stopped);
  expect(ring?.ahead).toBeGreaterThan(3590);
  expect(ring?.ahead).toBeLessThan(3601);
  await page.getByRole("button", { name: /^Delete 1:00 PM/ }).click();
  await expect.poll(async () => (await handed()).every((one) => one.stopped)).toBe(true);
});

test("keeps the alarms and settings over a reload, and deletes them", async ({ page }) => {
  await open(page, "2026-12-23T12:00:00-05:00");
  await setAlarm(page, "18:15", "Dinner");
  await page.getByLabel("Clock", { exact: true }).selectOption("24");
  await page.getByLabel("Snooze for").selectOption("5");
  await openTool(page, PATH);
  await expect(alarm(page)).toContainText("18:15");
  await expect(alarm(page)).toContainText("Dinner");
  await expect(page.getByLabel("Snooze for")).toHaveValue("5");
  await button(page, "Delete all alarms").click();
  await expect(page.locator("#alarm-clock-list")).toHaveCount(0);
  expect(await page.evaluate((key) => localStorage.getItem(key), KEY)).toBeNull();
});

test("an alarm without a time is refused, and the page has its own policy", async ({
  page,
  request,
}) => {
  const headers = (await request.get(PATH)).headers();
  expect(headers["permissions-policy"]).toBe(permissionsPolicy(["screen-wake-lock"]));
  await open(page, "2026-12-23T12:00:00-05:00");
  await setAlarm(page, "");
  await expect(page.locator("#alarm-clock-error")).toContainText(
    "Set the time of the alarm first.",
  );
});

for (const theme of ["light", "dark"] as const) {
  test(`axe finds no violations while ringing, ${theme} theme`, async ({ page }) => {
    await useTheme(page, theme);
    await open(page, "2026-12-23T12:00:00-05:00");
    await setAlarm(page, "12:05", "Tea");
    await setAlarm(page, "18:00");
    await page.clock.fastForward(5 * 60_000);
    await expect(face(page, "note")).toHaveText("The alarm is ringing.");
    await page.clock.resume();
    await expectNoAxeViolations(page);
  });
}

test("structured data and Quick facts are the manifest's", async ({ page }) => {
  await openTool(page, PATH);
  await expectStructuredData(page, manifest, PATH);
  await expectQuickFacts(page, manifest);
});
