import { expect, type Page, test } from "@playwright/test";
import { strToU8, zipSync } from "fflate";
import { MESSAGES } from "../../../tools/video-audio/teleprompter/logic";
import manifest from "../../../tools/video-audio/teleprompter/tool.config";
import { grantedPolicy } from "./device-capture";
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

// Teleprompter against `wrangler dev` (real CSP and headers): the text really moves at the words a
// minute that are set, the keys work, a Word file gives its words, and the script is kept until deleted.

test.use({ baseURL: edgeURL });

const PATH = "/teleprompter/";
const KEY = "ni-tool-teleprompter";
const at = (page: Page, part: string) => page.locator(`#teleprompter-${part}`);
const WORDS = Array.from(
  { length: 12 },
  () => "ten words stand in this one line of the script",
).join("\n");

/** Where the top of the text stands, in pixels. */
const height = (page: Page) =>
  at(page, "text").evaluate(
    (text: HTMLElement) => new DOMMatrix(getComputedStyle(text).transform).f,
  );
const playing = (page: Page, value: boolean) =>
  expect(page.locator("#teleprompter-workspace")).toHaveAttribute("data-playing", String(value));

test("scrolls at the speed that is set, and stops where it is", async ({ page }) => {
  const errors = collectErrors(page);
  const violations = await watchViolations(page);
  await openTool(page, PATH);
  await at(page, "script").fill(WORDS);
  await expect(at(page, "left")).toHaveText("0:56 left of 0:56, 120 words at 130 a minute");
  await at(page, "speed").selectOption("240");
  await at(page, "wait").selectOption("3");
  const before = await height(page);
  // Every number is written down as it appears, with the place of the text: a slow browser may show
  // the next one before a question from here reaches it.
  await page.evaluate(() => {
    const seen: { number: string; top: number }[] = [];
    (window as unknown as { __seen: typeof seen }).__seen = seen;
    new MutationObserver(() => {
      const number = document.querySelector("#teleprompter-countdown")?.textContent ?? "";
      const text = document.querySelector("#teleprompter-text");
      if (!number || !text || seen.at(-1)?.number === number) return;
      seen.push({ number, top: new DOMMatrix(getComputedStyle(text).transform).f });
    }).observe(document.body, { childList: true, subtree: true, characterData: true });
  });
  await at(page, "play").click();
  const counted = () =>
    page.evaluate(
      () => (window as unknown as { __seen: { number: string; top: number }[] }).__seen,
    );
  await expect.poll(async () => (await counted()).length, { timeout: 10_000 }).toBeGreaterThan(0);
  await expect(at(page, "countdown")).toHaveCount(0, { timeout: 10_000 });
  await playing(page, true);
  const seen = await counted();
  // It starts at 3 and only goes down. The clock counts, not the frames, so a browser that stands still
  // for a second leaves a number out and is not late.
  const numbers = seen.map((one) => Number(one.number));
  expect(numbers[0]).toBe(3);
  expect(numbers).toEqual([3, 2, 1].filter((number) => numbers.includes(number)));
  for (const { top } of seen) expect(top).toBeCloseTo(before, 0);
  await playing(page, true);
  // Measured by the page's own clock between two frames: 4 words a second of 120 in the whole text.
  const measured = await at(page, "text").evaluate(async (text: HTMLElement) => {
    const now = () => new DOMMatrix(getComputedStyle(text).transform).f;
    const frame = () => new Promise<number>((resolve) => requestAnimationFrame(resolve));
    await frame();
    const [from, start] = [now(), performance.now()];
    while (performance.now() - start < 2500) await frame();
    const [to, end] = [now(), performance.now()];
    return { share: (from - to) / text.offsetHeight, seconds: (end - start) / 1000 };
  });
  const wordsRead = measured.share * 120;
  expect(wordsRead / measured.seconds).toBeGreaterThan(3.2);
  expect(wordsRead / measured.seconds).toBeLessThan(4.8);

  await page.keyboard.press("Space");
  await playing(page, false);
  const stopped = await height(page);
  await page.waitForTimeout(400);
  expect(await height(page)).toBe(stopped);
  expect(errors).toEqual([]);
  expect(await violations()).toEqual([]);
});

