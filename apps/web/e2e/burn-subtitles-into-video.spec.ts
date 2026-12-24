import { expect, type Page, test } from "@playwright/test";
import { MESSAGES } from "../../../tools/video-audio/burn-subtitles-into-video/logic";
import manifest from "../../../tools/video-audio/burn-subtitles-into-video/tool.config";
import { edgeURL } from "./edge";
import { collectErrors } from "./helpers";
import { expectProbeSane, hideFromPage, readMedia, recordPath } from "./media";
import { canvasPicture, downloaded, greyTime, picturesAt, soundsIn } from "./playback";
import { silentClip, TIMELINE_MP4, TIMELINE_WEBM, workable } from "./timeline";
import {
  expectNoAxeViolations,
  expectQuickFacts,
  expectStructuredData,
  openTool,
  useTheme,
  watchViolations,
} from "./tool-page";

// Burn Subtitles into Video against `wrangler dev` (real CSP and headers). The new video is opened
// in an empty page and its pictures are read: the clip's lower half is pure red, green and blue, so
// a white pixel there can only be a letter. The clip's grey tells the time of each picture, so the
// spec sees that the words come at the right moment, and its tones that the sound kept its place.

test.use({ baseURL: edgeURL });
test.setTimeout(240_000);

const PATH = "/burn-subtitles-into-video/";
const video = (page: Page) => page.locator("#burn-subtitles-video");
const subtitles = (page: Page) => page.locator("#burn-subtitles-file");
const text = (page: Page) => page.locator("#burn-subtitles-text");
const preview = "#burn-subtitles-preview";
const burn = (page: Page) => page.getByRole("button", { name: "Burn subtitles in" });
const srt = (body: string, name = "talk.srt") => ({
  name,
  mimeType: "application/x-subrip",
  buffer: Buffer.from(body, "utf8"),
});
const TWO = [
  "1",
  "00:00:02,000 --> 00:00:04,000",
  "Hello there",
  "",
  "2",
  "00:00:05,000 --> 00:00:07,000",
  "हिंदी में शीर्षक",
  "",
].join("\r\n");

const white = (r: number, g: number, b: number) => r > 150 && g > 150 && b > 150;
const drawn = (page: Page, words: string) =>
  expect
    .poll(async () => (await page.locator(preview).getAttribute("data-drawn")) ?? "", {
      timeout: 60_000,
    })
    .toContain(words);

