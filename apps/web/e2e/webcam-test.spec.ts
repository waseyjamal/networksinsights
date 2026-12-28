import { readFileSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import { MESSAGES } from "../../../tools/device-tests/webcam-test/logic";
import manifest from "../../../tools/device-tests/webcam-test/tool.config";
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

// Webcam Test against `wrangler dev` (the real headers, ADR 0079), with the browser's own fake
// camera: Chromium's moving test pattern and Firefox's. The camera is allowed for this page only,
// the facts come from the frames that really arrive, and a snapshot is a PNG of the picture's size.
// WebKit has no fake camera: there the spec checks the page, its headers and its messages.

test.use({ baseURL: edgeURL });

test.use({
  launchOptions: [
    async ({ browserName }, use) => {
      await use(fakeCaptureLaunch[browserName] ?? {});
    },
    { scope: "worker" },
  ],
});

const PATH = "/webcam-test/";
const workspace = (page: Page) => page.locator("#webcam-test-workspace");
const stat = (page: Page, id: string) => page.locator(`[data-stat="${id}"] dd`);

/** Makes getUserMedia fail as a browser does, with the DOMException name given. */
async function failCamera(page: Page, name: string) {
  await page.addInitScript(failDevice, { method: "getUserMedia", error: name });
}

test("is the only page allowed the camera, and only for this site", async ({ page }) => {
  const response = await page.request.get(PATH);
  expect(response.headers()["permissions-policy"]).toBe(grantedPolicy("camera"));
  expect(response.headers()["permissions-policy"]).toContain("microphone=()");
  const other = await page.request.get("/word-counter/");
  expect(other.headers()["permissions-policy"]).toBe(permissionsPolicy());
});

test("another page cannot open the camera, even with the browser saying yes", async ({
  page,
  browserName,
}) => {
  test.skip(
    browserName !== "chromium",
    "Firefox does not read Permissions-Policy; WebKit has no fake camera",
  );
  await openTool(page, "/word-counter/");
  const result = await page.evaluate(() =>
    navigator.mediaDevices.getUserMedia({ video: true }).then(
      () => "opened",
      (error: DOMException) => error.name,
    ),
  );
  expect(result).toBe("NotAllowedError");
});

test("shows the live picture with its measured facts, saves a snapshot, and stops the camera", async ({
  page,
  browserName,
}) => {
  test.skip(browserName === "webkit", "WebKit has no fake camera");
  const errors = collectErrors(page);
  const violations = await watchViolations(page);
  await openTool(page, PATH);
  await expect(workspace(page)).toHaveAttribute("data-state", "idle");
  await expect(page.locator("#webcam-test-video")).toBeHidden();

  await page.getByRole("button", { name: "Start camera" }).click();
  await expect(workspace(page)).toHaveAttribute("data-state", "live");
  await expect(page.locator("#webcam-test-video")).toBeVisible();
  await expect(stat(page, "resolution")).toHaveText(/^\d+ × \d+, /);
  await expect(stat(page, "camera")).not.toHaveText("…");
  // The frame rate is counted from the frames shown: a number, and a sane one.
  await expect(stat(page, "fps")).toHaveText(/^\d+\.\d fps$/, { timeout: 10_000 });
  const fps = Number.parseFloat((await stat(page, "fps").textContent()) ?? "");
  expect(fps).toBeGreaterThan(3);
  expect(fps).toBeLessThan(121);
  const [, width = "0", height = "0"] =
    /^(\d+) × (\d+)/.exec((await stat(page, "resolution").textContent()) ?? "") ?? [];

  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Save a snapshot" }).click(),
  ]);
  expect(download.suggestedFilename()).toMatch(/^webcam-\d{4}-\d{2}-\d{2}-\d{6}\.png$/);
  const png = readFileSync((await download.path()) ?? "");
  expect([...png.subarray(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  expect(png.readUInt32BE(16)).toBe(Number(width));
  expect(png.readUInt32BE(20)).toBe(Number(height));
  await expect(page.locator("#webcam-test-saved")).toHaveText(
    `Saved ${download.suggestedFilename()}, ${width} × ${height} pixels.`,
  );

  await page.getByRole("button", { name: "Stop camera" }).click();
  await expect(workspace(page)).toHaveAttribute("data-state", "idle");
  expect(
    await page.locator("#webcam-test-video").evaluate((video: HTMLVideoElement) => video.srcObject),
  ).toBe(null);
  expect(errors).toEqual([]);
  expect(await violations()).toEqual([]);
});

test("asks for the chosen picture size", async ({ page, browserName }) => {
  test.skip(browserName !== "chromium", "only Chromium's fake camera offers every size");
  await openTool(page, PATH);
  await page.locator("#webcam-test-resolution").selectOption("720p");
  await page.getByRole("button", { name: "Start camera" }).click();
  await expect(stat(page, "resolution")).toHaveText("1280 × 720, HD (720p)");
  await expect(stat(page, "aspect")).toHaveText("16:9");
  await page.locator("#webcam-test-resolution").selectOption("480p");
  await expect(stat(page, "resolution")).toHaveText("640 × 480, 480p");
  await expect(stat(page, "aspect")).toHaveText("4:3");
});

test("asks for the camera facing the visitor, and does not mirror one that faces away", async ({
  page,
  browserName,
}) => {
  test.skip(browserName !== "chromium", "one browser's fake camera is enough for this");
  await page.addInitScript(() => {
    const asked: unknown[] = [];
    Object.assign(window, { asked });
    const open = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = async (constraints) => {
      const video = constraints?.video as MediaTrackConstraints;
      asked.push(video.facingMode ?? null);
      const stream = await open(constraints);
      const [track] = stream.getVideoTracks();
      const settings = track?.getSettings() ?? {};
      // The fake camera faces nowhere: the one picked by name stands in for a phone's back camera.
      if (track && video.deviceId) {
        track.getSettings = () => ({ ...settings, facingMode: "environment" });
      }
      return stream;
    };
  });
  await openTool(page, PATH);
  const mirror = page.getByLabel("Mirror the picture");
  await page.getByRole("button", { name: "Start camera" }).click();
  await expect(workspace(page)).toHaveAttribute("data-state", "live");
  await expect(mirror).toBeChecked();
  expect(await page.evaluate(() => (window as unknown as { asked: unknown[] }).asked)).toEqual([
    { ideal: "user" },
  ]);
  // Another size asks for the same camera by its name.
  await page.locator("#webcam-test-resolution").selectOption("480p");
  await expect(stat(page, "resolution")).toHaveText("640 × 480, 480p");
  await expect(mirror).not.toBeChecked();
  await mirror.check();
  await expect(mirror).toBeChecked();
});

for (const [name, problem] of [
  ["NotAllowedError", "denied"],
  ["NotFoundError", "notFound"],
  ["NotReadableError", "busy"],
] as const) {
  test(`says what to do when the camera fails with ${name}`, async ({ page }) => {
    await failCamera(page, name);
    await openTool(page, PATH);
    await page.getByRole("button", { name: "Start camera" }).click();
    await expect(workspace(page)).toHaveAttribute("data-state", "error");
    await expect(page.locator("#webcam-test-problem")).toContainText(MESSAGES[problem]);
    await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
  });
}

for (const theme of ["light", "dark"] as const) {
  test(`axe finds no violations with the camera on, ${theme} theme`, async ({
    page,
    browserName,
  }) => {
    await useTheme(page, theme);
    await openTool(page, PATH);
    if (browserName !== "webkit") {
      await page.getByRole("button", { name: "Start camera" }).click();
      await expect(stat(page, "resolution")).toHaveText(/^\d+ × \d+, /);
    }
    await expectNoAxeViolations(page);
  });
}

test("structured data and Quick facts are the manifest's", async ({ page }) => {
  await openTool(page, PATH);
  await expectStructuredData(page, manifest, PATH);
  await expectQuickFacts(page, manifest);
});
