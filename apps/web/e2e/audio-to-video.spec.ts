import { readFileSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import {
  ALL_FORMATS,
  BufferSource,
  BufferTarget,
  Conversion,
  Input,
  Mp4OutputFormat,
  Output,
} from "../../../tools/node_modules/mediabunny/dist/modules/src/index.js";
import { MESSAGES } from "../../../tools/video-audio/audio-to-video/logic";
import manifest from "../../../tools/video-audio/audio-to-video/tool.config";
import { edgeURL } from "./edge";
import { collectErrors } from "./helpers";
import { expectProbeSane, hideFromPage, readMedia, recordPath, sineWav } from "./media";
import { canvasPicture, downloaded, picturesAt, soundsIn } from "./playback";
import { workable } from "./timeline";
import {
  expectNoAxeViolations,
  expectQuickFacts,
  expectStructuredData,
  openTool,
  useTheme,
  watchViolations,
} from "./tool-page";

// Audio to Video with Waveform against `wrangler dev` (real CSP and headers). The recording is made
// here: two seconds of silence, then two of a tone. The new video is opened in an empty page: the
// bars must lie flat in the silence and stand up in the tone, and the tone must start at second 2.

test.use({ baseURL: edgeURL });
test.setTimeout(240_000);

const PATH = "/audio-to-video/";
const input = (page: Page) => page.locator("#audio-to-video-file");
const image = (page: Page) => page.locator("#audio-to-video-image");
const make = (page: Page) => page.getByRole("button", { name: "Make the video" });
const preview = "#audio-to-video-preview";
const fixture = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url));
const PHOTO = { name: "photo.png", mimeType: "image/png", buffer: fixture("portrait.png") };
const wav = (name: string, buffer: Buffer) => ({ name, mimeType: "audio/wav", buffer });
function halfSilent() {
  const buffer = sineWav(4);
  buffer.fill(0, 44, 44 + 2 * 48_000 * 4);
  return wav("song.wav", buffer);
}
const drawn = (page: Page, look: string) =>
  expect
    .poll(async () => (await page.locator(preview).getAttribute("data-drawn")) ?? "", {
      timeout: 60_000,
    })
    .toContain(look);
const red = (r: number, g: number, b: number) => r > 180 && g < 90 && b < 90;
const white = (r: number, g: number, b: number) => r > 200 && g > 200 && b > 200;

test("makes a video whose bars follow the sound, with a Hindi title", async ({
  page,
}, testInfo) => {
  const errors = collectErrors(page);
  const violations = await watchViolations(page);
  await openTool(page, PATH);
  await expectProbeSane(page);
  const { can, clip } = await workable(page);
  await input(page).setInputFiles(halfSilent());
  await expect(page.locator("#audio-to-video-facts")).toContainText("song.wav: 0:04", {
    timeout: 60_000,
  });
  // The file has no title of its own, so its name stands in.
  await expect(page.locator("#audio-to-video-name")).toHaveValue("song");
  if (!clip) {
    // WebKit on Windows decodes PCM through Mediabunny but has nothing that writes a video.
    if (!can.encodeAvc && !can.encodeVp9)
      await expect(page.locator("#audio-to-video-problem")).toHaveText(MESSAGES.cannotEncode);
    recordPath(testInfo, "making a video", "message");
    return;
  }
  await page.locator("#audio-to-video-name").fill("मेरा गाना");
  await page.locator("#audio-to-video-artist").fill("Someone");
  await page.locator("#audio-to-video-colour").fill("#ff0000");
  await page.locator("#audio-to-video-background").fill("#000040");
  await page.locator("#audio-to-video-shape").selectOption("square");
  await page.locator("#audio-to-video-quality").selectOption("light");
  await drawn(page, "मेरा गाना");
  await page.locator("#audio-to-video-container").selectOption(clip.container);
  await make(page).click();
  const file = await downloaded(page, `song-video.${clip.container}`);
  const facts = readMedia(file);
  expect(facts.container).toBe(clip.container);
  expect(Math.abs(facts.durationSeconds - 4)).toBeLessThan(0.1);
  expect(facts.codecs).toHaveLength(2);
  if (facts.width) expect([facts.width, facts.height]).toEqual([720, 720]);
  const pictures = await picturesAt(page, file, clip.mime, [1, 1.9, 2.2, 3.5]);
  if (pictures) {
    const bars = pictures.map((one) => one.share(0, 0.5, 1, 0.5, red));
    // A row of dots in the silence, tall bars in the tone.
    expect(Math.max(bars[0] ?? 1, bars[1] ?? 1)).toBeLessThan(0.02);
    expect(Math.min(bars[2] ?? 0, bars[3] ?? 0)).toBeGreaterThan((bars[0] ?? 1) * 1.5);
    for (const one of pictures) {
      expect(one.share(0, 0.15, 1, 0.4, white)).toBeGreaterThan(0.01);
      expect(one.mean(0, 0, 1, 0.1)[2]).toBeGreaterThan(45);
    }
  }
  const sounds = await soundsIn(page, file);
  if (sounds) {
    expect(sounds).toHaveLength(1);
    expect(Math.abs((sounds[0]?.[0] ?? 0) - 2)).toBeLessThan(0.07);
  }
  recordPath(testInfo, `made as ${clip.container}, pictures ${pictures ? "" : "not "}read`, "real");
  expect(errors).toEqual([]);
  expect(await violations()).toEqual([]);
});