test("draws English and Hindi lines into the picture, at their times, and keeps the sound", async ({
  page,
}, testInfo) => {
  const errors = collectErrors(page);
  const violations = await watchViolations(page);
  await openTool(page, PATH);
  await expectProbeSane(page);
  const { clip } = await workable(page);
  await video(page).setInputFiles(clip?.file ?? TIMELINE_MP4);
  await expect(page.locator("#burn-subtitles-facts")).toContainText("0:10, 320 × 180, with sound", {
    timeout: 60_000,
  });
  await subtitles(page).setInputFiles(srt(TWO));
  await expect(text(page)).toHaveValue(TWO.replaceAll("\r\n", "\n"));
  if (!clip) {
    await expect(page.locator("#burn-subtitles-problem")).toBeVisible();
    await expect(burn(page)).toBeDisabled();
    recordPath(testInfo, "burning subtitles in", "message");
    return;
  }
  await expect(page.locator("#burn-subtitles-status")).toHaveText("2 subtitles will be drawn.");
  // Letters 18 pixels high, so they survive the compression of so small a clip.
  await page.locator("#burn-subtitles-size").selectOption("huge");
  // The preview is the new video's own picture: the middle of the first line, then the second.
  await drawn(page, '"Hello there",{"size":"huge"');
  const first = await canvasPicture(page, preview);
  expect(first.share(0, 0.75, 1, 0.25, white)).toBeGreaterThan(0.02);
  expect(greyTime(first.mean(0.02, 0.1, 0.1, 0.2)[0])).toBeCloseTo(3, 0);
  await page.getByRole("button", { name: "Next line" }).click();
  await drawn(page, "हिंदी");
  expect((await canvasPicture(page, preview)).share(0, 0.75, 1, 0.25, white)).toBeGreaterThan(
    0.005,
  );

  await page.locator("#burn-subtitles-container").selectOption(clip.container);
  await burn(page).click();
  const file = await downloaded(page, `talk-subtitled.${clip.container}`);
  const facts = readMedia(file);
  expect(facts.container).toBe(clip.container);
  expect(Math.abs(facts.durationSeconds - 10)).toBeLessThan(0.1);
  expect(facts.codecs).toContain(clip.container === "mp4" ? "mp4a" : "A_OPUS");
  if (facts.width) expect([facts.width, facts.height]).toEqual([320, 180]);

  const times = [1.5, 2.2, 3.8, 4.5, 5.2, 6.8, 8];
  const pictures = await picturesAt(page, file, clip.mime, times);
  if (pictures) {
    const seen = pictures.map((one) => one.share(0, 0.6, 1, 0.4, white));
    expect(seen.map((share) => share > 0.01)).toEqual([
      false,
      true,
      true,
      false,
      true,
      true,
      false,
    ]);
    expect((seen[0] ?? 1) + (seen[3] ?? 1) + (seen[6] ?? 1)).toBe(0);
    pictures.forEach((one, i) => {
      expect(Math.abs(greyTime(one.mean(0.02, 0.1, 0.9, 0.2)[0]) - (times[i] ?? 0))).toBeLessThan(
        0.15,
      );
    });
  }
  const sounds = await soundsIn(page, file);
  if (sounds) {
    expect(sounds).toHaveLength(3);
    expect(Math.abs((sounds[0]?.[0] ?? 0) - 1)).toBeLessThan(0.07);
    expect(Math.abs((sounds[2]?.[1] ?? 0) - 8)).toBeLessThan(0.07);
  }
  recordPath(
    testInfo,
    `subtitles into ${clip.container}, pictures ${pictures ? "" : "not "}read`,
    "real",
  );
  expect(errors).toEqual([]);
  expect(await violations()).toEqual([]);
});

test("typed lines, colour, box, place and a shift change the picture", async ({
  page,
}, testInfo) => {
  await openTool(page, PATH);
  const { clip } = await workable(page);
  await page.getByRole("button", { name: "Add line" }).click();
  await expect(page.getByText(MESSAGES.addTimes)).toBeVisible();
  await page.locator("#burn-subtitles-from").fill("1");
  await page.locator("#burn-subtitles-to").fill("0:03");
  await page.locator("#burn-subtitles-words").fill("Typed here");
  await page.getByRole("button", { name: "Add line" }).click();
  await expect(text(page)).toHaveValue("1\n00:00:01,000 --> 00:00:03,000\nTyped here\n");
  if (!clip) {
    recordPath(testInfo, "typing a line", "message");
    return;
  }
  await video(page).setInputFiles(clip.file);
  await drawn(page, "Typed here");
  const magenta = (r: number, g: number, b: number) => r > 180 && g < 90 && b > 180;
  await page.locator("#burn-subtitles-colour").fill("#ff00ff");
  await page.locator("#burn-subtitles-place").selectOption("top");
  await page.locator("#burn-subtitles-look").selectOption("box");
  await page.locator("#burn-subtitles-size").selectOption("huge");
  await drawn(page, '"size":"huge","place":"top","look":"box","colour":"#ff00ff"');
  const top = await canvasPicture(page, preview);
  expect(top.share(0.2, 0, 0.6, 0.25, magenta)).toBeGreaterThan(0.05);
  expect(top.share(0, 0.5, 1, 0.5, magenta)).toBe(0);
  // The line now shows from 6 to 8 seconds, so the frame under it is that of second 7.
  await page.locator("#burn-subtitles-shift").fill("5");
  await drawn(page, "[7,");
  const later = await canvasPicture(page, preview);
  expect(greyTime(later.mean(0.02, 0.35, 0.9, 0.1)[0])).toBeCloseTo(7, 0);
  await page.locator("#burn-subtitles-shift").fill("60");
  await expect(page.locator("#burn-subtitles-status")).toHaveText(MESSAGES.allAfterEnd);
  await expect(burn(page)).toBeDisabled();
  await page.locator("#burn-subtitles-shift").fill("soon");
  await expect(page.getByText("Type a number of seconds, such as 1.5 or -0.4.")).toBeVisible();
  recordPath(testInfo, "styles seen in the preview", "real");
});

