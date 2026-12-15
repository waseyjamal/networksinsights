import { readFileSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import { MESSAGES } from "../../../tools/video-audio/rotate-flip-video/logic";
import manifest from "../../../tools/video-audio/rotate-flip-video/tool.config";
import { edgeURL } from "./edge";
import { collectErrors } from "./helpers";
import {
  type BrowserCodecs,
  browserCodecs,
  expectProbeSane,
  hideFromPage,
  readMedia,
  recordPath,
} from "./media";
import {
  expectNoAxeViolations,
  expectQuickFacts,
  expectStructuredData,
  openTool,
  useTheme,
  watchViolations,
} from "./tool-page";

// Rotate and Flip Video against `wrangler dev` (real CSP and headers), on our own 2-second
// 320 × 240 clips (e2e/fixtures/README.md). Every result is downloaded and read back in Node: an
// MP4's rotation matrix and its picture's samples, which a rotation by metadata must keep byte for
// byte, and the picture size of a re-encoded file. Where the browser can decode, the saved file is
// also opened in the tool again and its first frame compared with the preview the tool showed
// before saving, so the picture itself is checked, not only the file's settings. What the browser
// can do is asked of the browser here, independently of the page.

test.use({ baseURL: edgeURL });
test.setTimeout(180_000);

const PATH = "/rotate-flip-video/";
const fixture = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url));
const MP4 = { name: "clip.mp4", mimeType: "video/mp4", buffer: fixture("clip-h264-aac.mp4") };
const WEBM = { name: "clip.webm", mimeType: "video/webm", buffer: fixture("clip-vp9-opus.webm") };
const file = (page: Page) => page.locator("#rotate-flip-video-file");
const plan = (page: Page) => page.locator("#rotate-flip-video-plan");
const preview = (page: Page) => page.locator("#rotate-flip-video-preview");
const notOpened = (page: Page) =>
  page.locator(".ni-alert", { hasText: "This file was not opened" });

interface Track {
  handler: string;
  rotation: number;
  samples: number;
  sampleBytes: number;
}

