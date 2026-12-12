import { readFileSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import {
  ALL_FORMATS,
  BufferSource,
  Input,
} from "../../../tools/node_modules/mediabunny/dist/modules/src/index.js";
import { type Container, MESSAGES } from "../../../tools/video-audio/screen-recorder/logic";
import manifest from "../../../tools/video-audio/screen-recorder/tool.config";
import { permissionsPolicy } from "../src/config/headers";
import { fakeCaptureLaunch, grantedPolicy } from "./device-capture";
import { edgeURL } from "./edge";
import { collectErrors } from "./helpers";
import {
  expectNoAxeViolations,
  expectQuickFacts,
  expectStructuredData,
  openTool,
  useTheme,
  watchViolations,
} from "./tool-page";

// Screen Recorder against `wrangler dev` (the real headers, ADR 0079), with the browser's own fake
// screen and microphone. A real recording is made in every format the browser offers, paused
// part way, and the saved file is read back with Mediabunny: its length leaves out the pause, it
// has a picture and sound, and the page's player knows its length (a browser's raw WebM does not).
// WebKit has no fake screen: there the spec checks the page, its headers and its messages.

test.use({ baseURL: edgeURL });

test.use({
  launchOptions: [
    async ({ browserName }, use) => {
      await use(fakeCaptureLaunch[browserName] ?? {});
    },
    { scope: "worker" },
  ],
});

const PATH = "/screen-recorder/";
const workspace = (page: Page) => page.locator("#screen-recorder-workspace");
const clock = (page: Page) => page.locator("#screen-recorder-clock");

/**
 * Opens the page and waits until it has checked what this browser can do: an effect, so React has
 * hydrated by then. Not openTool: a browser that cannot record leaves no control to wait for.
 */
async function open(page: Page) {
  await page.goto(PATH, { waitUntil: "domcontentloaded" });
  await expect(workspace(page)).not.toHaveAttribute("data-state", "checking");
}

/** The formats the page offers in this browser. */
const offered = (page: Page) =>
  page
    .locator("#screen-recorder-format option")
    .evaluateAll((options) =>
      options.map((option) => (option as HTMLOptionElement).value as Container),
    );

/**
 * What may be logged, and why it is not a fault:
 * - Chromium reports a camera check from inside getDisplayMedia in this setup, video only or not,
 *   with or without its fake picker; the screen is captured all the same, and the page never asks
 *   for the camera (its Permissions-Policy denies it, ADR 0079).
 * - Starting a second recording removes the first one's player, which ends its read of the
 *   recording's blob: URL.
 */
const expected = (line: string) =>
  line === "console: Permissions policy violation: camera is not allowed in this document." ||
  line.startsWith("requestfailed: blob:");

async function inspect(bytes: Buffer) {
  const input = new Input({
    source: new BufferSource(new Uint8Array(bytes)),
    formats: ALL_FORMATS,
  });
  try {
    return {
      format: (await input.getFormat()).name,
      seconds: await input.computeDuration(),
      video: (await input.getVideoTracks()).length,
      audio: (await input.getAudioTracks()).length,
    };
  } finally {
    input.dispose();
  }
}

test("is the only page allowed the screen and the microphone, and only for this site", async ({
  page,
}) => {
  const response = await page.request.get(PATH);
  expect(response.headers()["permissions-policy"]).toBe(
    grantedPolicy("display-capture", "microphone"),
  );
  expect(response.headers()["permissions-policy"]).toContain("camera=()");
  const other = await page.request.get("/word-counter/");
  expect(other.headers()["permissions-policy"]).toBe(permissionsPolicy());
});

test("another page cannot capture the screen, even after a click", async ({
  page,
  browserName,
}) => {
  test.skip(
    browserName !== "chromium",
    "Firefox does not read Permissions-Policy; WebKit has no fake screen",
  );
  await openTool(page, "/word-counter/");
  await page.evaluate(() => {
    document.addEventListener(
      "click",
      () => {
        navigator.mediaDevices.getDisplayMedia({ video: true }).then(
          () => document.body.setAttribute("data-capture", "opened"),
          (error: DOMException) => document.body.setAttribute("data-capture", error.name),
        );
      },
      { once: true },
    );
  });
  await page.locator("h1").click();
  await expect(page.locator("body")).toHaveAttribute("data-capture", "NotAllowedError");
});

test("records in every format offered, with a pause and the microphone, into a file players can seek in", async ({
  page,
  browserName,
}) => {
  test.skip(browserName === "webkit", "WebKit has no fake screen");
  test.setTimeout(120_000);
  const errors = collectErrors(page);
  const violations = await watchViolations(page);
  await open(page);
  await expect(workspace(page)).toHaveAttribute("data-state", "idle");
  const formats = await offered(page);
  expect(formats.length).toBeGreaterThan(0);
  if (browserName === "firefox") expect(formats).toEqual(["webm"]);
  await page.getByRole("switch", { name: "Add my microphone, to talk over the recording" }).check();

  for (const container of formats) {
    await page.locator("#screen-recorder-format").selectOption(container);
    const started = Date.now();
    await page.locator("#screen-recorder-start").click();
    await expect(workspace(page)).toHaveAttribute("data-state", "recording");
    await expect(page.locator("#screen-recorder-preview")).toBeVisible();
    await expect(clock(page)).toHaveText(/^Recording 0:0[2-9], \d+ (KB|MB)$/, { timeout: 15_000 });

    await page.getByRole("button", { name: "Pause" }).click();
    await expect(workspace(page)).toHaveAttribute("data-state", "paused");
    await expect(clock(page)).toHaveText(/^Paused at 0:0\d, /);
    const pausedAt = await clock(page).textContent();
    await page.waitForTimeout(2000);
    await expect(clock(page)).toHaveText(pausedAt ?? "");
    await page.getByRole("button", { name: "Resume" }).click();
    await expect(clock(page)).toHaveText(/^Recording 0:0[4-9], /, { timeout: 15_000 });

    await page.getByRole("button", { name: "Stop and finish" }).click();
    await expect(workspace(page)).toHaveAttribute("data-state", "done", { timeout: 60_000 });
    const wall = (Date.now() - started) / 1000;
    await expect(page.getByText(/^0:0\d, with sound, \d+ (KB|MB)$/)).toBeVisible();
    await expect(page.getByText(MESSAGES.notTidied)).toHaveCount(0);

    const [download] = await Promise.all([
      page.waitForEvent("download"),
      page.locator("#screen-recorder-download").click(),
    ]);
    expect(download.suggestedFilename()).toMatch(
      new RegExp(`^screen-recording-\\d{4}-\\d{2}-\\d{2}-\\d{6}\\.${container}$`),
    );
    const file = await inspect(readFileSync((await download.path()) ?? ""));
    expect(file.format, container).toMatch(container === "mp4" ? /MP4/ : /WebM|Matroska/);
    expect(file.video).toBe(1);
    expect(file.audio).toBe(1);
    expect(file.seconds).toBeGreaterThan(3);
    // The two paused seconds are not in the file.
    expect(file.seconds).toBeLessThan(wall - 1.5);

    if (container === "webm") {
      // The page's player knows the length: a browser's own WebM recording says Infinity.
      const duration = await page.locator("#screen-recorder-result").evaluate(
        (video: HTMLVideoElement) =>
          new Promise<number>((resolve) => {
            if (video.readyState >= 1) resolve(video.duration);
            else
              video.addEventListener("loadedmetadata", () => resolve(video.duration), {
                once: true,
              });
          }),
      );
      expect(Number.isFinite(duration)).toBe(true);
      expect(Math.abs(duration - file.seconds)).toBeLessThan(0.5);
    }
  }
  expect(errors.filter((line) => !expected(line))).toEqual([]);
  expect(await violations()).toEqual([]);
});

test("the browser's own Stop sharing ends the recording and keeps it", async ({
  page,
  browserName,
}) => {
  // The browser fires a trusted "ended" on the screen's track; a test can only dispatch one, and
  // Firefox delivers no dispatched "ended" to a track's listeners (WebKit has no fake screen).
  test.skip(
    browserName !== "chromium",
    "only Chromium delivers a dispatched ended event to a track",
  );
  await open(page);
  await page.locator("#screen-recorder-start").click();
  await expect(clock(page)).toHaveText(/^Recording 0:0[1-9], /, { timeout: 15_000 });
  // What the browser does when its sharing bar's Stop is pressed: the screen's track ends.
  await page
    .locator("#screen-recorder-preview")
    .evaluate((video: HTMLVideoElement) =>
      (video.srcObject as MediaStream).getVideoTracks()[0]?.dispatchEvent(new Event("ended")),
    );
  await expect(workspace(page)).toHaveAttribute("data-state", "done", { timeout: 60_000 });
  await expect(page.locator("#screen-recorder-download")).toBeVisible();
});

test("records without narration when the microphone is refused, and says so", async ({
  page,
  browserName,
}) => {
  test.skip(browserName === "webkit", "WebKit has no fake screen");
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = () =>
      Promise.reject(new DOMException("", "NotAllowedError"));
  });
  await open(page);
  await page.getByRole("switch", { name: "Add my microphone, to talk over the recording" }).check();
  await page.locator("#screen-recorder-start").click();
  await expect(workspace(page)).toHaveAttribute("data-state", "recording");
  await expect(page.locator("#screen-recorder-notice")).toContainText(MESSAGES.microphoneDenied);
  await page.getByRole("button", { name: "Stop and finish" }).click();
  await expect(workspace(page)).toHaveAttribute("data-state", "done", { timeout: 60_000 });
});

