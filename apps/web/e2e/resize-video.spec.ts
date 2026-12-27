import { expect, type Page, test } from "@playwright/test";
import manifest from "../../../tools/video-audio/resize-video/tool.config";
import { edgeURL } from "./edge";
import { collectErrors } from "./helpers";
import { expectProbeSane, hideFromPage, readMedia, recordPath } from "./media";
import { barTime, canvasPicture, downloaded, picturesAt, soundsIn } from "./playback";
import { silentClip, TIMELINE_MP4, TIMELINE_WEBM, workable } from "./timeline";
import {
  expectNoAxeViolations,
  expectQuickFacts,
  expectStructuredData,
  openTool,
  useTheme,
  watchViolations,
} from "./tool-page";

// Resize Video for Reels, Shorts & YouTube against `wrangler dev` (real CSP and headers). The
// clip's upper half has a bar that tells the time and its lower half is red, green and blue from
// left to right, so the pictures of the new video show what was kept, where, and when.

test.use({ baseURL: edgeURL });
test.setTimeout(240_000);

const PATH = "/resize-video/";
const input = (page: Page) => page.locator("#resize-video-file");
const resize = (page: Page) => page.getByRole("button", { name: "Resize video" });
const preview = "#resize-video-preview";
const drawn = (page: Page, look: string) =>
  expect
    .poll(async () => (await page.locator(preview).getAttribute("data-drawn")) ?? "", {
      timeout: 60_000,
    })
    .toContain(look);
/** The colour that stands out: 0 red, 1 green, 2 blue. */
const strongest = (colour: [number, number, number]) => colour.indexOf(Math.max(...colour));

test("puts a landscape video on a tall blurred canvas, whole, in time, with its sound", async ({
  page,
}, testInfo) => {
  const errors = collectErrors(page);
  const violations = await watchViolations(page);
  await openTool(page, PATH);
  await expectProbeSane(page);
  const { clip } = await workable(page);
  await input(page).setInputFiles(clip?.file ?? TIMELINE_MP4);
  await expect(page.locator("#resize-video-facts")).toContainText("0:10, 320 × 180, with sound", {
    timeout: 60_000,
  });
  if (!clip) {
    await expect(page.locator("#resize-video-problem")).toBeVisible();
    await expect(resize(page)).toBeDisabled();
    recordPath(testInfo, "resizing", "message");
    return;
  }
  await page.locator("#resize-video-quality").selectOption("light");
  await expect(page.locator("#resize-video-plan")).toHaveText(
    "The new video will be 720 × 1280. All of each picture stays visible. The picture is enlarged 2.3 times, which cannot add detail.",
  );
  await drawn(page, '[720,1280,{"fill":"blur"');
  await page.locator("#resize-video-container").selectOption(clip.container);
  await resize(page).click();
  const file = await downloaded(page, `talk-720x1280.${clip.container}`);
  const facts = readMedia(file);
  expect(Math.abs(facts.durationSeconds - 10)).toBeLessThan(0.1);
  if (facts.width) expect([facts.width, facts.height]).toEqual([720, 1280]);
  expect(facts.codecs).toContain(clip.container === "mp4" ? "mp4a" : "A_OPUS");
  const times = [1.5, 5.5, 9];
  const pictures = await picturesAt(page, file, clip.mime, times);
  pictures?.forEach((one, i) => {
    const time = times[i] ?? 0;
    // The whole picture is a band 405 pixels high in the middle: the bar above, three colours below.
    expect(Math.abs(barTime(one, 0.38, 0.08) - time)).toBeLessThan(0.1);
    expect([0.05, 0.4, 0.75].map((x) => strongest(one.mean(x, 0.55, 0.2, 0.08)))).toEqual([
      0, 1, 2,
    ]);
    // Behind it the same picture, larger, blurred and darker. Its bar passes between 3.4 and 6.6
    // seconds, so the top is dark in the first picture and white, a quarter darker, in the last.
    if (i === 0) expect(one.mean(0.1, 0.02, 0.8, 0.1)[0]).toBeLessThan(40);
    if (i === 2) {
      expect(one.mean(0.1, 0.02, 0.8, 0.1)[0]).toBeGreaterThan(150);
      expect(one.mean(0.1, 0.02, 0.8, 0.1)[0]).toBeLessThan(200);
    }
    // Only the middle third of the clip, which is green, is wide enough for so tall a shape.
    expect([0.02, 0.4, 0.88].map((x) => strongest(one.mean(x, 0.85, 0.1, 0.1)))).toEqual([1, 1, 1]);
  });
  const sounds = await soundsIn(page, file);
  if (sounds) {
    expect(sounds).toHaveLength(3);
    expect(Math.abs((sounds[1]?.[0] ?? 0) - 4.5)).toBeLessThan(0.07);
  }
  recordPath(
    testInfo,
    `resized as ${clip.container}, pictures ${pictures ? "" : "not "}read`,
    "real",
  );
  expect(errors).toEqual([]);
  expect(await violations()).toEqual([]);
});

