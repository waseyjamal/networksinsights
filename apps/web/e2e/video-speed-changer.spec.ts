import { readFileSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import { MESSAGES } from "../../../tools/video-audio/video-speed-changer/logic";
import manifest from "../../../tools/video-audio/video-speed-changer/tool.config";
import { edgeURL } from "./edge";
import { collectErrors } from "./helpers";
import { browserCodecs, expectProbeSane, hideFromPage, readMedia, recordPath } from "./media";
import {
  expectNoAxeViolations,
  expectQuickFacts,
  expectStructuredData,
  openTool,
  useTheme,
  watchViolations,
} from "./tool-page";

// Video Speed Changer against `wrangler dev` (real CSP and headers), on our own 2-second clips of
// a test pattern at 24 frames a second with a 440 Hz tone (e2e/fixtures/README.md). Every result
// is downloaded and read back in Node: its length, and for MP4 every frame of the picture, which
// must all be there, byte for byte, with new timing. Where the browser keeps the sound, its pitch
// is measured from the downloaded file: 440 Hz kept, or 880 Hz and 220 Hz for the tape choice.
// What the browser can decode and encode is asked of the browser here, independently of the page.

test.use({ baseURL: edgeURL });
test.setTimeout(180_000);

const PATH = "/video-speed-changer/";
const fixture = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url));
const MP4 = { name: "clip.mp4", mimeType: "video/mp4", buffer: fixture("clip-h264-aac.mp4") };
const WEBM = { name: "clip.webm", mimeType: "video/webm", buffer: fixture("clip-vp9-opus.webm") };
const file = (page: Page) => page.locator("#video-speed-changer-file");
const plan = (page: Page) => page.locator("#video-speed-changer-plan");
const notOpened = (page: Page) =>
  page.locator(".ni-alert", { hasText: "This file was not opened" });

interface Track {
  handler: string;
  seconds: number;
  samples: number;
  sampleBytes: number;
}

/** The tracks of an MP4: handler, length from its own header, and its samples. */
function mp4Tracks(bytes: Buffer): Track[] {
  const tracks: Track[] = [];
  const walk = (start: number, end: number, track: Track | null) => {
    let at = start;
    while (at + 8 <= end) {
      let size = bytes.readUInt32BE(at);
      const type = bytes.toString("latin1", at + 4, at + 8);
      let header = 8;
      if (size === 1) {
        size = Number(bytes.readBigUInt64BE(at + 8));
        header = 16;
      } else if (size === 0) size = end - at;
      if (size < header || at + size > end) return;
      const body = at + header;
      if (type === "trak") {
        const next = { handler: "", seconds: 0, samples: 0, sampleBytes: 0 };
        tracks.push(next);
        walk(body, at + size, next);
      } else if (["moov", "mdia", "minf", "stbl"].includes(type)) walk(body, at + size, track);
      else if (track && type === "mdhd") {
        const v1 = bytes[body] === 1;
        const scale = bytes.readUInt32BE(body + (v1 ? 20 : 12));
        const length = v1
          ? Number(bytes.readBigUInt64BE(body + 24))
          : bytes.readUInt32BE(body + 16);
        track.seconds = length / scale;
      } else if (track && type === "hdlr")
        track.handler = bytes.toString("latin1", body + 8, body + 12);
      else if (track && type === "stsz") {
        const fixed = bytes.readUInt32BE(body + 4);
        track.samples = bytes.readUInt32BE(body + 8);
        let total = 0;
        for (let i = 0; i < track.samples; i++)
          total += fixed || bytes.readUInt32BE(body + 12 + 4 * i);
        track.sampleBytes = total;
      }
      at += size;
    }
  };
  walk(0, bytes.length, null);
  return tracks;
}

