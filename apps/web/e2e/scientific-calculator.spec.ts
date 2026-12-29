import { expect, type Page, test } from "@playwright/test";
import manifest from "../../../tools/calculators/scientific-calculator/tool.config";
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

// Scientific Calculator against `wrangler dev` (real CSP and headers): typing, the keypad and its cursor, the memory and past results.

test.use({ baseURL: edgeURL });

const PATH = "/scientific-calculator/";

const press = (page: Page, name: string) => page.getByRole("button", { name, exact: true }).click();

test("follows the line and reports a problem with its place", async ({ page }) => {
  const errors = collectErrors(page);
  const violations = await watchViolations(page);
  await openTool(page, PATH);
  const line = page.getByLabel("Expression");
  const result = page.locator("#sci-result");
  await expect(result).toHaveText("5");
  await line.fill("2^64");
  await expect(result).toHaveText("1.844674407371 × 10^19");
  await line.fill("5/0");
  await expect(result).toHaveText("–");
  await expect(page.locator("#sci-problem")).toHaveText("Division by zero. (at character 2)");
  await line.fill("sin(π/2)");
  await page.getByLabel("Angles in").selectOption("rad");
  await expect(result).toHaveText("1");
  expect(errors).toEqual([]);
  expect(await violations()).toEqual([]);
});

test("builds a line with the keys and carries on from the result", async ({ page }) => {
  await openTool(page, PATH);
  const line = page.getByLabel("Expression");
  const result = page.locator("#sci-result");
  await press(page, "Clear");
  for (const name of ["Square root", "1", "6", "Close bracket", "Times", "3"])
    await press(page, name);
  await expect(line).toHaveValue("√(16)×3");
  await press(page, "Equals");
  await expect(result).toHaveText("= 12");
  await press(page, "Plus");
  await press(page, "1");
  await expect(line).toHaveValue("ans+1");
  await expect(result).toHaveText("13");
  await press(page, "Equals");
  await expect(page.locator("#sci-history li")).toHaveCount(2);
  await press(page, "7");
  await expect(line).toHaveValue("7");
  await page.getByRole("button", { name: "Use again: √(16)×3" }).click();
  await expect(line).toHaveValue("√(16)×3");
});

test("writes and deletes at the cursor", async ({ page }) => {
  await openTool(page, PATH);
  const line = page.getByLabel("Expression");
  await line.fill("1+3");
  await line.press("ArrowLeft");
  await press(page, "sin");
  await press(page, "9");
  await expect(line).toHaveValue("1+sin(93");
  await press(page, "Delete the last character");
  await press(page, "Delete the last character");
  await expect(line).toHaveValue("1+3");
  await line.press("Enter");
  await expect(page.locator("#sci-result")).toHaveText("= 4");
});

test("keeps a selection, which typing, a key and delete replace", async ({ page }) => {
  await openTool(page, PATH);
  const line = page.getByLabel("Expression");
  const selected = () =>
    line.evaluate((box: HTMLInputElement) => [box.selectionStart, box.selectionEnd]);
  const selectAll = async (length: number) => {
    await line.press("ControlOrMeta+a");
    // Two frames: the page has answered the selection by then, and must not have moved it.
    await page.evaluate(
      () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
    );
    expect(await selected()).toEqual([0, length]);
  };
  await line.fill("12+34");
  await selectAll(5);
  await line.pressSequentially("7*8");
  await expect(line).toHaveValue("7*8");
  await selectAll(3);
  await press(page, "9");
  await expect(line).toHaveValue("9");
  await selectAll(1);
  await press(page, "Delete the last character");
  await expect(line).toHaveValue("");
});

test("keeps a number in the memory", async ({ page }) => {
  await openTool(page, PATH);
  // Copying writes "Copied." where the memory is shown: the next memory key shows the memory again.
  await page.getByRole("button", { name: /^Copy/ }).first().click();
  await expect(page.locator("#sci-memory")).not.toHaveText("Memory: 0");
  await page.getByRole("button", { name: "Add the result to the memory" }).click();
  await expect(page.locator("#sci-memory")).toHaveText("Memory: 5");
  await page.getByLabel("Expression").fill("2×");
  await page.getByRole("button", { name: "Write the memory in the line" }).click();
  await expect(page.locator("#sci-result")).toHaveText("10");
  await page.getByRole("button", { name: "Clear the memory" }).click();
  await expect(page.locator("#sci-memory")).toHaveText("Memory: 0");
});

test("fits a narrow phone", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await openTool(page, PATH);
  const wide = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(wide).toBeLessThanOrEqual(320);
  const keys = page.getByRole("group", { name: "Functions" });
  const [keysBox, last] = await Promise.all([
    keys.boundingBox(),
    page.getByRole("button", { name: "Times ten to the power of" }).boundingBox(),
  ]);
  expect((last?.x ?? 0) + (last?.width ?? 999)).toBeLessThanOrEqual(
    (keysBox?.x ?? 0) + (keysBox?.width ?? 0) + 1,
  );
});

for (const theme of ["light", "dark"] as const) {
  test(`axe finds no violations, ${theme} theme`, async ({ page }) => {
    await useTheme(page, theme);
    await openTool(page, PATH);
    await press(page, "Equals");
    await expect(page.locator("#sci-history")).toBeVisible();
    await expectNoAxeViolations(page);
    await page.getByLabel("Expression").fill("2+");
    await expect(page.locator("#sci-problem")).toContainText("missing");
    await expectNoAxeViolations(page);
  });
}

test("structured data and Quick facts match the page and the manifest", async ({ page }) => {
  await openTool(page, PATH);
  await expectStructuredData(page, manifest, PATH);
  await expectQuickFacts(page, manifest);
});
