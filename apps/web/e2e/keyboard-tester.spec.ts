import { expect, type Page, test } from "@playwright/test";
import manifest from "../../../tools/device-tests/keyboard-tester/tool.config";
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

// Keyboard Tester against `wrangler dev` (real CSP and headers): keys pressed in the test area are
// marked by their physical code, held keys are counted, the page does not scroll while testing,
// Tab still leaves the test, and the numpad can be left out.

test.use({ baseURL: edgeURL });

const PATH = "/keyboard-tester/";
const drawn = (page: Page, code: string) =>
  page.locator(`#keyboard-tester-keys [data-code="${code}"]`);
const stat = (page: Page, id: string) => page.locator(`[data-stat="${id}"] dd`);

async function start(page: Page) {
  await page.getByRole("button", { name: "Start test" }).click();
  await expect(page.locator("#keyboard-tester-area")).toBeFocused();
  await expect(page.locator("#keyboard-tester-status")).toHaveText(
    "Listening: press each key. Tab leaves the test.",
  );
}

test("marks keys by code, shows the last key and counts held keys", async ({ page }) => {
  const errors = collectErrors(page);
  const violations = await watchViolations(page);
  await openTool(page, PATH);
  await expect(stat(page, "tested")).toHaveText("0 of 104");
  await start(page);

  await page.keyboard.press("KeyA");
  await expect(drawn(page, "KeyA")).toHaveAttribute("data-state", "tested");
  await expect(drawn(page, "KeyB")).toHaveAttribute("data-state", "untested");
  await expect(stat(page, "tested")).toHaveText("1 of 104");
  const last = page.locator("#keyboard-tester-last");
  await expect(last).toContainText("KeyA");
  await expect(last).toContainText("Standard");

  await page.keyboard.down("ShiftLeft");
  await expect(last).toContainText("Left");
  await page.keyboard.down("KeyQ");
  await page.keyboard.down("KeyW");
  await expect(drawn(page, "KeyW")).toHaveAttribute("data-state", "held");
  await expect(stat(page, "held")).toHaveText("3");
  await page.keyboard.up("KeyW");
  await page.keyboard.up("KeyQ");
  await page.keyboard.up("ShiftLeft");
  await expect(stat(page, "held")).toHaveText("0");
  await expect(stat(page, "most")).toHaveText("3");
  await expect(stat(page, "tested")).toHaveText("4 of 104");

  await page.keyboard.press("Numpad5");
  await expect(last).toContainText("Numpad");
  expect(errors).toEqual([]);
  expect(await violations()).toEqual([]);
});

test("keys do not scroll the page while testing, and Tab still leaves", async ({ page }) => {
  await openTool(page, PATH);
  await start(page);
  const before = await page.evaluate(() => window.scrollY);
  await page.keyboard.press("Space");
  await page.keyboard.press("PageDown");
  await page.keyboard.press("ArrowDown");
  await expect(drawn(page, "ArrowDown")).toHaveAttribute("data-state", "tested");
  expect(await page.evaluate(() => window.scrollY)).toBe(before);

  await page.keyboard.press("Tab");
  await expect(page.locator("#keyboard-tester-area")).not.toBeFocused();
  await expect(page.locator("#keyboard-tester-status")).toHaveText(
    "Paused. Press Start test, or click here, then press keys.",
  );
  await expect(drawn(page, "Tab")).toHaveAttribute("data-state", "tested");
});

test("leaving out the numpad, the log and Reset", async ({ page }) => {
  await openTool(page, PATH);
  await page.getByLabel("Show the numpad").uncheck();
  await expect(stat(page, "tested")).toHaveText("0 of 87");
  await expect(drawn(page, "Numpad5")).toHaveCount(0);
  await start(page);
  await page.keyboard.press("KeyZ");
  await page.getByText("Event log (last 2)").click();
  await expect(page.locator("#keyboard-tester-log li").first()).toHaveText("up KeyZ (z)");
  await page.getByRole("button", { name: "Reset" }).click();
  await expect(stat(page, "tested")).toHaveText("0 of 87");
  await expect(page.locator("#keyboard-tester-area")).toBeFocused();
});

for (const theme of ["light", "dark"] as const) {
  test(`axe finds no violations, ${theme} theme`, async ({ page }) => {
    await useTheme(page, theme);
    await openTool(page, PATH);
    await start(page);
    await page.keyboard.press("KeyA");
    await page.keyboard.down("KeyS");
    await expect(drawn(page, "KeyS")).toHaveAttribute("data-state", "held");
    await expectNoAxeViolations(page);
    await page.keyboard.up("KeyS");
  });
}

test("structured data and Quick facts match the page and the manifest", async ({ page }) => {
  await openTool(page, PATH);
  await expectStructuredData(page, manifest, PATH);
  await expectQuickFacts(page, manifest);
});