/** The pitch of the sound in a file, measured in the page from its decoded samples. */
function pitchOf(page: Page, bytes: Buffer): Promise<number | null> {
  return page.evaluate(async (base64) => {
    try {
      const data = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
      const context = new OfflineAudioContext(1, 1, 48_000);
      const audio = await context.decodeAudioData(data.buffer);
      const samples = audio.getChannelData(0);
      const start = Math.floor(samples.length * 0.2);
      const stop = Math.floor(samples.length * 0.8);
      let first = -1;
      let last = -1;
      let crossings = 0;
      for (let i = start + 1; i < stop; i++) {
        if ((samples[i - 1] ?? 0) < 0 && (samples[i] ?? 0) >= 0) {
          if (first < 0) first = i;
          else crossings++;
          last = i;
        }
      }
      return (crossings * audio.sampleRate) / (last - first);
    } catch {
      return null;
    }
  }, bytes.toString("base64"));
}

async function change(page: Page, speed: string, sound: string | null, name: string) {
  await page.locator("#video-speed-changer-speed").selectOption(speed);
  if (sound) await page.locator("#video-speed-changer-sound").selectOption(sound);
  await page.getByRole("button", { name: "Change speed" }).click();
  const button = page.getByRole("button", { name: `Download ${name}` });
  await expect(button).toBeVisible({ timeout: 120_000 });
  const [download] = await Promise.all([page.waitForEvent("download"), button.click()]);
  expect(download.suggestedFilename()).toBe(name);
  return readFileSync((await download.path()) ?? "");
}

const sourceVideo = mp4Tracks(MP4.buffer).find((track) => track.handler === "vide");

for (const [source, container, videoCodec] of [
  [MP4, "mp4", "avc1"],
  [WEBM, "webm", "V_VP9"],
] as const) {
  test(`doubles the speed of a ${container.toUpperCase()} clip, its picture copied, its sound at the same pitch where the browser can`, async ({
    page,
    browserName,
  }, testInfo) => {
    const errors = collectErrors(page);
    const violations = await watchViolations(page);
    await openTool(page, PATH);
    const can = await browserCodecs(page);
    await expectProbeSane(page);
    const decodes = source === MP4 ? can.decodeAac : can.decodeOpus;
    const encodes = container === "mp4" ? can.encodeAac || can.encodeOpus : can.encodeOpus;
    await file(page).setInputFiles(source);
    await expect(page.locator("#video-speed-changer-original")).toContainText(
      "0:02, 320 × 240, with sound",
    );
    await expect(plan(page)).toHaveAttribute("data-can-keep", String(decodes && encodes));
    await page.locator("#video-speed-changer-speed").selectOption("2");
    await expect(plan(page)).toContainText("New length: 0:01 at 2×.");
    const bytes = await change(page, "2", null, `clip-2x.${container}`);
    const facts = readMedia(bytes);
    expect(facts.durationSeconds).toBeGreaterThan(0.95);
    expect(facts.durationSeconds).toBeLessThan(1.06);
    expect(facts.codecs).toContain(videoCodec);
    if (container === "mp4") {
      // Every frame is there, the same bytes, in half the time: 48 frames a second.
      const video = mp4Tracks(bytes).find((track) => track.handler === "vide");
      expect(video?.samples).toBe(sourceVideo?.samples);
      expect(video?.sampleBytes).toBe(sourceVideo?.sampleBytes);
      expect(video?.seconds).toBeGreaterThan(0.95);
      expect(video?.seconds).toBeLessThan(1.05);
    }
    if (decodes && encodes) {
      await expect(page.getByText(/^2×, 0:01, with sound, /)).toBeVisible();
      expect(facts.codecs.some((c) => ["mp4a", "Opus", "A_OPUS"].includes(c))).toBe(true);
      const pitch = await pitchOf(page, bytes);
      if (browserName === "chromium") expect(pitch).not.toBeNull();
      if (pitch !== null) expect(Math.abs(pitch - 440)).toBeLessThan(8);
      recordPath(testInfo, `${container} at 2×, sound kept`, "real");
    } else {
      // The sound cannot be kept here: the page says why, and the picture still changes speed.
      await expect(plan(page)).toContainText(MESSAGES.soundUnavailable);
      expect(facts.codecs.some((c) => ["mp4a", "Opus", "A_OPUS"].includes(c))).toBe(false);
      recordPath(testInfo, `${container} at 2×, sound removed`, "real");
    }
    expect(errors).toEqual([]);
    expect(await violations()).toEqual([]);
  });
}

