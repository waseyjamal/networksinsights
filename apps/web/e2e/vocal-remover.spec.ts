import { readFileSync, writeFileSync } from "node:fs";
import { pcm16, wavHeader } from "@networksinsights/tool-sdk/sound";
import { expect, type Page, type TestInfo, test } from "@playwright/test";
import {
  ENGINE,
  formatSize,
  LIMITS,
  MESSAGES,
  MODEL,
  MP3_WASM_URL,
  modelBytes,
  planesOf,
} from "../../../tools/video-audio/vocal-remover/logic";
import manifest from "../../../tools/video-audio/vocal-remover/tool.config";
import { edgeURL } from "./edge";
import { collectErrors } from "./helpers";
import { browserCodecs, hideFromPage, readMedia, recordPath } from "./media";
import { closeness, makeSong, SONG_RATE } from "./song";
import {
  expectNoAxeViolations,
  expectQuickFacts,
  expectStructuredData,
  openTool,
  useTheme,
  watchViolations,
} from "./tool-page";

// Vocal Remover against `wrangler dev` (real CSP and headers), with Spleeter's real networks in every
// browser. The song is made in song.ts from a known voice and known music, so each result is
// compared with the part it should be. The limits are those of ADR 0102, set before the first browser
// run from the same code in Node, which gave 14.8 dB for the voice and 14.6 dB for the music:
// - each part is at least 12 dB closer to the true one than the difference between them;
// - the two WAV files add up to the song within 2 steps of 16 bits.
const MIN_DB = 12;
const MAX_STEPS = 2;

test.use({ baseURL: edgeURL });
test.setTimeout(240_000);

const PATH = "/vocal-remover/";
const DONE = { timeout: 180_000 };
const file = (page: Page) => page.locator("#vocal-remover-file");
const source = (page: Page) => page.locator("#vocal-remover-source");
const run = (page: Page) => page.locator("#vocal-remover-run");
const output = (page: Page) => page.locator("#vocal-remover-output");
const fileError = (page: Page) => page.locator("#vocal-remover-file-error");

const wav = (planes: readonly Float32Array[], rate = SONG_RATE) =>
  Buffer.concat([wavHeader(planes[0]?.length ?? 0, planes.length, rate), pcm16(planes)]);
const upload = (name: string, buffer: Buffer) => ({ name, mimeType: "audio/wav", buffer });
const SHORT = () => upload("short.wav", wav(makeSong(2).mix));

async function download(page: Page, name: string) {
  const button = page.getByRole("button", { name: `Download ${name}` });
  await expect(button).toBeVisible(DONE);
  const [saved] = await Promise.all([page.waitForEvent("download"), button.click()]);
  expect(saved.suggestedFilename()).toBe(name);
  return readFileSync((await saved.path()) ?? "");
}

async function openSong(page: Page, song = SHORT()) {
  await openTool(page, PATH);
  await file(page).setInputFiles(song);
  await expect(source(page)).toContainText(song.name);
}

/** The level of each half second of a file's first channel, in dB; null where nothing decodes it. */
async function levels(page: Page, bytes: Buffer): Promise<number[] | null> {
  const blank = await page.context().newPage();
  try {
    return await blank.evaluate(async (base64) => {
      if (typeof OfflineAudioContext === "undefined") return null;
      const data = Uint8Array.from(atob(base64), (letter) => letter.charCodeAt(0));
      const context = new OfflineAudioContext(1, 1, 44_100);
      const sound = await context.decodeAudioData(data.buffer).catch(() => null);
      if (!sound) return null;
      const samples = sound.getChannelData(0);
      return Array.from({ length: Math.floor(samples.length / 22_050) }, (_, i) => {
        let sum = 0;
        for (const value of samples.subarray(i * 22_050, (i + 1) * 22_050)) sum += value * value;
        return 10 * Math.log10(sum / 22_050 + 1e-12);
      });
    }, bytes.toString("base64"));
  } finally {
    await blank.close();
  }
}

