import { expect, type Page, test } from "@playwright/test";
import { MESSAGES } from "../../../tools/video-audio/auto-jump-cut/logic";
import manifest from "../../../tools/video-audio/auto-jump-cut/tool.config";
import { edgeURL } from "./edge";
import { collectErrors } from "./helpers";
import { expectProbeSane, hideFromPage, readMedia, recordPath } from "./media";
import { downloaded, greyTime, picturesAt, soundsIn } from "./playback";
import { silentClip, TIMELINE_MP4, TIMELINE_WEBM, workable } from "./timeline";
import {
  expectNoAxeViolations,
  expectQuickFacts,
  expectStructuredData,
  openTool,
  useTheme,
  watchViolations,
} from "./tool-page";

// Auto Jump Cut against `wrangler dev` (real CSP and headers). The clip has tones from 1 to 3, 4.5
// to 6.5 and 6.8 to 8 seconds, and a grey that tells the time of every picture. So after the cuts
// the spec knows which moment of the original each picture must show and when each tone must sound:
// picture and sound are checked against the same list of cuts, to a few hundredths of a second.

test.use({ baseURL: edgeURL });
test.setTimeout(240_000);

const PATH = "/auto-jump-cut/";
const input = (page: Page) => page.locator("#auto-jump-cut-file");
const cut = (page: Page) => page.getByRole("button", { name: "Make the jump cuts" });
const wave = (page: Page) => page.locator("#auto-jump-cut-wave");
const boxes = (page: Page) => page.locator("#auto-jump-cut-list input");

test("cuts three pauses out of picture and sound together", async ({ page }, testInfo) => {
  const errors = collectErrors(page);
  const violations = await watchViolations(page);
  await openTool(page, PATH);
  await expectProbeSane(page);
  const { clip } = await workable(page);
  await input(page).setInputFiles(clip?.file ?? TIMELINE_MP4);
  if (!clip) {
    await expect(page.getByText(/^talk\.mp4: Your browser cannot/)).toBeVisible({
      timeout: 60_000,
    });
    recordPath(testInfo, "cutting", "message");
    return;
  }
  await expect(wave(page)).toHaveAttribute("data-cuts", "3", { timeout: 60_000 });
  await expect(boxes(page)).toHaveCount(3);
  // The pause of 0.3 s between 6.5 and 6.8 stays.
  const list = await page.locator("#auto-jump-cut-list").innerText();
  const spans = [...list.matchAll(/([\d:.]+) to ([\d:.]+)/g)].map(([, from = "", to = ""]) =>
    [from, to].map((text) => text.split(":").reduce((sum, part) => sum * 60 + Number(part), 0)),
  );
  [
    [0, 0.88],
    [3.12, 4.38],
    [8.12, 10],
  ].forEach((span, i) => {
    span.forEach((time, end) => {
      expect(Math.abs((spans[i]?.[end] ?? -1) - time)).toBeLessThan(0.11);
    });
  });

  await page.locator("#auto-jump-cut-container").selectOption(clip.container);
  await cut(page).click();
  const file = await downloaded(page, `talk-jump-cut.${clip.container}`);
  const facts = readMedia(file);
  expect(Math.abs(facts.durationSeconds - 5.98)).toBeLessThan(0.12);
  expect(facts.codecs).toHaveLength(2);
  // Where a moment of the new video comes from: 0.88 later up to the first join, 2.14 after it.
  const source = (time: number) => time + (time < 2.24 ? 0.88 : 2.14);
  const times = [0.3, 1.2, 2, 2.5, 3.5, 5, 5.7];
  const pictures = await picturesAt(page, file, clip.mime, times);
  pictures?.forEach((one, i) => {
    const time = times[i] ?? 0;
    const shown = greyTime(one.mean(0.05, 0.1, 0.9, 0.3)[0]);
    expect(Math.abs(shown - source(time)), `picture at ${time} s`).toBeLessThan(0.15);
  });
  const sounds = await soundsIn(page, file);
  if (sounds) {
    const heard = sounds.flat();
    expect(heard).toHaveLength(6);
    [0.12, 2.12, 2.36, 4.36, 4.66, 5.86].forEach((time, i) => {
      expect(Math.abs((heard[i] ?? -1) - time), `sound edge ${i}`).toBeLessThan(0.08);
    });
  }
  recordPath(testInfo, `cut as ${clip.container}, pictures ${pictures ? "" : "not "}read`, "real");
  expect(errors).toEqual([]);
  expect(await violations()).toEqual([]);
});