test("the tape choice at 0.5× makes the clip twice as long and an octave lower", async ({
  page,
  browserName,
}, testInfo) => {
  await openTool(page, PATH);
  const can = await browserCodecs(page);
  await file(page).setInputFiles(WEBM);
  if (!(can.decodeOpus && can.encodeOpus)) {
    await expect(plan(page)).toContainText(MESSAGES.soundUnavailable);
    await expect(page.locator('#video-speed-changer-sound option[value="tape"]')).toBeDisabled();
    recordPath(testInfo, "tape at 0.5×", "message");
    return;
  }
  const bytes = await change(page, "0.5", "tape", "clip-0.5x.webm");
  await expect(plan(page)).toContainText("slower and lower, like a tape");
  const facts = readMedia(bytes);
  expect(facts.durationSeconds).toBeGreaterThan(3.9);
  expect(facts.durationSeconds).toBeLessThan(4.1);
  expect(facts.codecs).toContain("A_OPUS");
  const pitch = await pitchOf(page, bytes);
  if (browserName === "chromium") expect(pitch).not.toBeNull();
  if (pitch !== null) expect(Math.abs(pitch - 220)).toBeLessThan(4);
  recordPath(testInfo, "tape at 0.5×", "real");
});

test("without WebCodecs, removes the sound and still changes the speed, saying why", async ({
  page,
}, testInfo) => {
  await hideFromPage(page, ["AudioEncoder", "AudioDecoder"]);
  const errors = collectErrors(page);
  await openTool(page, PATH);
  await file(page).setInputFiles(MP4);
  await expect(plan(page)).toHaveAttribute("data-can-keep", "false");
  await expect(plan(page)).toContainText(MESSAGES.soundUnavailable);
  await expect(page.locator("#video-speed-changer-sound")).toHaveValue("remove");
  await expect(page.locator('#video-speed-changer-sound option[value="keep"]')).toBeDisabled();
  const bytes = await change(page, "4", null, "clip-4x.mp4");
  const tracks = mp4Tracks(bytes);
  expect(tracks.map((track) => track.handler)).toEqual(["vide"]);
  expect(tracks[0]?.samples).toBe(sourceVideo?.samples);
  expect(tracks[0]?.seconds).toBeGreaterThan(0.45);
  expect(tracks[0]?.seconds).toBeLessThan(0.55);
  recordPath(testInfo, "4× with no sound codecs", "real");
  expect(errors).toEqual([]);
});

test("refuses a file that is not a video, and one that cannot be read", async ({ page }) => {
  recordPath(test.info(), "refuses a file that is not a video, no conversion", "message");
  await openTool(page, PATH);
  await file(page).setInputFiles({
    name: "photo.jpg",
    mimeType: "image/jpeg",
    buffer: Buffer.from("jpeg"),
  });
  await expect(notOpened(page)).toContainText(`photo.jpg: ${MESSAGES.notVideo}`);
  await file(page).setInputFiles({
    name: "broken.mp4",
    mimeType: "video/mp4",
    buffer: Buffer.from("not a video at all, just some bytes"),
  });
  await expect(notOpened(page)).toContainText(`broken.mp4: ${MESSAGES.notVideo}`);
  await expect(page.getByRole("button", { name: "Change speed" })).toHaveCount(0);
});

for (const theme of ["light", "dark"] as const) {
  test(`has no axe violations after reading a video, ${theme} theme`, async ({ page }) => {
    recordPath(test.info(), `axe after reading a video, ${theme} theme, no conversion`, "message");
    await useTheme(page, theme);
    await openTool(page, PATH);
    await file(page).setInputFiles(MP4);
    await expect(plan(page)).toBeVisible();
    await expectNoAxeViolations(page);
  });
}

test("structured data and Quick facts match the page and the manifest", async ({ page }) => {
  recordPath(test.info(), "structured data and Quick facts, no conversion", "message");
  await openTool(page, PATH);
  await expectStructuredData(page, manifest, PATH);
  await expectQuickFacts(page, manifest);
});