test("crops to the chosen side, or fills with a colour, as the preview shows", async ({
  page,
}, testInfo) => {
  await openTool(page, PATH);
  const { clip } = await workable(page);
  if (!clip) {
    recordPath(testInfo, "cropping", "message");
    return;
  }
  await input(page).setInputFiles(clip.file);
  await page.locator("#resize-video-fill").selectOption("colour");
  await page.locator("#resize-video-colour").fill("#ffcc00");
  await drawn(page, '"colour":"#ffcc00"');
  const plain = await canvasPicture(page, preview);
  expect(plain.mean(0, 0, 1, 0.3).map(Math.round)).toEqual([255, 204, 0]);
  expect(plain.mean(0, 0.7, 1, 0.3).map(Math.round)).toEqual([255, 204, 0]);

  await page.locator("#resize-video-fill").selectOption("crop");
  const lower = async () =>
    strongest((await canvasPicture(page, preview)).mean(0.2, 0.7, 0.6, 0.2));
  await page.locator("#resize-video-position").fill("0");
  await drawn(page, '"position":0}');
  expect(await lower()).toBe(0);
  await page.locator("#resize-video-position").fill("101");
  await expect(page.getByText("Type a number from 0 to 100.")).toBeVisible();
  await expect(resize(page)).toBeDisabled();
  await page.locator("#resize-video-position").fill("100");
  await drawn(page, '"position":100}');
  expect(await lower()).toBe(2);

  // A small own size, cropped to the right: the file itself is its right third, blue below the bar.
  await page.locator("#resize-video-shape").selectOption("custom");
  await page.locator("#resize-video-width").fill("100");
  await expect(page.getByText("Type whole numbers from 128 to 1920.")).toBeVisible();
  await page.locator("#resize-video-width").fill("181");
  await page.locator("#resize-video-height").fill("320");
  await expect(page.locator("#resize-video-plan")).toContainText("will be 180 × 320. 32% of each");
  await page.locator("#resize-video-container").selectOption(clip.container);
  await resize(page).click();
  const file = await downloaded(page, `talk-180x320.${clip.container}`);
  const pictures = await picturesAt(page, file, clip.mime, [8.5]);
  if (pictures?.[0]) {
    expect(strongest(pictures[0].mean(0.1, 0.6, 0.8, 0.3))).toBe(2);
    // A crop to the right shows the last 101 of the clip's 320 columns.
    expect(
      Math.abs(barTime(pictures[0], 0.1, 0.3, 1 - 101.25 / 320, 101.25 / 320) - 8.5),
    ).toBeLessThan(0.1);
  }
  recordPath(testInfo, `cropped as ${clip.container}`, "real");
});

test("refuses files that are too long or no video, and stops on Cancel", async ({
  page,
}, testInfo) => {
  await openTool(page, PATH);
  const { can, clip } = await workable(page);
  await input(page).setInputFiles({
    name: "notes.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("hello"),
  });
  await expect(page.getByText(/^notes\.txt: This file is not a video/)).toBeVisible();
  await input(page).setInputFiles(await silentClip("long.webm", 60.2));
  await expect(page.locator("#resize-video-problem")).toContainText(
    "This video is 10:01 long. The limit is 10:00",
    { timeout: 60_000 },
  );
  await expect(resize(page)).toBeDisabled();
  if (!clip || !can.decodeVp9) {
    recordPath(testInfo, "length limit", "message");
    return;
  }
  await input(page).setInputFiles(await silentClip("long.webm", 59.9));
  await expect(resize(page)).toBeEnabled({ timeout: 60_000 });
  await resize(page).click();
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(resize(page)).toBeEnabled();
  await expect(page.getByRole("button", { name: /^Download/ })).toHaveCount(0);
  await expect(page.getByRole("alert")).toHaveCount(0);
  recordPath(testInfo, "a job stopped by the visitor", "real");
});

test("with no WebCodecs, says so before any work", async ({ page }, testInfo) => {
  recordPath(testInfo, "no WebCodecs", "message");
  await hideFromPage(page, ["VideoEncoder", "VideoDecoder", "AudioEncoder", "AudioDecoder"]);
  await openTool(page, PATH);
  await input(page).setInputFiles(TIMELINE_WEBM);
  await expect(page.locator("#resize-video-problem")).toContainText(
    "Your browser cannot decode this video",
    { timeout: 60_000 },
  );
  await expect(resize(page)).toBeDisabled();
});

for (const theme of ["light", "dark"] as const) {
  test(`axe finds no violations with a video open, ${theme} theme`, async ({ page }, testInfo) => {
    recordPath(testInfo, "accessibility", "message");
    await useTheme(page, theme);
    await openTool(page, PATH);
    const { clip } = await workable(page);
    await input(page).setInputFiles(clip?.file ?? TIMELINE_MP4);
    await expect(page.locator("#resize-video-facts")).toBeVisible({ timeout: 60_000 });
    await page.locator("#resize-video-fill").selectOption("crop");
    if (clip) await drawn(page, '"fill":"crop"');
    await expectNoAxeViolations(page);
  });
}

test("structured data and Quick facts match the page and the manifest", async ({
  page,
}, testInfo) => {
  recordPath(testInfo, "page facts, no conversion", "message");
  await openTool(page, PATH);
  await expectStructuredData(page, manifest, PATH);
  await expectQuickFacts(page, manifest);
});
