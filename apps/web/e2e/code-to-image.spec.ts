import { readFileSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import manifest from "../../../tools/developer/code-to-image/tool.config";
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

// Code to Image Converter against `wrangler dev` (real CSP and headers): code becomes a PNG in the
// tool's worker, with the language found, lines marked, and nothing of the code taken for markup.

test.use({ baseURL: edgeURL });
test.setTimeout(120_000);

const PATH = "/code-to-image/";
const picture = (page: Page) => page.getByRole("img", { name: /^Your code/ });
const status = (page: Page) => page.locator("#code-status");

/** How many pixels of the picture shown have about this colour. */
const pixelsOf = (page: Page, color: readonly [number, number, number]) =>
  picture(page).evaluate(
    async (element, wanted) => {
      const image = element as HTMLImageElement;
      await image.decode();
      const canvas = document.createElement("canvas");
      canvas.width = image.naturalWidth;
      canvas.height = image.naturalHeight;
      const context = canvas.getContext("2d");
      context?.drawImage(image, 0, 0);
      const { data } = context?.getImageData(0, 0, canvas.width, canvas.height) ?? { data: [] };
      let count = 0;
      for (let at = 0; at < data.length; at += 4)
        if (wanted.every((value, channel) => Math.abs((data[at + channel] ?? 0) - value) < 8))
          count++;
      return count;
    },
    [...color],
  );

test("code becomes a picture with its colours", async ({ page }) => {
  const errors = collectErrors(page);
  const violations = await watchViolations(page);
  await openTool(page, PATH);
  await expect(status(page)).toContainText("TypeScript", { timeout: 30_000 });
  // The keywords of the Midnight theme are pink, and no line is marked yet.
  expect(await pixelsOf(page, [0xf9, 0xa8, 0xd4])).toBeGreaterThan(50);
  expect(await pixelsOf(page, [0x27, 0x33, 0x4d])).toBeLessThan(500);

  const before = await picture(page).getAttribute("src");
  await page.locator("#code-marked").fill("3");
  await expect(picture(page)).not.toHaveAttribute("src", before ?? "");
  expect(await pixelsOf(page, [0x27, 0x33, 0x4d])).toBeGreaterThan(5000);

  const [saved] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Save PNG" }).click(),
  ]);
  expect(saved.suggestedFilename()).toBe("code.png");
  const png = readFileSync((await saved.path()) ?? "");
  const size = `${png.readUInt32BE(16)} × ${png.readUInt32BE(20)} pixels`;
  await expect(status(page)).toContainText(size);
  expect(await violations()).toEqual([]);
  expect(errors).toEqual([]);
});

test("the language can be chosen, and markup in the code stays text", async ({ page }) => {
  await openTool(page, PATH);
  await page.locator("#code-language").selectOption("python");
  await page.locator("#code-text").fill('print("<img src=x onerror=alert(1)>")');
  await expect(status(page)).toContainText("Python", { timeout: 30_000 });
  await expect(page.locator("img[src=x]")).toHaveCount(0);
});

test("what cannot be drawn is refused with a reason", async ({ page }) => {
  await openTool(page, PATH);
  await page.locator("#code-marked").fill("9");
  await expect(page.getByText("There is no line 9: the code has 5 lines.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Save PNG" })).toBeDisabled();
  await page.locator("#code-marked").fill("");
  await page.locator("#code-text").fill("x\n".repeat(401));
  await expect(page.getByText(/This is 401 lines/)).toBeVisible();
  await page.locator("#code-text").fill("");
  await expect(page.getByText("Paste some code first.")).toBeVisible();
});

for (const theme of ["light", "dark"] as const) {
  test(`the page has no accessibility violation in the ${theme} theme`, async ({ page }) => {
    await useTheme(page, theme);
    await openTool(page, PATH);
    await expect(picture(page)).toBeVisible({ timeout: 30_000 });
    await expectNoAxeViolations(page);
  });
}

test("structured data and Quick facts match the page and the manifest", async ({ page }) => {
  await openTool(page, PATH);
  await expectStructuredData(page, manifest, PATH);
  await expectQuickFacts(page, manifest);
});
