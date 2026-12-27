import { readFileSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import manifest from "../../../tools/image/screenshot-beautifier/tool.config";
import { edgeURL } from "./edge";
import { collectErrors } from "./helpers";
import { makeTestJpg, makeTestPng } from "./support/test-image";
import {
  expectNoAxeViolations,
  expectQuickFacts,
  expectStructuredData,
  openTool,
  useTheme,
  watchViolations,
} from "./tool-page";

// Screenshot Beautifier against `wrangler dev` (real CSP and headers): a screenshot that is chosen or
// pasted is drawn on its background at the size the page says, and saved in the format asked for.

test.use({ baseURL: edgeURL });
test.setTimeout(120_000);

const PATH = "/screenshot-beautifier/";
const canvas = (page: Page) => page.getByRole("img", { name: /on its background$/ });

/** The colour of the picture on the page at a place given in parts of its size. */
const colorAt = (page: Page, x: number, y: number) =>
  canvas(page).evaluate(
    (element, [px = 0, py = 0]) => {
      const target = element as HTMLCanvasElement;
      const at = [Math.floor(target.width * px), Math.floor(target.height * py)] as const;
      return [...(target.getContext("2d")?.getImageData(...at, 1, 1).data ?? [])];
    },
    [x, y],
  );
/** Waits until the canvas shows the choices made last. */
const drawn = (page: Page, words: string) =>
  expect(canvas(page)).toHaveAttribute("data-drawn", new RegExp(words));

async function save(page: Page, name: string) {
  const [saved] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Save picture" }).click(),
  ]);
  expect(saved.suggestedFilename()).toBe(name);
  return readFileSync((await saved.path()) ?? "");
}

test("a screenshot gets its background, at its own size", async ({ page }) => {
  const errors = collectErrors(page);
  const violations = await watchViolations(page);
  await openTool(page, PATH);
  const shot = await makeTestPng(page, "app.png", { width: 1000, height: 1000 });
  await page.locator("#screenshot-file").setInputFiles(shot);
  await expect(page.getByText("1160 × 1196 pixels")).toBeVisible();
  await drawn(page, "dusk");
  // The corner is the first colour of the gradient.
  const corner = await colorAt(page, 0, 0);
  expect(corner[2]).toBeGreaterThan(200);
  expect(corner[3]).toBe(255);

  await page.locator("#screenshot-background").selectOption("none");
  await drawn(page, '"none"');
  expect((await colorAt(page, 0, 0))[3]).toBe(0);

  await page.locator("#screenshot-background").selectOption("color");
  await page.locator("#screenshot-color").fill("#00ff00");
  await page.locator("#screenshot-ratio").selectOption("slide");
  await drawn(page, "#00ff00.*slide");
  expect(await colorAt(page, 0.01, 0.5)).toEqual([0, 255, 0, 255]);

  const png = await save(page, "app-framed.png");
  expect(png.subarray(1, 4).toString()).toBe("PNG");
  // 16:9, no pixel of the screenshot lost: the height stays, the width grows.
  expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([2126, 1196]);

  await page.locator("#screenshot-format").selectOption("jpg");
  await drawn(page, '"jpg"');
  const jpg = await save(page, "app-framed.jpg");
  expect(jpg.subarray(0, 2).toString("hex")).toBe("ffd8");
  expect(await violations()).toEqual([]);
  expect(errors).toEqual([]);
});

test("a screenshot can be pasted, and a file that is no picture is refused", async ({ page }) => {
  await openTool(page, PATH);
  const shot = await makeTestJpg(page, "clip.jpg", { width: 300, height: 200 });
  await page.evaluate((base64) => {
    const bytes = Uint8Array.from(atob(base64), (letter) => letter.charCodeAt(0));
    const event = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(event, "clipboardData", {
      value: { files: [new File([bytes], "image.jpg", { type: "image/jpeg" })] },
    });
    document.body.dispatchEvent(event);
  }, shot.buffer.toString("base64"));
  await expect(canvas(page)).toBeVisible();
  await drawn(page, "screenshot.png");

  await page
    .locator("#screenshot-file")
    .setInputFiles({ name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("hello") });
  await expect(page.getByRole("alert")).toHaveText(
    "notes.txt: This file is not a JPG, PNG or WebP picture.",
  );
  await page
    .locator("#screenshot-file")
    .setInputFiles({ name: "broken.png", mimeType: "image/png", buffer: Buffer.from("no") });
  await expect(page.getByRole("alert")).toContainText("could not be read");
  // The first one is still there.
  await expect(canvas(page)).toBeVisible();
});

for (const theme of ["light", "dark"] as const) {
  test(`the page has no accessibility violation in the ${theme} theme`, async ({ page }) => {
    await useTheme(page, theme);
    await openTool(page, PATH);
    await page
      .locator("#screenshot-file")
      .setInputFiles(await makeTestPng(page, "app.png", { width: 400, height: 300 }));
    await drawn(page, "app.png");
    await expectNoAxeViolations(page);
  });
}

test("structured data and Quick facts match the page and the manifest", async ({ page }) => {
  await openTool(page, PATH);
  await expectStructuredData(page, manifest, PATH);
  await expectQuickFacts(page, manifest);
});