/** A compressed file holds the same sound as the WAV: each half second within 1.5 dB. */
async function expectSameSound(page: Page, made: Buffer, original: Buffer, testInfo: TestInfo) {
  const [found, wanted] = [await levels(page, made), await levels(page, original)];
  if (!found || !wanted) return recordPath(testInfo, "sound of the compressed file", "message");
  recordPath(testInfo, "sound of the compressed file", "real");
  // The last half second may be cut by the padding a format adds at its ends.
  for (const [i, level] of wanted.slice(0, -1).entries()) {
    if (level > -40)
      expect(Math.abs((found[i] ?? -120) - level), `at ${i / 2} s`).toBeLessThan(1.5);
  }
}

test("takes a known voice out of known music, and the two parts add up to the song", async ({
  page,
}, testInfo) => {
  const errors = collectErrors(page);
  const violations = await watchViolations(page);
  const paths: string[] = [];
  const foreign: string[] = [];
  page.context().on("request", (request) => {
    const url = new URL(request.url());
    if (url.origin === new URL(edgeURL).origin) paths.push(url.pathname);
    else if (url.protocol.startsWith("http")) foreign.push(request.url());
  });
  const song = makeSong(13);
  await openSong(page, upload("song.wav", wav(song.mix)));
  await expect(source(page)).toHaveText("song.wav: 0:13, 44100 Hz, 2 channels, 2.2 MB");
  await expect(page.locator("#vocal-remover-notes")).toContainText(
    formatSize(modelBytes() + ENGINE.bytes),
  );
  // Nothing of the model is fetched before the visitor asks for it.
  expect(paths.filter((path) => path.startsWith("/models/"))).toEqual([]);
  await output(page).selectOption("wav");
  await run(page).click();

  const music = await download(page, "song-music.wav");
  const voice = await download(page, "song-voice.wav");
  for (const bytes of [music, voice]) {
    expect(readMedia(bytes)).toMatchObject({ container: "wav", sampleRate: 44_100, channels: 2 });
    expect(bytes.length).toBe(44 + 13 * SONG_RATE * 4);
  }
  const parts = { music: planesOf(music.subarray(44), 2), voice: planesOf(voice.subarray(44), 2) };
  for (const side of [0, 1] as const) {
    const none = new Float32Array(0);
    const found = {
      music: closeness(parts.music[side] ?? none, song.music[side]),
      voice: closeness(parts.voice[side] ?? none, song.voice[side]),
    };
    testInfo.annotations.push({
      type: "measured",
      description: `side ${side}: music ${found.music.toFixed(1)} dB, voice ${found.voice.toFixed(1)} dB`,
    });
    expect(found.music).toBeGreaterThanOrEqual(MIN_DB);
    expect(found.voice).toBeGreaterThanOrEqual(MIN_DB);
    let most = 0;
    for (let i = 0; i < song.mix[side].length; i++) {
      const sum = (parts.music[side]?.[i] ?? 0) + (parts.voice[side]?.[i] ?? 0);
      most = Math.max(most, Math.abs(sum - (song.mix[side][i] ?? 0)));
    }
    expect(most * 32767).toBeLessThanOrEqual(MAX_STEPS);
  }
  await expect(page.locator("#vocal-remover-little-voice")).toHaveCount(0);
  for (const stem of ["music", "voice"]) {
    await expect(page.locator(`#vocal-remover-${stem}`)).toHaveAttribute("src", /^blob:/);
  }

  // Another format is written from the finished parts: the networks are not fetched again.
  await output(page).selectOption("mp3");
  const mp3 = await download(page, "song-music.mp3");
  expect([mp3[0], (mp3[1] ?? 0) & 0xfe]).toEqual([0xff, 0xfa]);
  // 192 kbit/s for 13 seconds is 312,000 bytes; LAME adds at most a few frames of 627 bytes.
  expect(mp3.length).toBeGreaterThan(311_000);
  expect(mp3.length).toBeLessThan(316_000);
  await expectSameSound(page, mp3, music, testInfo);

  for (const network of Object.values(MODEL)) {
    expect(paths.filter((path) => path === network.url)).toHaveLength(1);
  }
  expect(paths).toContain(`${ENGINE.base}${ENGINE.wasm}`);
  expect(paths).toContain(MP3_WASM_URL);
  expect(foreign).toEqual([]);
  expect(errors).toEqual([]);
  expect(await violations()).toEqual([]);
  recordPath(testInfo, "song separated to WAV and MP3", "real");
});

