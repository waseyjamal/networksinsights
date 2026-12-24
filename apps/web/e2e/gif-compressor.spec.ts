import { writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { expect, type Page, test } from "@playwright/test";
import { LIMITS, MESSAGES } from "../../../tools/image/gif-compressor/logic";
import manifest from "../../../tools/image/gif-compressor/tool.config";
import { edgeURL } from "./edge";
import { collectErrors } from "./helpers";
import { readMedia } from "./media";
import { downloaded } from "./playback";
import {
  expectNoAxeViolations,
  expectQuickFacts,
  expectStructuredData,
  openTool,
  useTheme,
  watchViolations,
} from "./tool-page";

// GIF Compressor against `wrangler dev` (real CSP and headers). It needs no codec, so every browser
// does the whole job: a noisy animated GIF is made here with gifenc, compressed on the page, and
// the new file is read back in Node: its size, its frames, its length and its shape.

// gifenc ships no types.
const gifenc = createRequire(import.meta.url)("../../../tools/node_modules/gifenc") as {
  GIFEncoder(): {
    writeFrame(
      index: Uint8Array,
      width: number,
      height: number,
      options: { palette: number[][]; delay: number },
    ): void;
    finish(): void;
    bytes(): Uint8Array;
  };
  quantize(pixels: Uint8Array, colours: number): number[][];
  applyPalette(pixels: Uint8Array, palette: number[][]): Uint8Array;
};

test.use({ baseURL: edgeURL });
test.setTimeout(120_000);

const PATH = "/gif-compressor/";
const input = (page: Page) => page.locator("#gif-compressor-file");
const compress = (page: Page) => page.getByRole("button", { name: "Compress GIF" });
const FRAMES = 12;

/** A moving gradient with noise, as a filmed GIF has: 200 × 120, 12 frames of 0.1 s. */
function noisyGif() {
  const [width, height] = [200, 120];
  const { GIFEncoder, quantize, applyPalette } = gifenc;
  const gif = GIFEncoder();
  let seed = 1;
  for (let frame = 0; frame < FRAMES; frame++) {
    const pixels = new Uint8Array(width * height * 4);
    for (let i = 0; i < width * height; i++) {
      seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
      const noise = (seed / 2_147_483_648) * 24;
      const x = (i % width) + frame * 5;
      pixels.set([(x + noise) % 256, (i / width + noise) % 256, 90 + noise, 255], i * 4);
    }
    const palette = quantize(pixels, 256);
    gif.writeFrame(applyPalette(pixels, palette), width, height, { palette, delay: 100 });
  }
  gif.finish();
  return Buffer.from(gif.bytes());
}
const GIF = { name: "party.gif", mimeType: "image/gif", buffer: noisyGif() };

test("makes a GIF smaller at every level, with every frame and the same length", async ({
  page,
}) => {
  const errors = collectErrors(page);
  const violations = await watchViolations(page);
  await openTool(page, PATH);
  await input(page).setInputFiles(GIF);
  await expect(page.locator("#gif-compressor-facts")).toContainText("200 × 120, 12 frames, 1.2 s", {
    timeout: 60_000,
  });
  let before = GIF.buffer.length;
  for (const level of ["light", "medium", "strong"]) {
    await page.locator("#gif-compressor-mode").selectOption(level);
    await compress(page).click();
    const file = await downloaded(page, "party-small.gif", 90_000);
    expect(file.length).toBeLessThan(before * 0.95);
    before = file.length;
    expect(readMedia(file)).toMatchObject({
      container: "gif",
      width: 200,
      height: 120,
      frames: FRAMES,
      durationSeconds: 1.2,
    });
    // The browser itself can show it.
    const shown = await page
      .locator("#gif-compressor-after")
      .evaluate((node) => (node as HTMLImageElement).decode().then(() => true));
    expect(shown).toBe(true);
  }
  expect(errors).toEqual([]);
  expect(await violations()).toEqual([]);
});

test("reaches a wanted size, and says so when it cannot", async ({ page }) => {
  await openTool(page, PATH);
  await input(page).setInputFiles(GIF);
  await page.locator("#gif-compressor-mode").selectOption("target");
  const target = Math.round((GIF.buffer.length * 0.4) / 1024);
  await page.locator("#gif-compressor-target").fill(String(target));
  await compress(page).click();
  const file = await downloaded(page, "party-small.gif", 90_000);
  expect(file.length).toBeLessThanOrEqual(target * 1024);
  expect(readMedia(file).durationSeconds).toBeCloseTo(1.2, 5);

  await page.locator("#gif-compressor-target").fill("9");
  await expect(compress(page)).toBeDisabled();
});

test("own settings: half the width, every 2nd frame, the same length", async ({ page }) => {
  await openTool(page, PATH);
  await input(page).setInputFiles(GIF);
  await page.locator("#gif-compressor-mode").selectOption("custom");
  await page.locator("#gif-compressor-width").fill("100");
  await page.locator("#gif-compressor-step").selectOption("2");
  await page.locator("#gif-compressor-colours").fill("300");
  await expect(compress(page)).toBeDisabled();
  await page.locator("#gif-compressor-colours").fill("32");
  await compress(page).click();
  const facts = readMedia(await downloaded(page, "party-small.gif", 90_000));
  expect(facts).toMatchObject({ width: 100, height: 60, frames: 6 });
  expect(facts.durationSeconds).toBeCloseTo(1.2, 5);
});

test("refuses other files and damaged ones, and uses the whole frames of a cut one", async ({
  page,
}, testInfo) => {
  await openTool(page, PATH);
  await input(page).setInputFiles({
    name: "photo.png",
    mimeType: "image/png",
    buffer: Buffer.from("x"),
  });
  await expect(page.getByText(`photo.png: ${MESSAGES.notGif}`)).toBeVisible();
  await input(page).setInputFiles({ ...GIF, buffer: Buffer.from("GIF99z and nothing more") });
  await expect(page.getByText(`party.gif: ${MESSAGES.unreadable}`)).toBeVisible();
  const large = testInfo.outputPath("large.gif");
  writeFileSync(large, Buffer.concat([GIF.buffer, Buffer.alloc(LIMITS.maxInputBytes)]));
  await input(page).setInputFiles(large);
  await expect(page.getByText(`large.gif: ${MESSAGES.tooLarge("50 MB")}`)).toBeVisible();
  const cut = GIF.buffer.subarray(0, Math.round(GIF.buffer.length / 2));
  await input(page).setInputFiles({ ...GIF, buffer: cut });
  await expect(page.getByText(MESSAGES.cut)).toBeVisible();
  await compress(page).click();
  const facts = readMedia(await downloaded(page, "party-small.gif", 90_000));
  expect(facts.frames).toBeGreaterThan(3);
  expect(facts.frames).toBeLessThan(FRAMES);
});

for (const theme of ["light", "dark"] as const) {
  test(`axe finds no violations with a finished GIF, ${theme} theme`, async ({ page }) => {
    await useTheme(page, theme);
    await openTool(page, PATH);
    await input(page).setInputFiles(GIF);
    await compress(page).click();
    await expect(page.locator("#gif-compressor-after")).toBeVisible({ timeout: 90_000 });
    await expectNoAxeViolations(page);
  });
}

test("structured data and Quick facts match the page and the manifest", async ({ page }) => {
  await openTool(page, PATH);
  await expectStructuredData(page, manifest, PATH);
  await expectQuickFacts(page, manifest);
});
