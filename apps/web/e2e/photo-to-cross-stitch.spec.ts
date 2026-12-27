import { readFileSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import manifest from "../../../tools/image/photo-to-cross-stitch/tool.config";
import { edgeURL } from "./edge";
import { collectErrors } from "./helpers";
import { pdfPlaces } from "./support/pdf-places";
import type { TestImage } from "./support/test-image";
import {
  expectNoAxeViolations,
  expectQuickFacts,
  expectStructuredData,
  openTool,
  useTheme,
  watchViolations,
} from "./tool-page";

// Photo to Cross-Stitch Pattern against `wrangler dev` (real CSP and headers): a picture of two
// colours becomes a pattern of two colours, printed as a chart whose squares measure what the page
// says, with the thread numbers the visitor gave.

test.use({ baseURL: edgeURL });
test.setTimeout(120_000);

const PATH = "/photo-to-cross-stitch/";
const canvas = (page: Page) => page.getByRole("img", { name: /^The pattern/ });
const stat = (page: Page, id: string) => page.locator(`[data-stat="${id}"]`);

/** Red on the left two thirds, blue on the right. */
async function flag(page: Page): Promise<TestImage> {
  const base64 = await page.evaluate(() => {
    const target = document.createElement("canvas");
    target.width = 300;
    target.height = 200;
    const context = target.getContext("2d");
    if (!context) throw new Error("no 2d context");
    context.fillStyle = "#c81e1e";
    context.fillRect(0, 0, 200, 200);
    context.fillStyle = "#1e28be";
    context.fillRect(200, 0, 100, 200);
    return target.toDataURL("image/png").split(",")[1] ?? "";
  });
  return { name: "flag.png", mimeType: "image/png", buffer: Buffer.from(base64, "base64") };
}

async function savePdf(page: Page) {
  const [saved] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Save PDF" }).click(),
  ]);
  expect(saved.suggestedFilename()).toBe("flag-cross-stitch.pdf");
  return pdfPlaces(readFileSync((await saved.path()) ?? ""));
}

test("a photo becomes a pattern and a chart to print", async ({ page }) => {
  const errors = collectErrors(page);
  const violations = await watchViolations(page);
  await openTool(page, PATH);
  await page.locator("#stitch-width").fill("30");
  await page.locator("#stitch-photo").setInputFiles(await flag(page));
  await expect(canvas(page)).toHaveAttribute("data-drawn", "30x20x2", { timeout: 30_000 });
  await expect(stat(page, "sewn")).toContainText("600");
  await expect(stat(page, "finished")).toContainText("5.4 × 3.6 cm");

  await page.getByText("Colours and thread numbers (2)").click();
  await page.locator("#stitch-label-0").fill("My red 7");
  const [first, colors, sheet, ...rest] = await savePdf(page);
  expect(rest).toEqual([]);
  expect(first?.texts.map(({ text }) => text).join(" ")).toContain("30 × 20 stitches");
  const words = colors?.texts.map(({ text }) => text).join(" ") ?? "";
  expect(words).toContain("My red 7");
  expect(words).toContain("#1E28BE");
  // 400 red and 200 blue stitches, each with its symbol; PDF.js gives a row of them as one text.
  const symbols = sheet?.texts.map(({ text }) => text).join("") ?? "";
  expect(symbols.match(/●/g)).toHaveLength(400);
  expect(symbols.match(/■/g)).toHaveLength(200);
  // In squares of 3 mm: 20 by 20 red ones, and 10 by 20 blue ones beside them.
  const areas = sheet?.shapes.map(({ width, height }) => [Math.round(width), Math.round(height)]);
  expect(areas).toContainEqual([60, 60]);
  expect(areas).toContainEqual([30, 60]);
  expect(await violations()).toEqual([]);
  expect(errors).toEqual([]);
});

test("the visitor's own threads are used, and nothing else", async ({ page }) => {
  await openTool(page, PATH);
  await page.locator("#stitch-width").fill("30");
  await page.locator("#stitch-photo").setInputFiles(await flag(page));
  await page.getByLabel("Use my own list of threads").check();
  await page.locator("#stitch-threads").fill("310\n321");
  await expect(page.getByRole("alert")).toContainText("No column of this list holds colours");
  await page
    .locator("#stitch-threads")
    .fill("17, Brick, #C01820\n18, Sea, #1428BE\n19, Lime, #80FF00");
  await expect(page.locator("#stitch-thread-count")).toHaveText("3 threads with a colour");
  await page.getByText("Colours and thread numbers (2)").click();
  await expect(page.locator("#stitch-label-0")).toHaveAttribute("placeholder", "17 Brick");
  await expect(page.locator("#stitch-label-1")).toHaveAttribute("placeholder", "18 Sea");
  await page.locator("#stitch-width").fill("301");
  await expect(page.getByText("Choose from 10 to 300 stitches across.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Save PDF" })).toBeDisabled();
});

for (const theme of ["light", "dark"] as const) {
  test(`the page has no accessibility violation in the ${theme} theme`, async ({ page }) => {
    await useTheme(page, theme);
    await openTool(page, PATH);
    await page.locator("#stitch-width").fill("30");
    await page.locator("#stitch-photo").setInputFiles(await flag(page));
    await page.getByText("Colours and thread numbers (2)").click({ timeout: 30_000 });
    await expectNoAxeViolations(page);
  });
}

test("structured data and Quick facts match the page and the manifest", async ({ page }) => {
  await openTool(page, PATH);
  await expectStructuredData(page, manifest, PATH);
  await expectQuickFacts(page, manifest);
});