test("keeps mono as mono, brings 48 kHz to 44.1, and says when it finds no voice", async ({
  page,
}, testInfo) => {
  recordPath(testInfo, "mono music with no voice", "real");
  const [music] = makeSong(4).music;
  await openSong(page, upload("band.wav", wav([music.subarray(0, 48_000 * 3)], 48_000)));
  await expect(source(page)).toContainText("band.wav: 0:03, 48000 Hz, mono");
  await output(page).selectOption("wav");
  await run(page).click();
  const bytes = await download(page, "band-music.wav");
  expect(readMedia(bytes)).toMatchObject({ sampleRate: 44_100, channels: 1, durationSeconds: 3 });
  await expect(page.locator("#vocal-remover-little-voice")).toHaveText(MESSAGES.littleVoice);
});

test("writes M4A where the browser can, and offers it nowhere else", async ({ page }, testInfo) => {
  await openSong(page);
  const offered = await output(page)
    .locator("option")
    .evaluateAll((list) => list.map((option) => (option as HTMLOptionElement).value));
  const { encodeAac } = await browserCodecs(page);
  expect(offered).toEqual(encodeAac ? ["mp3", "wav", "m4a"] : ["mp3", "wav"]);
  await expect(output(page)).toHaveValue("mp3");
  if (!encodeAac) return recordPath(testInfo, "M4A output", "message");
  await output(page).selectOption("m4a");
  await run(page).click();
  const facts = readMedia(await download(page, "short-voice.m4a"));
  expect(facts.container).toBe("mp4");
  expect(facts.durationSeconds).toBeGreaterThan(1.9);
  expect(facts.durationSeconds).toBeLessThan(2.1);
  recordPath(testInfo, "M4A output", "real");
});

test("a network that does not match its hash is refused, and the next try works", async ({
  page,
}, testInfo) => {
  recordPath(testInfo, "damaged model", "real");
  await openSong(page);
  const url = `**${MODEL.music.url}`;
  // The right size, the wrong bytes.
  await page.route(url, (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/octet-stream",
      body: Buffer.alloc(MODEL.music.bytes, 7),
    }),
  );
  await run(page).click();
  await expect(page.locator("#vocal-remover-error")).toHaveText(MESSAGES.modelFailed, DONE);
  await expect(page.getByRole("button", { name: /^Download/ })).toHaveCount(0);
  await page.unroute(url);
  await run(page).click();
  await download(page, "short-music.mp3");
  await expect(page.locator("#vocal-remover-error")).toHaveCount(0);
});

test("Cancel stops the work and keeps nothing; Retry then works", async ({ page }, testInfo) => {
  recordPath(testInfo, "cancel", "real");
  await openSong(page);
  await run(page).click();
  await expect(page.locator("#vocal-remover-stage")).toBeVisible();
  await page.locator("#vocal-remover-cancel").click();
  await expect(page.locator("#vocal-remover-stopped")).toHaveText(
    "Nothing was kept. Press Retry to start again.",
  );
  await expect(page.getByRole("button", { name: /^Download/ })).toHaveCount(0);
  await expect(run(page)).toHaveText("Retry");
  await run(page).click();
  await download(page, "short-voice.mp3");
  await expect(page.locator("#vocal-remover-stopped")).toHaveCount(0);
});

test("refuses silence, a file that is not a song, and one that only says it is", async ({
  page,
}, testInfo) => {
  recordPath(testInfo, "refused files", "message");
  await openSong(page, upload("quiet.wav", wav([new Float32Array(SONG_RATE)])));
  await run(page).click();
  await expect(page.locator("#vocal-remover-error")).toHaveText(MESSAGES.silent, DONE);
  await file(page).setInputFiles({
    name: "notes.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("la la la"),
  });
  await expect(fileError(page)).toHaveText(`notes.txt: ${MESSAGES.notAudio}`);
  await file(page).setInputFiles(upload("fake.wav", Buffer.from("not a song at all")));
  await expect(fileError(page)).toHaveText(`fake.wav: ${MESSAGES.notAudio}`);
});