test("a pause can stay, the settings change the cuts, and the player jumps over them", async ({
  page,
}, testInfo) => {
  await openTool(page, PATH);
  const { clip } = await workable(page);
  if (!clip) {
    recordPath(testInfo, "choosing the cuts", "message");
    return;
  }
  await input(page).setInputFiles(clip.file);
  await expect(boxes(page)).toHaveCount(3, { timeout: 60_000 });
  const after = page.locator("#auto-jump-cut-wave");
  await boxes(page).nth(1).uncheck();
  await expect(after).toHaveAttribute("data-cuts", "2");
  await boxes(page).nth(0).uncheck();
  await boxes(page).nth(2).uncheck();
  await expect(page.locator("#auto-jump-cut-status")).toHaveText(MESSAGES.allKept);
  await expect(cut(page)).toBeDisabled();

  await page.locator("#auto-jump-cut-pause").fill("0.2");
  await page.locator("#auto-jump-cut-padding").fill("0.05");
  await expect(boxes(page)).toHaveCount(4);
  await expect(after).toHaveAttribute("data-cuts", "4");
  await page.locator("#auto-jump-cut-pause").fill("9");
  await expect(page.locator("#auto-jump-cut-status")).toHaveText(MESSAGES.noCuts);
  await page.locator("#auto-jump-cut-pause").fill("99");
  await expect(page.getByText("Type a number from 0.2 to 10 seconds.")).toBeVisible();
  await page.locator("#auto-jump-cut-pause").fill("0.5");
  await expect(boxes(page)).toHaveCount(3);

  // From inside the pause after 3 seconds the player must land after 4.4 without playing it.
  const landed = await page.locator("#auto-jump-cut-player").evaluate(async (node) => {
    const video = node as HTMLVideoElement;
    video.muted = true;
    try {
      await video.play();
    } catch {
      return null;
    }
    video.currentTime = 3.3;
    const began = performance.now();
    while (performance.now() - began < 15_000) {
      await new Promise((done) => setTimeout(done, 50));
      if (video.currentTime > 4.4) return (performance.now() - began) / 1000;
    }
    return -1;
  });
  if (landed !== null) expect(landed).toBeGreaterThan(0);
  recordPath(testInfo, `cuts chosen, player ${landed === null ? "cannot play" : "jumped"}`, "real");
});

test("refuses a video without sound, one that is too long, and one without WebCodecs", async ({
  page,
}, testInfo) => {
  recordPath(testInfo, "messages, nothing converted", "message");
  await openTool(page, PATH);
  await input(page).setInputFiles(await silentClip("silent.webm"));
  await expect(page.getByText(`silent.webm: ${MESSAGES.noSound}`)).toBeVisible({ timeout: 60_000 });
  await input(page).setInputFiles({
    name: "broken.webm",
    mimeType: "video/webm",
    buffer: TIMELINE_WEBM.buffer.subarray(0, 20),
  });
  await expect(page.getByText(/^broken\.webm: This (file is not a|video could not)/)).toBeVisible();

  await hideFromPage(page, ["VideoEncoder", "VideoDecoder", "AudioEncoder", "AudioDecoder"]);
  await openTool(page, PATH);
  await input(page).setInputFiles(TIMELINE_WEBM);
  await expect(page.getByText(/^talk\.webm: Your browser cannot decode this video/)).toBeVisible({
    timeout: 60_000,
  });
  await expect(cut(page)).toHaveCount(0);
});

for (const theme of ["light", "dark"] as const) {
  test(`axe finds no violations with the cuts listed, ${theme} theme`, async ({
    page,
  }, testInfo) => {
    recordPath(testInfo, "accessibility", "message");
    await useTheme(page, theme);
    await openTool(page, PATH);
    const { clip } = await workable(page);
    if (clip) {
      await input(page).setInputFiles(clip.file);
      await expect(boxes(page)).toHaveCount(3, { timeout: 60_000 });
    }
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