test("refuses what it cannot draw or read, and goes on without a broken line", async ({
  page,
}, testInfo) => {
  recordPath(testInfo, "messages, nothing converted", "message");
  await openTool(page, PATH);
  await subtitles(page).setInputFiles(srt("just words", "notes.txt"));
  await expect(page.getByText(`notes.txt: ${MESSAGES.notSubtitles}`)).toBeVisible();
  await subtitles(page).setInputFiles(srt("just words"));
  await expect(page.getByText(`talk.srt: ${MESSAGES.noLines}`)).toBeVisible();
  await video(page).setInputFiles({
    name: "broken.mp4",
    mimeType: "video/mp4",
    buffer: Buffer.from("not a video at all"),
  });
  await expect(page.getByText(/^broken\.mp4: This file is not a video/)).toBeVisible();

  const { clip } = await workable(page);
  if (!clip) return;
  await video(page).setInputFiles(clip.file);
  const tamil = String.fromCharCode(0xba4, 0xbae, 0xbbf, 0xbb4);
  await text(page).fill(`1\n00:00:01,000 --> 00:00:02,000\n${tamil}\n`);
  await expect(page.locator("#burn-subtitles-status")).toContainText("no letters for Tamil", {
    timeout: 60_000,
  });
  await expect(burn(page)).toBeDisabled();
  await text(page).fill(
    `${TWO.replaceAll("\r\n", "\n")}\n3\n00:00:09,000 --> 00:00:08,000\nBack\n`,
  );
  await expect(page.getByText("The times could not be read on line 10")).toBeVisible();
  await expect(burn(page)).toBeEnabled();
});

test("cancels, and refuses a video over 10 minutes", async ({ page }, testInfo) => {
  await openTool(page, PATH);
  const { can, clip } = await workable(page);
  await video(page).setInputFiles(await silentClip("long.webm", 60.2));
  await expect(page.locator("#burn-subtitles-problem")).toHaveText(
    "This video is 10:01 long. The limit is 10:00: cut it into shorter parts first, for example with Video Trimmer.",
    { timeout: 60_000 },
  );
  if (!clip || !can.decodeVp9) {
    recordPath(testInfo, "length limit", "message");
    return;
  }
  // Exactly under the limit it is taken, and a long job can be stopped.
  await video(page).setInputFiles(await silentClip("long.webm", 59.9));
  await text(page).fill(TWO.replaceAll("\r\n", "\n"));
  await expect(burn(page)).toBeEnabled({ timeout: 60_000 });
  await burn(page).click();
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByRole("button", { name: "Cancel" })).toHaveCount(0);
  await expect(burn(page)).toBeEnabled();
  await expect(page.getByRole("button", { name: /^Download/ })).toHaveCount(0);
  await expect(page.getByRole("alert")).toHaveCount(0);
  recordPath(testInfo, "a job stopped by the visitor", "real");
});

test("with no WebCodecs, says so before any work", async ({ page }, testInfo) => {
  recordPath(testInfo, "no WebCodecs", "message");
  await hideFromPage(page, ["VideoEncoder", "VideoDecoder", "AudioEncoder", "AudioDecoder"]);
  await openTool(page, PATH);
  await video(page).setInputFiles(TIMELINE_WEBM);
  await expect(page.locator("#burn-subtitles-problem")).toContainText(
    "Your browser cannot decode this video",
    { timeout: 60_000 },
  );
  await expect(burn(page)).toBeDisabled();
});

for (const theme of ["light", "dark"] as const) {
  test(`axe finds no violations with a video and subtitles, ${theme} theme`, async ({
    page,
  }, testInfo) => {
    recordPath(testInfo, "accessibility", "message");
    await useTheme(page, theme);
    await openTool(page, PATH);
    const { clip } = await workable(page);
    await video(page).setInputFiles(clip?.file ?? TIMELINE_MP4);
    await subtitles(page).setInputFiles(srt(TWO));
    await expect(page.locator("#burn-subtitles-facts")).toBeVisible({ timeout: 60_000 });
    if (clip) await drawn(page, "Hello there");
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
