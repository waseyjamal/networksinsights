import { expect, type Page, test } from "@playwright/test";
import manifest from "../../../tools/generators/live-scoreboard/tool.config";
import { grantedPolicy } from "./device-capture";
import { edgeURL } from "./edge";
import { collectErrors } from "./helpers";
import {
  expectNoAxeViolations,
  expectQuickFacts,
  expectStructuredData,
  openTool,
  useTheme,
  waitForHydration,
  watchViolations,
} from "./tool-page";

// Live Scoreboard against `wrangler dev` (real CSP and headers): buttons, keys and Undo change the
// score, the clock keeps the device's time, the board fills the screen, and a second window follows.

test.use({ baseURL: edgeURL });

const PATH = "/live-scoreboard/";
const KEY = "ni-tool-live-scoreboard";
const at = (page: Page, part: string) => page.locator(`#live-scoreboard-${part}`);
const press = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true }).first().click();

test("scores with buttons and keys, takes a press back, and keeps the match", async ({ page }) => {
  const errors = collectErrors(page);
  const violations = await watchViolations(page);
  await openTool(page, PATH);
  await at(page, "sport").selectOption("basketball");
  await at(page, "name-0").fill("Riverside");
  await press(page, "+3 for Riverside");
  await at(page, "stage").click();
  await page.keyboard.press("p");
  await page.keyboard.press("w");
  await expect(at(page, "score-0")).toHaveText("5");
  await expect(at(page, "score-1")).toHaveText("3");
  await page.keyboard.press("z");
  await expect(at(page, "score-0")).toHaveText("3");
  // The keys of the board stay out of the text boxes.
  await at(page, "title-text").fill("");
  await at(page, "title-text").pressSequentially("quick win");
  await expect(at(page, "title-text")).toHaveValue("quick win");
  await expect(at(page, "score-0")).toHaveText("3");
  await press(page, "Change ends");
  await expect(page.locator("[id^=live-scoreboard-score-]").first()).toHaveId(
    "live-scoreboard-score-1",
  );
  await expect(at(page, "work-status")).toHaveAttribute("data-status", "kept");
  await page.reload();
  await waitForHydration(page);
  await expect(at(page, "score-1")).toHaveText("3");
  await expect(at(page, "name-0")).toHaveValue("Riverside");
  await at(page, "work-delete").click();
  await at(page, "work-delete").click();
  await expect(at(page, "score-1")).toHaveText("0");
  expect(await page.evaluate((key) => window.localStorage.getItem(key), KEY)).toBeNull();
  expect(errors).toEqual([]);
  expect(await violations()).toEqual([]);
});

test("the clock runs down by the device's clock, stops, and ends a quarter", async ({ page }) => {
  await page.clock.install({ time: new Date("2027-01-05T10:00:00Z") });
  await page.goto(PATH, { waitUntil: "domcontentloaded" });
  await waitForHydration(page);
  // From here on time moves only when the test says so.
  await page.clock.pauseAt(new Date("2027-01-05T10:01:00Z"));
  await at(page, "sport").selectOption("basketball");
  await expect(at(page, "clock")).toHaveText("10:00");
  await at(page, "clock-toggle").click();
  await press(page, "Shot clock 24");
  await page.clock.runFor(10_000);
  await expect(at(page, "clock")).toHaveText("9:50");
  await expect(at(page, "stage")).toContainText("Shot clock 14");
  await at(page, "clock-toggle").click();
  await page.clock.runFor(5000);
  await expect(at(page, "clock")).toHaveText("9:50");
  await at(page, "clock-toggle").click();
  await page.clock.fastForward(9 * 60_000 + 50_000);
  await page.clock.runFor(200);
  await expect(at(page, "clock")).toHaveText("0:00");
  await expect(at(page, "status")).toHaveText("Time is up");
  await expect(at(page, "clock-toggle")).toBeDisabled();
  await at(page, "more").locator("summary").click();
  await at(page, "next").click();
  await expect(at(page, "stage")).toContainText("2nd quarter");
  await expect(at(page, "clock")).toHaveText("10:00");
});

