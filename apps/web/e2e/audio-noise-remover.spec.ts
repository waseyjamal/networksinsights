import { readFileSync, writeFileSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import manifest from "../../../tools/video-audio/audio-noise-remover/tool.config";
import { edgeURL } from "./edge";
import { collectErrors } from "./helpers";
import { browserCodecs, hideFromPage, readMedia, recordPath, sineWav } from "./media";
import {
  expectNoAxeViolations,
  expectQuickFacts,
  expectStructuredData,
  openTool,
  useTheme,
  watchViolations,
} from "./tool-page";

// Audio Noise Remover against `wrangler dev` (real CSP and headers), with the real RNNoise in
// every browser. The recordings are written here as WAV: the 13-second public domain speech fixture
// (24 kHz, so the resampler runs too) after a one-second lead-in, with steady white noise 30 dB
// below full scale over all of it. The cleaned WAV is read in Node and compared with the clean
// speech. The limits are those of ADR 0083, set before the first run from the same code in Node.

test.use({ baseURL: edgeURL });
test.setTimeout(240_000);

const PATH = "/audio-noise-remover/";
const LIMIT = manifest.limits?.maxInputBytes ?? 0;
const file = (page: Page) => page.locator("#audio-noise-remover-file");
const source = (page: Page) => page.locator("#audio-noise-remover-source");
const run = (page: Page) => page.locator("#audio-noise-remover-run");
const strength = (page: Page) => page.locator("#audio-noise-remover-strength");

/** The speech fixture as samples: 24 kHz mono, 16-bit, a plain 44-byte header. */
function speech(): { rate: number; samples: Float32Array } {
  const wav = readFileSync(new URL("./fixtures/speech-13s.wav", import.meta.url));
  const samples = new Float32Array((wav.length - 44) / 2);
  for (let i = 0; i < samples.length; i++) samples[i] = wav.readInt16LE(44 + i * 2) / 32768;
  return { rate: wav.readUInt32LE(24), samples };
}

/** Steady white noise at an RMS level in dB below full scale, the same for the same seed. */
function noise(length: number, db: number, seed: number): Float32Array {
  let state = seed;
  const amplitude = 10 ** (db / 20) * Math.sqrt(3);
  return Float32Array.from({ length }, () => {
    state = (Math.imul(state, 1103515245) + 12345) >>> 0;
    return ((state / 2 ** 32) * 2 - 1) * amplitude;
  });
}

/** A 16-bit PCM WAV of the planes. */
function wav(planes: readonly Float32Array[], rate: number): Buffer {
  const frames = planes[0]?.length ?? 0;
  const out = Buffer.from(sineWav(0, rate, planes.length).subarray(0, 44));
  const data = Buffer.alloc(frames * planes.length * 2);
  for (let i = 0; i < frames; i++) {
    for (const [c, plane] of planes.entries()) {
      const value = Math.max(-1, Math.min(1, plane[i] ?? 0));
      data.writeInt16LE(Math.round(value * 32767), (i * planes.length + c) * 2);
    }
  }
  out.writeUInt32LE(36 + data.length, 4);
  out.writeUInt32LE(data.length, 40);
  return Buffer.concat([out, data]);
}

/** The planes of a 16-bit PCM WAV the tool wrote. */
function planesOf(bytes: Buffer): Float32Array[] {
  const channels = bytes.readUInt16LE(22);
  const frames = bytes.readUInt32LE(40) / (2 * channels);
  return Array.from({ length: channels }, (_, c) =>
    Float32Array.from(
      { length: frames },
      (_, i) => bytes.readInt16LE(44 + (i * channels + c) * 2) / 32768,
    ),
  );
}

/** The RMS level of a stretch, in dB below full scale. */
function levelDb(samples: ArrayLike<number>, from: number, to: number): number {
  let sum = 0;
  for (let i = from; i < to; i++) sum += (samples[i] ?? 0) ** 2;
  return 10 * Math.log10(sum / (to - from) || 1e-30);
}

const NOISE_DB = -30;
const LEAD_SECONDS = 1;

/** The noisy recording: lead-in, then the speech, with noise all over, and the clean speech. */
function noisy(seed = 1, seconds?: number) {
  const { rate, samples } = speech();
  const lead = rate * LEAD_SECONDS;
  const length = seconds === undefined ? lead + samples.length : Math.round(rate * seconds);
  const clean = new Float32Array(length);
  clean.set(samples.subarray(0, Math.max(0, length - lead)), lead);
  const hiss = noise(length, NOISE_DB, seed);
  return { rate, lead, clean, mixed: clean.map((value, i) => value + (hiss[i] ?? 0)) };
}

/**
 * The Before and After players read their blob: URLs for the header only (preload="metadata") and
 * stop, and a new result replaces the players; Chromium reports each stopped read as a failed
 * request, as in screen-recorder.spec.ts. Every other error still fails the test.
 */
const unexpected = (errors: string[]) =>
  errors.filter((line) => !line.startsWith("requestfailed: blob:"));

async function download(page: Page, name: string) {
  const button = page.getByRole("button", { name: `Download ${name}` });
  await expect(button).toBeVisible({ timeout: 180_000 });
  const [saved] = await Promise.all([page.waitForEvent("download"), button.click()]);
  expect(saved.suggestedFilename()).toBe(name);
  return readFileSync((await saved.path()) ?? "");
}

const outputs = (page: Page) =>
  page
    .locator("#audio-noise-remover-output option")
    .evaluateAll((list) => list.map((option) => (option as HTMLOptionElement).value));

const SHORT = () => {
  const { rate, mixed } = noisy(3, 4);
  return { name: "short.wav", mimeType: "audio/wav", buffer: wav([mixed], rate) };
};

test("removes the noise, keeps the voice, and lines it up with the original", async ({
  page,
}, testInfo) => {
  const errors = collectErrors(page);
  const violations = await watchViolations(page);
  const { rate, lead, clean, mixed } = noisy();
  await openTool(page, PATH);
  await expect(page.locator("#audio-noise-remover-notes")).toContainText("about 3 MB");
  await file(page).setInputFiles({
    name: "talk.wav",
    mimeType: "audio/wav",
    buffer: wav([mixed], rate),
  });
  await expect(source(page)).toHaveText("talk.wav: 14 s, 24000 Hz, mono, 656 KB");
  await run(page).click();
  const bytes = await download(page, "talk-clean.wav");
  expect(readMedia(bytes)).toMatchObject({ container: "wav", sampleRate: 48_000, channels: 1 });
  expect(readMedia(bytes).durationSeconds).toBe(14);
  const [out = new Float32Array()] = planesOf(bytes);

  // The lead-in held only noise: after cleaning it is at most -60 dB (ADR 0083).
  const lead48 = LEAD_SECONDS * 48_000;
  expect(levelDb(mixed, Math.round(lead * 0.2), Math.round(lead * 0.9))).toBeCloseTo(NOISE_DB, 0);
  expect(levelDb(out, Math.round(lead48 * 0.2), Math.round(lead48 * 0.9))).toBeLessThanOrEqual(-60);

  // The output lines up with the clean speech within 2 samples at 48 kHz: every other output
  // sample is compared with the 24 kHz speech.
  const pair = (lag: number) => (i: number) => out[2 * i + lag] ?? 0;
  let best = { lag: 0, score: Number.NEGATIVE_INFINITY };
  for (let lag = -40; lag <= 40; lag++) {
    const at = pair(lag);
    let score = 0;
    for (let i = lead + 2000; i < clean.length - 2000; i += 2) score += at(i) * (clean[i] ?? 0);
    if (score > best.score) best = { lag, score };
  }
  expect(Math.abs(best.lag)).toBeLessThanOrEqual(2);

  // While the voice speaks it gains at least 6 dB over what is not voice, and keeps its level
  // within 2 dB.
  const at = pair(best.lag);
  const voice = levelDb(clean, lead, clean.length);
  const before =
    voice -
    levelDb(
      Float32Array.from(mixed, (v, i) => v - (clean[i] ?? 0)),
      lead,
      clean.length,
    );
  const residue = Float32Array.from(clean, (v, i) => at(i) - v);
  const after = voice - levelDb(residue, lead, clean.length);
  expect(after - before).toBeGreaterThanOrEqual(6);
  const kept = levelDb(
    Float32Array.from(clean, (_, i) => at(i)),
    lead,
    clean.length,
  );
  expect(Math.abs(kept - voice)).toBeLessThanOrEqual(2);
  testInfo.annotations.push({
    type: "measured",
    description: `lead-in ${levelDb(out, Math.round(lead48 * 0.2), Math.round(lead48 * 0.9)).toFixed(1)} dB, gain ${(after - before).toFixed(1)} dB, voice ${(kept - voice).toFixed(2)} dB, lag ${best.lag}`,
  });

  const meta = await page.getByRole("list", { name: "Cleaned recording" }).textContent();
  const share = Number(/voice heard in (\d+)% of it/.exec(meta ?? "")?.[1]);
  testInfo.annotations.push({ type: "voice share", description: `${share} %` });
  expect(share).toBeGreaterThanOrEqual(55);
  expect(share).toBeLessThanOrEqual(75);
  await expect(page.locator("#audio-noise-remover-before")).toHaveAttribute("src", /^blob:/);
  await expect(page.locator("#audio-noise-remover-after")).toHaveAttribute("src", /^blob:/);
  await expect(page.locator("#audio-noise-remover-little-voice")).toHaveCount(0);
  recordPath(testInfo, "noisy speech cleaned to WAV", "real");
  expect(unexpected(errors)).toEqual([]);
  expect(await violations()).toEqual([]);
});

test("cleans each of two different channels, and two identical channels alike", async ({
  page,
}, testInfo) => {
  recordPath(testInfo, "stereo cleaned", "real");
  const left = noisy(5, 3);
  const right = noisy(9, 3);
  await openTool(page, PATH);
  await file(page).setInputFiles({
    name: "stereo.wav",
    mimeType: "audio/wav",
    buffer: wav([left.mixed, right.mixed], left.rate),
  });
  await expect(source(page)).toContainText("stereo.wav: 3 s, 24000 Hz, 2 channels");
  await run(page).click();
  const both = planesOf(await download(page, "stereo-clean.wav"));
  expect(both).toHaveLength(2);
  for (const plane of both) expect(levelDb(plane, 9600, 43_200)).toBeLessThanOrEqual(-60);
  expect(both[0]).not.toEqual(both[1]);

  await file(page).setInputFiles({
    name: "twin.wav",
    mimeType: "audio/wav",
    buffer: wav([left.mixed, left.mixed], left.rate),
  });
  await expect(source(page)).toContainText("twin.wav");
  await run(page).click();
  const twins = planesOf(await download(page, "twin-clean.wav"));
  expect(twins[0]).toEqual(twins[1]);
  expect(twins[0]).toEqual(both[0]);
});

test("at 50 % keeps half of the original, so the noise drops by 6 dB", async ({
  page,
}, testInfo) => {
  recordPath(testInfo, "strength 50 %", "real");
  await openTool(page, PATH);
  await file(page).setInputFiles(SHORT());
  await expect(source(page)).toContainText("short.wav");
  await strength(page).fill("50");
  await run(page).click();
  const [out = new Float32Array()] = planesOf(await download(page, "short-clean.wav"));
  // Cleaned, the lead-in is silence; half the original is the noise 6.02 dB lower.
  const level = levelDb(out, 9600, 43_200);
  expect(level).toBeGreaterThan(NOISE_DB - 6.02 - 1);
  expect(level).toBeLessThan(NOISE_DB - 6.02 + 1);
});

test("checks the strength at its edges, and warns when it hears no voice", async ({
  page,
}, testInfo) => {
  recordPath(testInfo, "settings and no-voice warning", "real");
  const errors = collectErrors(page);
  await openTool(page, PATH);
  await file(page).setInputFiles({
    name: "fan.wav",
    mimeType: "audio/wav",
    buffer: wav([noise(48_000, NOISE_DB, 4)], 24_000),
  });
  await expect(source(page)).toContainText("fan.wav: 2 s, 24000 Hz, mono");
  const message = "Strength must be a whole number from 10 to 100 %.";
  for (const bad of ["9", "101", "50.5", ""]) {
    await strength(page).fill(bad);
    await expect(page.getByText(message)).toBeVisible();
  }
  await run(page).click();
  await expect(page.getByRole("alert")).toHaveText(message);
  await strength(page).fill("10");
  await expect(page.getByText(message)).toHaveCount(1);
  await run(page).click();
  await download(page, "fan-clean.wav");
  await expect(page.getByText(message)).toHaveCount(0);
  await expect(page.locator("#audio-noise-remover-little-voice")).toHaveText(
    "Almost no voice was heard in this recording, so most of it may have been made quieter. This tool is made for speech.",
  );
  expect(unexpected(errors)).toEqual([]);
});

test("Cancel stops the work and keeps nothing; the next recording still cleans", async ({
  page,
}, testInfo) => {
  recordPath(testInfo, "cancel", "real");
  await openTool(page, PATH);
  const { rate, mixed } = noisy(2, 240);
  await file(page).setInputFiles({
    name: "long.wav",
    mimeType: "audio/wav",
    buffer: wav([mixed], rate),
  });
  await expect(source(page)).toContainText("long.wav: 240 s");
  await run(page).click();
  await expect(page.locator("#audio-noise-remover-stage")).toHaveText("Removing noise", {
    timeout: 60_000,
  });
  await page.locator("#audio-noise-remover-cancel").click();
  await expect(page.locator("#audio-noise-remover-stopped")).toHaveText(
    "Nothing was kept. Press Retry to start again.",
  );
  await expect(run(page)).toHaveText("Retry");
  await expect(page.getByRole("button", { name: /^Download/ })).toHaveCount(0);
  await file(page).setInputFiles(SHORT());
  await expect(source(page)).toContainText("short.wav");
  await run(page).click();
  expect(readMedia(await download(page, "short-clean.wav")).durationSeconds).toBe(4);
});

test("writes M4A and OGG where the browser can", async ({ page }, testInfo) => {
  await openTool(page, PATH);
  const can = await browserCodecs(page);
  await file(page).setInputFiles(SHORT());
  await expect(source(page)).toContainText("short.wav");
  const offered = await outputs(page);
  expect(offered).toEqual(
    ["wav", can.encodeAac ? "m4a" : "", can.encodeOpus ? "ogg" : ""].filter(Boolean),
  );
  for (const [id, container] of [
    ["m4a", "mp4"],
    ["ogg", "ogg"],
  ] as const) {
    if (!offered.includes(id)) {
      recordPath(testInfo, `${id} output`, "message");
      continue;
    }
    await page.locator("#audio-noise-remover-output").selectOption(id);
    await run(page).click();
    const facts = readMedia(await download(page, `short-clean.${id}`));
    expect(facts.container).toBe(container);
    expect(facts.durationSeconds).toBeGreaterThan(3.9);
    expect(facts.durationSeconds).toBeLessThan(4.1);
    recordPath(testInfo, `${id} output`, "real");
  }
});

test("with no WebCodecs, still cleans WAV and says it cannot decode M4A", async ({
  page,
}, testInfo) => {
  await hideFromPage(page, ["AudioEncoder", "AudioDecoder"]);
  const errors = collectErrors(page);
  await openTool(page, PATH);
  await file(page).setInputFiles({
    name: "voice.m4a",
    mimeType: "audio/mp4",
    buffer: readFileSync(new URL("./fixtures/tone-aac.m4a", import.meta.url)),
  });
  await expect(page.locator("#audio-noise-remover-support")).toHaveText(
    "Your browser cannot decode this recording, so it cannot be cleaned here. A recent Chrome or Edge on a computer decodes the most formats.",
  );
  await expect(run(page)).toHaveCount(0);
  await file(page).setInputFiles(SHORT());
  await expect(source(page)).toContainText("short.wav");
  expect(await outputs(page)).toEqual(["wav"]);
  await run(page).click();
  expect(readMedia(await download(page, "short-clean.wav")).durationSeconds).toBe(4);
  recordPath(testInfo, "WAV with no WebCodecs", "real");
  recordPath(testInfo, "M4A with no decoder", "message");
  expect(unexpected(errors)).toEqual([]);
});

test("refuses one millisecond over 10 minutes and one byte over 100 MB, and takes both limits", async ({
  page,
}, testInfo) => {
  // Cleaning 10 minutes would take minutes; the limits are checked when the file is read, so the
  // test stops once the page offers the button. Cleaning itself is tested on shorter files above.
  recordPath(testInfo, "length and size limits", "message");
  await openTool(page, PATH);
  // 8 kHz mono: 10 minutes and 1 millisecond is a whole number of samples.
  const tone = (seconds: number) => wav([new Float32Array(Math.round(8000 * seconds))], 8000);
  await file(page).setInputFiles({
    name: "long.wav",
    mimeType: "audio/wav",
    buffer: tone(600.001),
  });
  await expect(page.locator("#audio-noise-remover-file-error")).toHaveText(
    "long.wav: This recording is longer than 10 minutes. Cut it into shorter parts first.",
  );
  await file(page).setInputFiles({ name: "ten.wav", mimeType: "audio/wav", buffer: tone(600) });
  await expect(source(page)).toContainText("ten.wav: 600 s, 8000 Hz, mono");
  await expect(run(page)).toBeEnabled();

  // A 48 kHz stereo WAV header over silence, so the whole file has the exact size.
  const silent = (size: number) => {
    const bytes = Buffer.alloc(size);
    sineWav(0).copy(bytes, 0, 0, 44);
    bytes.writeUInt32LE(size - 8, 4);
    bytes.writeUInt32LE(size - 44, 40);
    return bytes;
  };
  const over = testInfo.outputPath("over.wav");
  writeFileSync(over, silent(LIMIT + 1));
  await file(page).setInputFiles(over);
  await expect(page.locator("#audio-noise-remover-file-error")).toHaveText(
    "over.wav: This file is larger than 100 MB.",
  );
  const full = testInfo.outputPath("full.wav");
  writeFileSync(full, silent(LIMIT));
  await file(page).setInputFiles(full);
  await expect(source(page)).toContainText("100 MB", { timeout: 60_000 });
  await expect(run(page)).toBeEnabled();
});

for (const theme of ["light", "dark"] as const) {
  test(`axe finds no violations with a result, ${theme} theme`, async ({ page }, testInfo) => {
    recordPath(testInfo, "accessibility of the result", "real");
    await useTheme(page, theme);
    await openTool(page, PATH);
    await file(page).setInputFiles(SHORT());
    await expect(source(page)).toContainText("short.wav");
    await run(page).click();
    await expect(page.getByRole("button", { name: "Download short-clean.wav" })).toBeVisible({
      timeout: 120_000,
    });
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
