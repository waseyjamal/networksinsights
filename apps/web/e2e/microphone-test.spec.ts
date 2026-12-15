import { readFileSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import { MESSAGES, NO_SOUND } from "../../../tools/device-tests/microphone-test/logic";
import manifest from "../../../tools/device-tests/microphone-test/tool.config";
import { permissionsPolicy } from "../src/config/headers";
import { failDevice, fakeCaptureLaunch, grantedPolicy } from "./device-capture";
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

// Microphone Test against `wrangler dev` (the real headers, ADR 0085), with the browser's own fake
// microphone: Chromium's beep and Firefox's tone. The microphone is allowed for this page only, the
// level comes from the samples that really arrive, a test clip is a real recording, and Stop ends
// the microphone's track. WebKit has no fake microphone: there the spec checks the page, its
// headers and its messages.

test.use({ baseURL: edgeURL });

test.use({
  launchOptions: [
    async ({ browserName }, use) => {
      await use(fakeCaptureLaunch[browserName] ?? {});
    },
    { scope: "worker" },
  ],
});

const PATH = "/microphone-test/";
const workspace = (page: Page) => page.locator("#microphone-test-workspace");
const stat = (page: Page, id: string) =>
  page.locator(`#microphone-test-facts [data-stat="${id}"] dd`);

/** Keeps every stream getUserMedia opens, so the test can see that Stop ended it. */
function keepStreams() {
  const opened: MediaStream[] = [];
  (window as unknown as { openedStreams: MediaStream[] }).openedStreams = opened;
  const original = MediaDevices.prototype.getUserMedia;
  MediaDevices.prototype.getUserMedia = async function (constraints) {
    const stream = await original.call(this, constraints);
    opened.push(stream);
    return stream;
  };
}

/**
 * Whether this browser runs sound on a page at all, asked directly: a fresh AudioContext that does
 * not reach "running" within three seconds never will. Firefox on Linux without a sound output
 * keeps it suspended for good (measured in Playwright's Linux image: resume() never settles, and
 * even an oscillator reads 0), so the page there must say it cannot measure instead of "silent".
 */
const soundRuns = (page: Page) =>
  page.evaluate(async () => {
    const context = new AudioContext();
    await Promise.race([
      context.resume().catch(() => undefined),
      new Promise((resolve) => setTimeout(resolve, 3000)),
    ]);
    const running = context.state === "running";
    void context.close().catch(() => undefined);
    return running;
  });

/** Makes the browser's sound never start, as Firefox does on a computer with no sound output. */
function suspendSound() {
  Object.defineProperty(BaseAudioContext.prototype, "state", {
    configurable: true,
    get: () => "suspended",
  });
  AudioContext.prototype.resume = () => new Promise<void>(() => undefined);
}

const trackStates = (page: Page) =>
  page.evaluate(() =>
    (window as unknown as { openedStreams: MediaStream[] }).openedStreams.flatMap((stream) =>
      stream.getTracks().map((track) => `${track.kind}:${track.readyState}`),
    ),
  );

test("is allowed the microphone, and only for this site", async ({ page }) => {
  const response = await page.request.get(PATH);
  expect(response.headers()["permissions-policy"]).toBe(grantedPolicy("microphone"));
  expect(response.headers()["permissions-policy"]).toContain("camera=()");
  expect(response.headers()["permissions-policy"]).toContain("gamepad=()");
  const other = await page.request.get("/word-counter/");
  expect(other.headers()["permissions-policy"]).toBe(permissionsPolicy());
});

test("another page cannot open the microphone, even with the browser saying yes", async ({
  page,
  browserName,
}) => {
  test.skip(
    browserName !== "chromium",
    "Firefox does not read Permissions-Policy; WebKit has no fake microphone",
  );
  await openTool(page, "/word-counter/");
  const result = await page.evaluate(() =>
    navigator.mediaDevices.getUserMedia({ audio: true }).then(
      () => "opened",
      (error: DOMException) => error.name,
    ),
  );
  expect(result).toBe("NotAllowedError");
});

test("hears the microphone, records a clip that plays back and saves, and stops the microphone", async ({
  page,
  browserName,
}) => {
  test.skip(browserName === "webkit", "WebKit has no fake microphone");
  const errors = collectErrors(page);
  const violations = await watchViolations(page);
  await page.addInitScript(keepStreams);
  await openTool(page, PATH);
  await expect(workspace(page)).toHaveAttribute("data-state", "idle");
  await expect(page.locator("#microphone-test-wave")).toBeHidden();

  await page.getByRole("button", { name: "Start microphone" }).click();
  await expect(workspace(page)).toHaveAttribute("data-state", "live");
  await expect(stat(page, "microphone")).not.toHaveText("…");
  if (await soundRuns(page)) {
    await expect(page.locator("#microphone-test-wave")).toBeVisible();
    // The fake microphone's sound reaches the page: the loudest moment is a level, not silence.
    await expect(stat(page, "loudest")).toHaveText(/^-?\d+\.\d dBFS$/, { timeout: 10_000 });
    await expect(page.locator("#microphone-test-guide")).not.toHaveAttribute(
      "data-guide",
      "waiting",
    );
    await expect(page.locator("#microphone-test-guide")).not.toHaveAttribute(
      "data-guide",
      "silent",
      { timeout: 10_000 },
    );
    // The waveform is drawn: the canvas holds pixels that are not transparent.
    expect(
      await page.locator("#microphone-test-wave").evaluate((canvas: HTMLCanvasElement) => {
        const data = canvas.getContext("2d")?.getImageData(0, 0, canvas.width, canvas.height).data;
        return data ? data.some((value, index) => index % 4 === 3 && value > 0) : false;
      }),
    ).toBe(true);
  } else {
    // No sound runs in this browser here: the page says so, and never calls it silence.
    await expect(page.locator("#microphone-test-no-sound")).toContainText(NO_SOUND);
    await expect(stat(page, "loudest")).toHaveText("Not measured");
    await expect(page.locator("#microphone-test-wave")).toBeHidden();
    await expect(page.locator("#microphone-test-guide")).toBeHidden();
  }
  expect(await trackStates(page)).toEqual(["audio:live"]);

  await page.getByRole("button", { name: "Record a test clip" }).click();
  await expect(page.locator("#microphone-test-recording")).toContainText("of 0:30");
  await page.waitForTimeout(1500);
  await page.getByRole("button", { name: "Stop recording" }).click();
  await expect(page.locator("#microphone-test-player")).toBeVisible();
  await expect(page.locator("#microphone-test-clip")).toContainText(
    /Your test clip, 0:0[1-2] long/,
  );
  // The clip is a real recording the browser can play: it has a length.
  await expect
    .poll(
      () =>
        page.locator("#microphone-test-player").evaluate(
          (audio: HTMLAudioElement) =>
            new Promise<number>((resolve) => {
              if (audio.readyState >= 1) resolve(audio.duration);
              else audio.addEventListener("loadedmetadata", () => resolve(audio.duration));
            }),
        ),
      { timeout: 10_000 },
    )
    .toBeGreaterThan(0);

  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Save the clip" }).click(),
  ]);
  const name = download.suggestedFilename();
  expect(name).toMatch(/^microphone-test-\d{4}-\d{2}-\d{2}-\d{6}\.(webm|m4a)$/);
  const file = readFileSync((await download.path()) ?? "");
  expect(file.length).toBeGreaterThan(500);
  if (name.endsWith(".webm")) {
    expect([...file.subarray(0, 4)]).toEqual([0x1a, 0x45, 0xdf, 0xa3]);
  } else {
    expect(file.subarray(4, 8).toString("latin1")).toBe("ftyp");
  }
  await expect(page.locator("#microphone-test-saved")).toHaveText(`Saved ${name}.`);

  await page.getByRole("button", { name: "Stop microphone" }).click();
  await expect(workspace(page)).toHaveAttribute("data-state", "idle");
  expect(await trackStates(page)).toEqual(["audio:ended"]);
  // The clip stays until the visitor records again or leaves.
  await expect(page.locator("#microphone-test-player")).toBeVisible();
  expect(errors).toEqual([]);
  expect(await violations()).toEqual([]);
});