test("the keys of a keyboard and of a remote move through the script", async ({ page }) => {
  await openTool(page, PATH);
  await at(page, "script").fill(WORDS);
  await at(page, "wait").selectOption("0");
  await page.locator("#teleprompter-stage").focus();
  const start = await height(page);
  await page.keyboard.press("PageDown");
  await expect(at(page, "left")).toContainText("0:51 left");
  expect(await height(page)).toBeLessThan(start);
  await page.keyboard.press("PageUp");
  await expect(at(page, "left")).toContainText("0:56 left");
  await page.keyboard.press("ArrowUp");
  await expect(at(page, "speed")).toHaveValue("135");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await expect(at(page, "speed")).toHaveValue("125");
  await page.keyboard.press("Space");
  await playing(page, true);
  await page.keyboard.press("Space");
  await playing(page, false);
  // A press on the text does the same.
  await at(page, "view").click();
  await playing(page, true);
});

test("mirrors the text for the glass, and keeps script and settings until they are deleted", async ({
  page,
}) => {
  await openTool(page, PATH);
  expect(await page.evaluate((key) => window.localStorage.getItem(key), KEY)).toBeNull();
  await at(page, "script").fill("One two three");
  await at(page, "mirror").click();
  await at(page, "size").selectOption("96");
  await page.reload();
  await expect(at(page, "script")).toHaveValue("One two three");
  await expect(at(page, "size")).toHaveValue("96");
  await expect(at(page, "view")).toHaveCSS("transform", "matrix(-1, 0, 0, 1, 0, 0)");
  await page.getByRole("button", { name: "Delete the script and settings" }).click();
  await expect(at(page, "script")).toHaveValue("");
  await expect(at(page, "view")).toHaveCSS("transform", "none");
  expect(await page.evaluate((key) => window.localStorage.getItem(key), KEY)).toBeNull();
});

test("opens a Word file and a text file, and says why another file is refused", async ({
  page,
}) => {
  await openTool(page, PATH);
  const document = zipSync({
    "[Content_Types].xml": strToU8(
      '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
    ),
    "_rels/.rels": strToU8(
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="r1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
    ),
    "word/document.xml": strToU8(
      '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Good evening.</w:t></w:r></w:p><w:p><w:r><w:t>नमस्ते दोस्तों</w:t></w:r></w:p></w:body></w:document>',
    ),
  });
  const file = (name: string, buffer: Buffer) => ({
    name,
    mimeType: "application/octet-stream",
    buffer,
  });
  await at(page, "file").setInputFiles(file("talk.docx", Buffer.from(document)));
  await expect(at(page, "script")).toHaveValue("Good evening.\nनमस्ते दोस्तों", { timeout: 30_000 });
  await at(page, "file").setInputFiles(file("talk.txt", Buffer.from("Plain words")));
  await expect(at(page, "script")).toHaveValue("Plain words");
  await at(page, "file").setInputFiles(file("broken.docx", Buffer.from("not a document")));
  await expect(page.getByText(MESSAGES.notText)).toBeVisible();
  await expect(at(page, "script")).toHaveValue("Plain words");
});

test("may keep the screen on, and does so only while the text moves", async ({ page, request }) => {
  const policy = (await request.get(PATH)).headers()["permissions-policy"];
  expect(policy).toBe(grantedPolicy("screen-wake-lock"));
  // A stand-in lock: a headless browser may have no screen to keep on.
  await page.addInitScript(() => {
    const log: string[] = [];
    (window as unknown as { __locks: string[] }).__locks = log;
    Object.defineProperty(navigator, "wakeLock", {
      configurable: true,
      value: {
        request: async (type: string) => {
          log.push(`request ${type}`);
          return Object.assign(new EventTarget(), {
            released: false,
            release: async () => void log.push("release"),
          });
        },
      },
    });
  });
  const locks = () => page.evaluate(() => (window as unknown as { __locks: string[] }).__locks);
  await openTool(page, PATH);
  await at(page, "script").fill(WORDS);
  expect(await locks()).toEqual([]);
  await at(page, "play").click();
  await expect.poll(locks).toEqual(["request screen"]);
  await at(page, "play").click();
  await expect.poll(locks).toEqual(["request screen", "release"]);
});

for (const theme of ["light", "dark"] as const) {
  test(`axe finds no violations with a script, ${theme} theme`, async ({ page }) => {
    await useTheme(page, theme);
    await openTool(page, PATH);
    await at(page, "script").fill(WORDS);
    await expect(at(page, "left")).toContainText("120 words");
    await expectNoAxeViolations(page);
  });
}

test("structured data and Quick facts are the manifest's", async ({ page }) => {
  await openTool(page, PATH);
  await expectStructuredData(page, manifest, PATH);
  await expectQuickFacts(page, manifest);
});