test("a closed picker records nothing and says so", async ({ page }) => {
  await page.addInitScript(() => {
    const reject = () => Promise.reject(new DOMException("", "NotAllowedError"));
    if (navigator.mediaDevices) navigator.mediaDevices.getDisplayMedia = reject;
    else Object.defineProperty(navigator, "mediaDevices", { value: { getDisplayMedia: reject } });
  });
  await open(page);
  test.skip(
    (await workspace(page).getAttribute("data-state")) === "unsupported",
    "this browser has no MediaRecorder",
  );
  await page.locator("#screen-recorder-start").click();
  await expect(page.locator("#screen-recorder-notice")).toContainText(MESSAGES.notShared);
  await expect(workspace(page)).toHaveAttribute("data-state", "idle");
});

test("says plainly where the screen cannot be recorded, as on a phone", async ({ page }) => {
  await page.addInitScript(() => {
    if (typeof MediaDevices !== "undefined") {
      Object.defineProperty(MediaDevices.prototype, "getDisplayMedia", { value: undefined });
    }
  });
  await open(page);
  await expect(workspace(page)).toHaveAttribute("data-state", "unsupported");
  await expect(page.locator("#screen-recorder-problem")).toContainText(MESSAGES.notSupported);
  await expect(page.locator("#screen-recorder-start")).toHaveCount(0);
});

for (const theme of ["light", "dark"] as const) {
  test(`axe finds no violations, ${theme} theme`, async ({ page, browserName }) => {
    await useTheme(page, theme);
    await open(page);
    await expectNoAxeViolations(page);
    if (browserName !== "webkit") {
      await page.locator("#screen-recorder-start").click();
      await expect(clock(page)).toHaveText(/^Recording /);
      await expectNoAxeViolations(page);
      await page.getByRole("button", { name: "Stop and finish" }).click();
      await expect(workspace(page)).toHaveAttribute("data-state", "done", { timeout: 60_000 });
      await expectNoAxeViolations(page);
    }
  });
}

test("structured data and Quick facts are the manifest's", async ({ page }) => {
  await open(page);
  await expectStructuredData(page, manifest, PATH);
  await expectQuickFacts(page, manifest);
});