test("asks again with echo cancellation off, and shows what the browser reports", async ({
  page,
  browserName,
}) => {
  test.skip(browserName !== "chromium", "Chromium reports each kind of processing");
  await page.addInitScript(keepStreams);
  await openTool(page, PATH);
  await page.getByRole("button", { name: "Start microphone" }).click();
  await expect(stat(page, "echoCancellation")).toHaveText("On");
  await page.getByRole("switch", { name: "Echo cancellation" }).click();
  await expect(stat(page, "echoCancellation")).toHaveText("Off");
  await expect(workspace(page)).toHaveAttribute("data-state", "live");
  // The first stream was released before the second was opened.
  expect(await trackStates(page)).toEqual(["audio:ended", "audio:live"]);
});

test("says it cannot measure the level when the browser runs no sound, and still records", async ({
  page,
  browserName,
}) => {
  test.skip(browserName === "webkit", "WebKit has no fake microphone");
  await page.addInitScript(suspendSound);
  await openTool(page, PATH);
  await page.getByRole("button", { name: "Start microphone" }).click();
  await expect(workspace(page)).toHaveAttribute("data-state", "live");
  await expect(page.locator("#microphone-test-no-sound")).toContainText(NO_SOUND);
  await expect(stat(page, "level")).toHaveText("Not measured");
  await expect(stat(page, "loudest")).toHaveText("Not measured");
  await expect(stat(page, "microphone")).not.toHaveText("…");
  await expect(page.locator("#microphone-test-wave")).toBeHidden();
  await expect(page.locator("#microphone-test-guide")).toBeHidden();
  await page.getByRole("button", { name: "Record a test clip" }).click();
  await page.waitForTimeout(1000);
  await page.getByRole("button", { name: "Stop recording" }).click();
  await expect(page.locator("#microphone-test-player")).toBeVisible();
});

for (const [name, problem] of [
  ["NotAllowedError", "denied"],
  ["NotFoundError", "notFound"],
  ["NotReadableError", "busy"],
] as const) {
  test(`says what to do when the microphone fails with ${name}`, async ({ page }) => {
    await page.addInitScript(failDevice, { method: "getUserMedia", error: name });
    await openTool(page, PATH);
    await page.getByRole("button", { name: "Start microphone" }).click();
    await expect(workspace(page)).toHaveAttribute("data-state", "error");
    await expect(page.locator("#microphone-test-problem")).toContainText(MESSAGES[problem]);
    await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
  });
}

for (const theme of ["light", "dark"] as const) {
  test(`axe finds no violations with the microphone on, ${theme} theme`, async ({
    page,
    browserName,
  }) => {
    await useTheme(page, theme);
    await openTool(page, PATH);
    if (browserName !== "webkit") {
      await page.getByRole("button", { name: "Start microphone" }).click();
      await expect(stat(page, "microphone")).not.toHaveText("…");
    }
    await expectNoAxeViolations(page);
  });
}

test("structured data and Quick facts are the manifest's", async ({ page }) => {
  await openTool(page, PATH);
  await expectStructuredData(page, manifest, PATH);
  await expectQuickFacts(page, manifest);
});
