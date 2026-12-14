import { expect, type Page, test } from "@playwright/test";
import manifest from "../../../tools/device-tests/dead-pixel-test/tool.config";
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

// Dead Pixel Test against `wrangler dev` (real CSP and headers): the view covers the whole
// window in exact colours, steps forward and back with the keyboard and with clicks, ends after
// the last colour, leaves with Escape, and gives focus back to the button that opened it.

test.use({ baseURL: edgeURL });

const PATH = "/dead-pixel-test/";
const view = (page: Page) => page.locator("#dead-pixel-test-view");

/** The view's background colour, as the browser computes it. */
async function shown(page: Page) {
  return view(page).evaluate((element) => getComputedStyle(element).backgroundColor);
}

test("fills the window in exact colours and steps through them", async ({ page }) => {
  const errors = collectErrors(page);
  const violations = await watchViolations(page);
  await openTool(page, PATH);
  await page.getByRole("button", { name: "Start test" }).click();
  await expect(view(page)).toBeVisible();
  await expect(view(page)).toBeFocused();
  expect(await shown(page)).toBe("rgb(0, 0, 0)");
  // At least the whole window: in full screen, Firefox makes the view the size of the screen.
  const box = await view(page).boundingBox();
  const size = page.viewportSize();
  expect([box?.x, box?.y]).toEqual([0, 0]);
  expect(box?.width).toBeGreaterThanOrEqual(size?.width ?? Number.POSITIVE_INFINITY);
  expect(box?.height).toBeGreaterThanOrEqual(size?.height ?? Number.POSITIVE_INFINITY);

  await page.keyboard.press("ArrowRight");
  await expect(view(page)).toHaveAttribute("data-colour", "White");
  expect(await shown(page)).toBe("rgb(255, 255, 255)");
  await view(page).click();
  await expect(view(page)).toHaveAttribute("data-colour", "Red");
  expect(await shown(page)).toBe("rgb(255, 0, 0)");
  await page.keyboard.press("ArrowLeft");
  await expect(view(page)).toHaveAttribute("data-colour", "White");
  for (const name of ["Red", "Green", "Blue", "Grey"]) {
    await page.keyboard.press("ArrowRight");
    await expect(view(page)).toHaveAttribute("data-colour", name);
  }
  expect(await shown(page)).toBe("rgb(128, 128, 128)");
  await expect(view(page)).toHaveAttribute("aria-label", /^Grey, colour 6 of 6\./);

  await page.keyboard.press("ArrowRight");
  await expect(view(page)).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Start test" })).toBeFocused();
  expect(errors).toEqual([]);
  expect(await violations()).toEqual([]);
});

test("a swatch starts on its colour, and Escape leaves", async ({ page }) => {
  await openTool(page, PATH);
  const swatch = page.getByRole("button", { name: "Test with green (#00ff00)" });
  await swatch.click();
  await expect(view(page)).toHaveAttribute("data-colour", "Green");
  expect(await shown(page)).toBe("rgb(0, 255, 0)");
  // In full screen the browser takes Escape to leave it, which ends the test; without full screen
  // the page takes it. Either way the view closes.
  await page.keyboard.press("Escape");
  await expect(view(page)).toHaveCount(0);
  await expect(swatch).toBeFocused();
});

for (const theme of ["light", "dark"] as const) {
  test(`axe finds no violations, ${theme} theme`, async ({ page }) => {
    await useTheme(page, theme);
    await openTool(page, PATH);
    await expectNoAxeViolations(page);
  });
}

test("structured data and Quick facts match the page and the manifest", async ({ page }) => {
  await openTool(page, PATH);
  await expectStructuredData(page, manifest, PATH);
  await expectQuickFacts(page, manifest);
});