test("a set is won by two points, and cricket counts the chase", async ({ page }) => {
  await openTool(page, PATH);
  await at(page, "sport").selectOption("table-tennis");
  await at(page, "stage").click();
  for (let i = 0; i < 10; i += 1) await page.keyboard.press("q");
  for (let i = 0; i < 10; i += 1) await page.keyboard.press("i");
  await page.keyboard.press("q");
  await expect(at(page, "score-0")).toHaveText("11");
  await expect(at(page, "status")).toHaveText("");
  await page.keyboard.press("q");
  await expect(at(page, "status")).toHaveText("Team A won this game");
  await expect(at(page, "add-0-1")).toBeDisabled();
  await press(page, "Next game");
  await expect(at(page, "stage")).toContainText("12–10");

  await at(page, "sport").selectOption("cricket");
  await at(page, "more").locator("summary").click();
  await at(page, "overs").fill("1");
  await at(page, "stage").click();
  for (const key of ["4", "w", "d", "6", "1", "0", "1"]) await page.keyboard.press(key);
  await expect(at(page, "cricket")).toHaveText("13/1");
  await expect(at(page, "stage")).toContainText("1.0 of 1 overs");
  await press(page, "Start the 2nd innings");
  await expect(at(page, "status")).toHaveText("Target 14. Team B need 14 runs from 6 balls");
  await page.keyboard.press("6");
  await page.keyboard.press("6");
  await page.keyboard.press("2");
  await expect(at(page, "status")).toHaveText("Team B won by 10 wickets");
});

test("a second window shows the board, follows it and passes its keys back", async ({ page }) => {
  await openTool(page, PATH);
  await press(page, "+5 for Team A");
  const [second] = await Promise.all([
    page.waitForEvent("popup"),
    press(page, "Second window for a projector"),
  ]);
  await expect(second.locator("#live-scoreboard-score-0-big")).toHaveText("5");
  await expect(at(page, "windows")).toBeVisible();
  await press(page, "+2 for Team B");
  await expect(second.locator("#live-scoreboard-score-1-big")).toHaveText("2");
  await second.keyboard.press("q");
  await expect(at(page, "score-0")).toHaveText("6");
  await expect(second.locator("#live-scoreboard-score-0-big")).toHaveText("6");
  await expectNoAxeViolations(second);
  await second.close();
  await expect(at(page, "windows")).toHaveCount(0);
});

test("fills the screen with all of the board in sight, on a phone too", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 640 });
  // Without full screen, as on an iPhone: the board fills the window.
  await page.addInitScript(() => {
    Object.defineProperty(Element.prototype, "requestFullscreen", { value: undefined });
  });
  await openTool(page, PATH);
  for (const sport of ["basketball", "volleyball", "cricket"]) {
    await at(page, "sport").selectOption(sport);
    await at(page, "stage-toggle").click();
    const stage = at(page, "stage");
    await expect(stage).toHaveAttribute("data-filled", "true");
    // Nothing is cut off and nothing scrolls, sideways or down.
    const hidden = await stage.evaluate((element) => {
      const boxes = [element, ...element.querySelectorAll("div")];
      return boxes.filter(
        (box) => box.scrollWidth > box.clientWidth + 1 || box.scrollHeight > box.clientHeight + 1,
      ).length;
    });
    expect(hidden, sport).toBe(0);
    await page.keyboard.press("Escape");
    await expect(stage).toHaveAttribute("data-filled", "false");
    await expect(at(page, "stage-toggle")).toBeFocused();
  }
});

test("may keep the screen on, and does so only on the big screen", async ({ page, request }) => {
  const policy = (await request.get(PATH)).headers()["permissions-policy"];
  expect(policy).toBe(grantedPolicy("screen-wake-lock"));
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
  await openTool(page, PATH);
  expect(await locks()).toEqual([]);
  await at(page, "stage-toggle").click();
  await expect.poll(locks).toEqual(["request screen"]);
  await at(page, "leave").click();
  await expect.poll(locks).toEqual(["request screen", "release"]);
});

for (const theme of ["light", "dark"] as const) {
  test(`axe finds no violations in the page and on the big screen, ${theme} theme`, async ({
    page,
  }) => {
    await useTheme(page, theme);
    await openTool(page, PATH);
    await at(page, "sport").selectOption("basketball");
    await at(page, "more").locator("summary").click();
    await expectNoAxeViolations(page);
    await at(page, "stage-toggle").click();
    await expect(at(page, "leave")).toBeVisible();
    await expectNoAxeViolations(page);
  });
}

test("structured data and Quick facts are the manifest's", async ({ page }) => {
  await openTool(page, PATH);
  await expectStructuredData(page, manifest, PATH);
  await expectQuickFacts(page, manifest);
});