test("takes 10 minutes and 100 MB, and refuses a millisecond or a byte more", async ({
  page,
}, testInfo) => {
  // Separating ten minutes takes minutes; the limits are checked when the file is read, so the test
  // stops once the page offers the button.
  recordPath(testInfo, "length and size limits", "message");
  const quiet = (seconds: number) => wav([new Float32Array(Math.round(8000 * seconds))], 8000);
  await openTool(page, PATH);
  await file(page).setInputFiles(upload("long.wav", quiet(600.001)));
  await expect(fileError(page)).toHaveText(`long.wav: ${MESSAGES.tooLong}`);
  await file(page).setInputFiles(upload("ten.wav", quiet(600)));
  await expect(source(page)).toContainText("ten.wav: 10:00, 8000 Hz, mono");
  await expect(run(page)).toBeEnabled();

  const sized = (name: string, size: number) => {
    const bytes = Buffer.alloc(size);
    bytes.set(wavHeader((size - 44) / 4, 2, 48_000));
    const path = testInfo.outputPath(name);
    writeFileSync(path, bytes);
    return path;
  };
  await file(page).setInputFiles(sized("over.wav", LIMITS.maxInputBytes + 1));
  await expect(fileError(page)).toHaveText("over.wav: This file is larger than 100 MB.");
  await file(page).setInputFiles(sized("full.wav", LIMITS.maxInputBytes));
  await expect(source(page)).toContainText("100 MB", { timeout: 60_000 });
});

test("takes at most 5 minutes on a device with little memory", async ({ page }, testInfo) => {
  recordPath(testInfo, "limit of a small device", "message");
  await page.addInitScript(() => {
    Object.defineProperty(Navigator.prototype, "deviceMemory", {
      get: () => 4,
      configurable: true,
    });
  });
  const quiet = (seconds: number) => wav([new Float32Array(Math.round(8000 * seconds))], 8000);
  await openTool(page, PATH);
  await file(page).setInputFiles(upload("long.wav", quiet(300.001)));
  await expect(fileError(page)).toHaveText(`long.wav: ${MESSAGES.tooLongHere}`);
  await file(page).setInputFiles(upload("five.wav", quiet(300)));
  await expect(source(page)).toContainText("five.wav: 5:00");
});

test("with no WebCodecs, still separates WAV and says it cannot decode M4A", async ({
  page,
}, testInfo) => {
  recordPath(testInfo, "WAV with no WebCodecs", "real");
  await hideFromPage(page, ["AudioEncoder", "AudioDecoder"]);
  await openTool(page, PATH);
  await file(page).setInputFiles({
    name: "tone.m4a",
    mimeType: "audio/mp4",
    buffer: readFileSync(new URL("./fixtures/tone-aac.m4a", import.meta.url)),
  });
  await expect(page.locator("#vocal-remover-support")).toHaveText(MESSAGES.cannotDecode);
  await expect(run(page)).toHaveCount(0);
  await file(page).setInputFiles(SHORT());
  await expect(source(page)).toContainText("short.wav");
  await run(page).click();
  await download(page, "short-music.mp3");
});

for (const theme of ["light", "dark"] as const) {
  test(`axe finds no violations with a result, ${theme} theme`, async ({ page }, testInfo) => {
    recordPath(testInfo, "accessibility of the result", "real");
    await useTheme(page, theme);
    await openSong(page);
    await run(page).click();
    await expect(page.getByRole("button", { name: "Download short-music.mp3" })).toBeVisible(DONE);
    await expectNoAxeViolations(page);
  });
}

test("structured data and Quick facts match the page and the manifest", async ({
  page,
}, testInfo) => {
  recordPath(testInfo, "page facts, no separation", "message");
  await openTool(page, PATH);
  await expectStructuredData(page, manifest, PATH);
  await expectQuickFacts(page, manifest);
});