test("reads the title, artist and cover in the file, and shows each look", async ({
  page,
}, testInfo) => {
  const source = new Input({
    source: new BufferSource(fixture("tone-aac.m4a")),
    formats: ALL_FORMATS,
  });
  const output = new Output({ format: new Mp4OutputFormat(), target: new BufferTarget() });
  const cover = { data: new Uint8Array(PHOTO.buffer), mimeType: "image/png", kind: "coverFront" };
  const conversion = await Conversion.init({
    input: source,
    output,
    tags: { title: "Tagged song", artist: "Tagged artist", images: [cover as never] },
  });
  await conversion.execute();
  const tagged = {
    name: "track.m4a",
    mimeType: "audio/mp4",
    buffer: Buffer.from(output.target.buffer ?? new ArrayBuffer(0)),
  };

  await openTool(page, PATH);
  const { can, clip } = await workable(page);
  await input(page).setInputFiles(tagged);
  if (!clip || !can.decodeAac) {
    recordPath(testInfo, "looks of the preview", "message");
    return;
  }
  await expect(page.locator("#audio-to-video-name")).toHaveValue("Tagged song", {
    timeout: 60_000,
  });
  await expect(page.locator("#audio-to-video-artist")).toHaveValue("Tagged artist");
  await expect(page.getByText("Show the picture: Cover from the recording")).toBeVisible();
  await page.locator("#audio-to-video-colour").fill("#ff0000");
  await page.locator("#audio-to-video-background").fill("#00ff00");
  const green = (r: number, g: number, b: number) => g > 200 && r < 60 && b < 60;
  await drawn(page, '[1920,1080,true,{"wave":"bars"');
  await drawn(page, '"background":"#00ff00"');
  // A card: the picture in the middle, the background around it.
  const card = await canvasPicture(page, preview);
  expect(card.share(0, 0, 0.1, 1, green)).toBe(1);
  expect(card.share(0.42, 0.15, 0.16, 0.2, green)).toBeLessThan(0.05);
  await page.locator("#audio-to-video-picture").selectOption("behind");
  await drawn(page, '"picture":"behind"');
  expect((await canvasPicture(page, preview)).share(0, 0, 1, 1, green)).toBe(0);
  await page.locator("#audio-to-video-use-image").uncheck();
  // The moving waveform has the start of this 1-second tone just left of its middle.
  for (const [look, from] of [
    ["wave", 0.42],
    ["fill", 0.12],
  ] as const) {
    await page.locator("#audio-to-video-wave").selectOption(look);
    await drawn(page, `[1920,1080,false,{"wave":"${look}"`);
    // Bars still to come are faint, the others full red; a row of dots would be under 0.02.
    const shown = await canvasPicture(page, preview);
    expect(shown.share(from, 0.4, 0.06, 0.5, red)).toBeGreaterThan(0.05);
    expect(shown.share(0.68, 0.4, 0.22, 0.5, red)).toBe(0);
  }
  // Another cover is never put over a picture the visitor chose.
  await image(page).setInputFiles(PHOTO);
  await expect(page.getByText("Show the picture: photo.png")).toBeVisible();
  await input(page).setInputFiles(tagged);
  await drawn(page, "[1920,1080,true");
  await expect(page.getByText("Show the picture: photo.png")).toBeVisible();
  recordPath(testInfo, "every look seen in the preview", "real");
});

