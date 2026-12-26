import { expect, type Page, test } from "@playwright/test";
import { MICROPHONE_MESSAGES } from "../../../packages/tool-sdk/src/microphone";
import manifest from "../../../tools/device-tests/guitar-tuner/tool.config";
import { failDevice, grantedPolicy } from "./device-capture";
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

// Guitar and Ukulele Tuner against `wrangler dev` (the real headers, ADR 0101). The microphone is a
// stand-in whose sound the test sets to the hertz: a sawtooth made by the browser itself, as rich in
// harmonics as a string. Everything after getUserMedia runs for real.

test.use({ baseURL: edgeURL });

const PATH = "/guitar-tuner/";
const at = (page: Page, part: string) => page.locator(`#guitar-tuner-${part}`);

interface Strings {
  tuneTo(hertz: number): void;
  states(): string[];
}

/** A microphone that hears one string. */
function stringMicrophone(first: number) {
  const streams: MediaStream[] = [];
  let tone: OscillatorNode | null = null;
  let hertz = first;
  const getUserMedia = async () => {
    const context = new AudioContext();
    void context.resume();
    const out = context.createMediaStreamDestination();
    const gain = context.createGain();
    gain.gain.value = 0.2;
    tone = context.createOscillator();
    tone.type = "sawtooth";
    tone.frequency.value = hertz;
    tone.connect(gain).connect(out);
    tone.start();
    streams.push(out.stream);
    return out.stream;
  };
  if (navigator.mediaDevices)
    Object.defineProperty(MediaDevices.prototype, "getUserMedia", {
      configurable: true,
      value: getUserMedia,
    });
  else Object.defineProperty(navigator, "mediaDevices", { value: { getUserMedia } });
  (window as unknown as { __strings: Strings }).__strings = {
    tuneTo: (next) => {
      hertz = next;
      if (tone) tone.frequency.value = next;
    },
    states: () => streams.flatMap((stream) => stream.getTracks().map((track) => track.readyState)),
  };
}

const tuneTo = (page: Page, hertz: number) =>
  page.evaluate(
    (value) => (window as unknown as { __strings: Strings }).__strings.tuneTo(value),
    hertz,
  );

/**
 * Presses Start. Playwright's WebKit on Windows has no Web Audio at all: the page must say that such a
 * browser cannot be used, and there is nothing more to hear.
 */
async function start(page: Page) {
  await at(page, "start").click();
  if (await page.evaluate(() => typeof AudioContext !== "undefined")) return true;
  await expect(at(page, "problem")).toContainText(MICROPHONE_MESSAGES.notSupported);
  return false;
}

/** Firefox on Linux without a sound output never runs sound on a page: the tuner must say so there. */
async function listens(page: Page) {
  await expect
    .poll(
      async () =>
        (await at(page, "no-sound").isVisible()) ||
        (await at(page, "reading").getAttribute("data-note")) !== "",
      { timeout: 15_000 },
    )
    .toBe(true);
  return !(await at(page, "no-sound").isVisible());
}

test("only this page is given the microphone and the screen", async ({ request }) => {
  const policy = (await request.get(PATH)).headers()["permissions-policy"];
  expect(policy).toBe(grantedPolicy("microphone", "screen-wake-lock"));
  expect(policy).toContain("camera=()");
});

test("hears a string that is low, high and in tune, and lets the microphone go", async ({
  page,
}) => {
  const errors = collectErrors(page);
  const violations = await watchViolations(page);
  // The A string, 30 cents low.
  await page.addInitScript(stringMicrophone, 108.11);
  await openTool(page, PATH);
  await expect(at(page, "reading")).toHaveAttribute("data-note", "");
  if (!(await start(page))) return;
  if (await listens(page)) {
    const reading = at(page, "reading");
    await expect(reading).toHaveAttribute("data-note", "A2");
    await expect(reading).toHaveAttribute("data-tune", "low");
    await expect(at(page, "advice")).toHaveText(
      /^(29|30|31) cents too low for A2\. Tighten the string\.$/,
    );
    await tuneTo(page, 112);
    await expect(reading).toHaveAttribute("data-tune", "high");
    await expect(at(page, "advice")).toContainText("Loosen the string.");
    await tuneTo(page, 110);
    await expect(reading).toHaveAttribute("data-tune", "in-tune");
    await expect(page.locator('[data-string][data-tuned="true"]')).toHaveCount(1);
    // The lowest string of a five string bass, the hardest one to hear.
    await at(page, "tuning").selectOption("bass5");
    await tuneTo(page, 30.87);
    await expect(reading).toHaveAttribute("data-note", "B0", { timeout: 10_000 });
    await expect(reading).toHaveAttribute("data-tune", "in-tune");
  }
  await at(page, "stop").click();
  await expect(page.locator("#guitar-tuner-workspace")).toHaveAttribute("data-state", "idle");
  expect(
    await page.evaluate(() => (window as unknown as { __strings: Strings }).__strings.states()),
  ).toEqual(["ended"]);
  expect(errors).toEqual([]);
  expect(await violations()).toEqual([]);
});

test("another A4 moves every note, and a wrong one is refused", async ({ page }) => {
  await page.addInitScript(stringMicrophone, 108);
  await openTool(page, PATH);
  await at(page, "a4").fill("432");
  if ((await start(page)) && (await listens(page)))
    await expect(at(page, "reading")).toHaveAttribute("data-tune", "in-tune");
  await at(page, "a4").fill("300");
  await expect(page.getByText("Type a number from 430 to 450.")).toBeVisible();
});

test("says what to do when the microphone is refused", async ({ page }) => {
  await page.addInitScript(failDevice, { method: "getUserMedia", error: "NotAllowedError" });
  await openTool(page, PATH);
  if (!(await start(page))) return;
  await expect(at(page, "problem")).toContainText(MICROPHONE_MESSAGES.denied);
  await expect(at(page, "start")).toBeVisible();
});

for (const theme of ["light", "dark"] as const) {
  test(`axe finds no violations with a string in tune, ${theme} theme`, async ({ page }) => {
    await useTheme(page, theme);
    await page.addInitScript(stringMicrophone, 110);
    await openTool(page, PATH);
    if ((await start(page)) && (await listens(page)))
      await expect(at(page, "reading")).toHaveAttribute("data-tune", "in-tune");
    await expectNoAxeViolations(page);
  });
}

test("structured data and Quick facts are the manifest's", async ({ page }) => {
  await openTool(page, PATH);
  await expectStructuredData(page, manifest, PATH);
  await expectQuickFacts(page, manifest);
});