/** The tracks of an MP4: handler, the rotation in its matrix, and its samples. */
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
        const next = { handler: "", rotation: 0, samples: 0, sampleBytes: 0 };
        tracks.push(next);
        walk(body, at + size, next);
      } else if (["moov", "mdia", "minf", "stbl"].includes(type)) walk(body, at + size, track);
      else if (track && type === "tkhd") {
        // The matrix is 16.16 fixed point; its first row (a, b) gives the clockwise turn.
        const matrix = body + (bytes[body] === 1 ? 52 : 40);
        const a = bytes.readInt32BE(matrix) / 65536;
        const b = bytes.readInt32BE(matrix + 4) / 65536;
        track.rotation = (Math.round((Math.atan2(b, a) * 180) / Math.PI) + 360) % 360;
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

/** A WebM's picture size, from PixelWidth (B0) and PixelHeight (BA) in its Tracks. */
function webmSize(bytes: Buffer) {
  const tracks = bytes.indexOf(Buffer.from([0x16, 0x54, 0xae, 0x6b]));
  const read = (id: number) => {
    for (const length of [2, 1]) {
      const at = bytes.indexOf(Buffer.from([id, 0x80 | length]), tracks);
      if (at >= 0 && at - tracks < 400) return bytes.readUIntBE(at + 2, length);
    }
    return 0;
  };
  return { width: read(0xb0), height: read(0xba) };
}

/** The preview as a 16 × 12 grid of average colours, with its size. */
function previewGrid(page: Page) {
  return preview(page).evaluate((canvas: HTMLCanvasElement) => {
    const context = canvas.getContext("2d");
    const data = context?.getImageData(0, 0, canvas.width, canvas.height).data ?? [];
    const cells: number[] = [];
    for (let gy = 0; gy < 12; gy++) {
      for (let gx = 0; gx < 16; gx++) {
        const sums = [0, 0, 0];
        let count = 0;
        for (
          let y = Math.floor((gy * canvas.height) / 12);
          y < ((gy + 1) * canvas.height) / 12;
          y++
        ) {
          for (
            let x = Math.floor((gx * canvas.width) / 16);
            x < ((gx + 1) * canvas.width) / 16;
            x++
          ) {
            const at = (y * canvas.width + x) * 4;
            for (let c = 0; c < 3; c++) sums[c] = (sums[c] ?? 0) + (data[at + c] ?? 0);
            count++;
          }
        }
        for (const sum of sums) cells.push(sum / Math.max(1, count));
      }
    }
    return { width: canvas.width, height: canvas.height, cells };
  });
}

const difference = (a: number[], b: number[]) =>
  a.reduce((sum, value, index) => sum + Math.abs(value - (b[index] ?? 0)), 0) / a.length;

/** Whether the tool can show a preview here: it decodes the first frame in its worker. */
const previews = (can: BrowserCodecs, codec: "avc" | "vp9") =>
  can.offscreenCanvas && (codec === "avc" ? can.decodeAvc : can.decodeVp9);

async function save(page: Page, name: string) {
  await page.getByRole("button", { name: "Rotate and flip" }).click();
  const button = page.getByRole("button", { name: `Download ${name}` });
  await expect(button).toBeVisible({ timeout: 120_000 });
  const [download] = await Promise.all([page.waitForEvent("download"), button.click()]);
  expect(download.suggestedFilename()).toBe(name);
  return readFileSync((await download.path()) ?? "");
}

/** Opens a saved file in the tool again, unturned, and gives its first frame as a grid. */
async function reopen(page: Page, name: string, bytes: Buffer, mimeType: string) {
  await file(page).setInputFiles({ name, mimeType, buffer: bytes });
  await expect(page.locator("#rotate-flip-video-original")).toContainText(name);
  await page.getByLabel("Mirror (flip left to right)").uncheck();
  await page.getByLabel("Flip upside down").uncheck();
  await page.locator("#rotate-flip-video-rotation").selectOption("0");
  await expect(plan(page)).toHaveAttribute("data-plan", "unchanged");
  await expect(preview(page)).toHaveAttribute("data-drawn", "0-false", { timeout: 30_000 });
  return previewGrid(page);
}

const sourceTracks = mp4Tracks(MP4.buffer);

test("turns an MP4 90° right by its rotation setting, every frame copied byte for byte", async ({
  page,
}, testInfo) => {
  const errors = collectErrors(page);
  const violations = await watchViolations(page);
  await openTool(page, PATH);
  const can = await browserCodecs(page);
  await expectProbeSane(page);
  await file(page).setInputFiles(MP4);
  await expect(page.locator("#rotate-flip-video-original")).toContainText("320 × 240, with sound");
  await expect(page.locator("#rotate-flip-video-rotation")).toHaveValue("90");
  await expect(plan(page)).toHaveAttribute("data-plan", "metadata");
  await expect(plan(page)).toContainText("The new video will be 240 × 320.");
  let turned: Awaited<ReturnType<typeof previewGrid>> | null = null;
  if (previews(can, "avc")) {
    await expect(preview(page)).toHaveAttribute("data-drawn", "90-false", { timeout: 30_000 });
    turned = await previewGrid(page);
    expect([turned.width, turned.height]).toEqual([240, 320]);
  }
  const bytes = await save(page, "clip-rotated-right.mp4");
  await expect(page.getByText(/^rotated right, 240 × 320, 0:02, /)).toBeVisible();
  const tracks = mp4Tracks(bytes);
  const video = tracks.find((track) => track.handler === "vide");
  const sourceVideo = sourceTracks.find((track) => track.handler === "vide");
  const sound = tracks.find((track) => track.handler === "soun");
  expect(video?.rotation).toBe(90);
  expect(video?.samples).toBe(sourceVideo?.samples);
  expect(video?.sampleBytes).toBe(sourceVideo?.sampleBytes);
  expect(sound?.sampleBytes).toBe(
    sourceTracks.find((track) => track.handler === "soun")?.sampleBytes,
  );
  expect(readMedia(bytes).durationSeconds).toBeGreaterThan(1.9);
  if (turned) {
    // The saved file, opened again, shows the very frame the preview showed.
    const shown = await reopen(page, "clip-rotated-right.mp4", bytes, "video/mp4");
    expect([shown.width, shown.height]).toEqual([240, 320]);
    expect(difference(shown.cells, turned.cells)).toBeLessThan(3);
  }
  recordPath(testInfo, "MP4 rotated by its setting", "real");
  expect(errors).toEqual([]);
  expect(await violations()).toEqual([]);
});

test("mirrors an MP4 by turning every frame, where the browser can decode and encode H.264", async ({
  page,
}, testInfo) => {
  const errors = collectErrors(page);
  await openTool(page, PATH);
  const can = await browserCodecs(page);
  await file(page).setInputFiles(MP4);
  await page.locator("#rotate-flip-video-rotation").selectOption("0");
  await page.getByLabel("Mirror (flip left to right)").check();
  if (!(can.decodeAvc && can.encodeAvc)) {
    await expect(plan(page)).toHaveAttribute("data-plan", "unavailable");
    await expect(plan(page)).toContainText(MESSAGES.unavailable);
    await expect(page.getByRole("button", { name: "Rotate and flip" })).toBeDisabled();
    recordPath(testInfo, "MP4 mirrored", "message");
    return;
  }
  await expect(plan(page)).toHaveAttribute("data-plan", "encode");
  await expect(plan(page)).toContainText("encoded again as H.264");
  let mirrored: Awaited<ReturnType<typeof previewGrid>> | null = null;
  let original: Awaited<ReturnType<typeof previewGrid>> | null = null;
  if (previews(can, "avc")) {
    await expect(preview(page)).toHaveAttribute("data-drawn", "0-true", { timeout: 30_000 });
    mirrored = await previewGrid(page);
    await page.getByLabel("Mirror (flip left to right)").uncheck();
    await expect(preview(page)).toHaveAttribute("data-drawn", "0-false");
    original = await previewGrid(page);
    await page.getByLabel("Mirror (flip left to right)").check();
    // The test pattern is not the same both ways, so a mirror is a real change.
    expect(difference(original.cells, mirrored.cells)).toBeGreaterThan(10);
  }
  const bytes = await save(page, "clip-mirrored.mp4");
  const facts = readMedia(bytes);
  expect(facts.codecs).toContain("avc1");
  expect(facts.codecs).toContain("mp4a");
  expect([facts.width, facts.height]).toEqual([320, 240]);
  expect(mp4Tracks(bytes).find((track) => track.handler === "vide")?.rotation).toBe(0);
  if (mirrored && original) {
    const shown = await reopen(page, "clip-mirrored.mp4", bytes, "video/mp4");
    // Encoded again, so close to the mirrored preview, and far from the original.
    expect(difference(shown.cells, mirrored.cells)).toBeLessThan(
      difference(original.cells, mirrored.cells) / 3,
    );
  }
  recordPath(testInfo, "MP4 mirrored", "real");
  expect(errors).toEqual([]);
});

test("turns a WebM 90° left by encoding every frame as VP9, where the browser can", async ({
  page,
}, testInfo) => {
  await openTool(page, PATH);
  const can = await browserCodecs(page);
  await file(page).setInputFiles(WEBM);
  await page.locator("#rotate-flip-video-rotation").selectOption("270");
  if (!(can.decodeVp9 && can.encodeVp9)) {
    await expect(plan(page)).toContainText(MESSAGES.unavailable);
    recordPath(testInfo, "WebM rotated left", "message");
    return;
  }
  await expect(plan(page)).toContainText("has no rotation setting that players read");
  const bytes = await save(page, "clip-rotated-left.webm");
  const facts = readMedia(bytes);
  expect(facts.codecs).toEqual(expect.arrayContaining(["V_VP9", "A_OPUS"]));
  expect(facts.durationSeconds).toBeGreaterThan(1.9);
  expect(webmSize(bytes)).toEqual({ width: 240, height: 320 });
  recordPath(testInfo, "WebM rotated left", "real");
});

test("without WebCodecs, still rotates an MP4 by its setting, and says a mirror cannot be done", async ({
  page,
}, testInfo) => {
  await hideFromPage(page, ["VideoEncoder", "VideoDecoder"]);
  await openTool(page, PATH);
  await file(page).setInputFiles(MP4);
  await page.getByLabel("Mirror (flip left to right)").check();
  await expect(plan(page)).toContainText(MESSAGES.unavailable);
  await expect(page.getByRole("button", { name: "Rotate and flip" })).toBeDisabled();
  await page.getByLabel("Mirror (flip left to right)").uncheck();
  await page.locator("#rotate-flip-video-rotation").selectOption("180");
  await expect(plan(page)).toHaveAttribute("data-plan", "metadata");
  const bytes = await save(page, "clip-rotated-180.mp4");
  expect(mp4Tracks(bytes).find((track) => track.handler === "vide")?.rotation).toBe(180);
  recordPath(testInfo, "MP4 rotated 180° with no video codecs", "real");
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
    name: "broken.webm",
    mimeType: "video/webm",
    buffer: Buffer.from("not a video at all, just some bytes"),
  });
  await expect(notOpened(page)).toContainText(`broken.webm: ${MESSAGES.notVideo}`);
  await expect(page.getByRole("button", { name: "Rotate and flip" })).toHaveCount(0);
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