test("refuses wrong files, unknown letters and recordings over 10 minutes", async ({
  page,
}, testInfo) => {
  await openTool(page, PATH);
  await input(page).setInputFiles({
    name: "notes.pdf",
    mimeType: "application/pdf",
    buffer: Buffer.from("%PDF"),
  });
  await expect(page.getByText(`notes.pdf: ${MESSAGES.notAudio}`)).toBeVisible();
  await input(page).setInputFiles(wav("broken.wav", Buffer.from("RIFF but nothing else")));
  await expect(page.getByText(/^broken\.wav: This (file|recording)/)).toBeVisible({
    timeout: 60_000,
  });
  await image(page).setInputFiles({
    name: "bad.png",
    mimeType: "image/png",
    buffer: Buffer.from("not a picture"),
  });
  await expect(page.getByText(`bad.png: ${MESSAGES.badImage}`)).toBeVisible();
  await input(page).setInputFiles(wav("long.wav", sineWav(601, 8000, 1)));
  await expect(page.getByText(`long.wav: ${MESSAGES.tooLong("10:01")}`)).toBeVisible({
    timeout: 60_000,
  });
  const { clip } = await workable(page);
  await page.locator("#audio-to-video-name").fill(String.fromCharCode(0xba4, 0xbae, 0xbbf, 0xbb4));
  await expect(page.getByText(MESSAGES.scripts(["Tamil"]))).toBeVisible();
  await page.locator("#audio-to-video-name").fill("Ten minutes");
  if (!clip) {
    recordPath(testInfo, "messages", "message");
    return;
  }
  // Exactly 10 minutes is taken, and the job can be stopped.
  await input(page).setInputFiles(wav("ten.wav", sineWav(600, 8000, 1)));
  await expect(make(page)).toBeEnabled({ timeout: 60_000 });
  await make(page).click();
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(make(page)).toBeEnabled();
  await expect(page.getByRole("button", { name: /^Download/ })).toHaveCount(0);
  await expect(page.getByRole("alert")).toHaveCount(0);
  recordPath(testInfo, "a job stopped by the visitor", "real");
});

test("with no WebCodecs, says that no video can be made", async ({ page }, testInfo) => {
  recordPath(testInfo, "no WebCodecs", "message");
  await hideFromPage(page, ["VideoEncoder", "VideoDecoder", "AudioEncoder", "AudioDecoder"]);
  await openTool(page, PATH);
  await input(page).setInputFiles(halfSilent());
  await expect(page.locator("#audio-to-video-problem")).toHaveText(MESSAGES.cannotEncode, {
    timeout: 60_000,
  });
  await expect(make(page)).toBeDisabled();
});

for (const theme of ["light", "dark"] as const) {
  test(`axe finds no violations with a recording open, ${theme} theme`, async ({
    page,
  }, testInfo) => {
    recordPath(testInfo, "accessibility", "message");
    await useTheme(page, theme);
    await openTool(page, PATH);
    await input(page).setInputFiles(halfSilent());
    await image(page).setInputFiles(PHOTO);
    await expect(page.locator("#audio-to-video-facts")).toBeVisible({ timeout: 60_000 });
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
