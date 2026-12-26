import { readFileSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import manifest from "../../../tools/image/photo-to-lithophane/tool.config";
import { edgeURL } from "./edge";
import { collectErrors } from "./helpers";
import { makeTestPng } from "./support/test-image";
import {
  expectNoAxeViolations,
  expectQuickFacts,
  expectStructuredData,
  openTool,
  useTheme,
  watchViolations,
} from "./tool-page";

// Photo to Lithophane STL against `wrangler dev` (real CSP and headers): the file that is saved is a
// binary STL of the size and with the triangles the page says. That every model is a closed solid is
// tested in logic.test.ts.

test.use({ baseURL: edgeURL });
test.setTimeout(120_000);

const PATH = "/photo-to-lithophane/";
const canvas = (page: Page) => page.getByRole("img", { name: "The print with a light behind it" });
const stat = (page: Page, id: string) => page.locator(`[data-stat="${id}"]`);

/** The count and the outer measures of a binary STL, in millimetres. */
function measure(stl: Buffer) {
  const count = stl.readUInt32LE(80);
  expect(stl.length).toBe(84 + 50 * count);
  const low = [Infinity, Infinity, Infinity];
  const high = [-Infinity, -Infinity, -Infinity];
  for (let at = 84; at < stl.length; at += 50)
    for (let corner = 0; corner < 3; corner++)
      for (let axis = 0; axis < 3; axis++) {
        const value = stl.readFloatLE(at + 12 + corner * 12 + axis * 4);
        low[axis] = Math.min(low[axis] ?? value, value);
        high[axis] = Math.max(high[axis] ?? value, value);
      }
  return { count, size: high.map((value, axis) => value - (low[axis] ?? 0)) };
}

async function save(page: Page) {
  const [saved] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Save STL" }).click(),
  ]);
  expect(saved.suggestedFilename()).toBe("cat-lithophane.stl");
  return measure(readFileSync((await saved.path()) ?? ""));
}

test("a photo becomes a panel and a lamp of the size shown", async ({ page }) => {
  const errors = collectErrors(page);
  const violations = await watchViolations(page);
  await openTool(page, PATH);
  await page.locator("#lithophane-width").fill("60");
  await page.locator("#lithophane-detail").fill("0.5");
  await page
    .locator("#lithophane-photo")
    .setInputFiles(await makeTestPng(page, "cat.png", { width: 300, height: 200 }));
  // (60 - 6) × 2 / 3 + 6 = 42 mm high.
  await expect(stat(page, "size")).toContainText("60.0 × 3.0 × 42.0");
  await expect(canvas(page)).toHaveAttribute("data-drawn", /"width":60/);
  const panel = await save(page);
  await expect(stat(page, "triangles")).toContainText(panel.count.toLocaleString("en"));
  [60, 3, 42].forEach((value, axis) => {
    expect(panel.size[axis]).toBeCloseTo(value, 2);
  });

  await page.locator("#lithophane-shape").selectOption("cylinder");
  await page.locator("#lithophane-width").fill("150");
  await page.locator("#lithophane-detail").fill("1");
  // Without a frame at the seam: 150 × 2 / 3 + 6 = 106 mm high.
  await expect(stat(page, "size")).toContainText("× 106.0");
  const lamp = await save(page);
  expect(lamp.size[2]).toBeCloseTo(106, 2);
  expect(await violations()).toEqual([]);
  expect(errors).toEqual([]);
});

test("measures that do not fit are refused with a reason", async ({ page }) => {
  await openTool(page, PATH);
  await page
    .locator("#lithophane-photo")
    .setInputFiles(await makeTestPng(page, "cat.png", { width: 300, height: 200 }));
  await expect(canvas(page)).toBeVisible();
  await page.locator("#lithophane-thin").fill("2.9");
  await expect(page.getByText(/must be at least 0.4 mm thicker/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Save STL" })).toBeDisabled();
  await page.locator("#lithophane-thin").fill("0.8");
  await page.locator("#lithophane-width").fill("300");
  await page.locator("#lithophane-detail").fill("0.1");
  await expect(page.getByText(/more than 2 million triangles/)).toBeVisible();
});

for (const theme of ["light", "dark"] as const) {
  test(`the page has no accessibility violation in the ${theme} theme`, async ({ page }) => {
    await useTheme(page, theme);
    await openTool(page, PATH);
    await page
      .locator("#lithophane-photo")
      .setInputFiles(await makeTestPng(page, "cat.png", { width: 300, height: 200 }));
    await expect(canvas(page)).toBeVisible();
    await expectNoAxeViolations(page);
  });
}

test("structured data and Quick facts match the page and the manifest", async ({ page }) => {
  await openTool(page, PATH);
  await expectStructuredData(page, manifest, PATH);
  await expectQuickFacts(page, manifest);
});
