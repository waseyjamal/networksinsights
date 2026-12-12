import { readFileSync } from "node:fs";
import { expect, type Page, type Route, test } from "@playwright/test";
import { ENGINE, MESSAGES, MODEL } from "../../../tools/video-audio/subtitle-generator/logic";
import manifest from "../../../tools/video-audio/subtitle-generator/tool.config";
import { edgeURL } from "./edge";
import { collectErrors } from "./helpers";
import { browserCodecs, sineWav } from "./media";
import {
  expectNoAxeViolations,
  expectQuickFacts,
  expectStructuredData,
  openTool,
  useTheme,
  watchViolations,
} from "./tool-page";

// Auto Subtitle Generator against `wrangler dev` (real CSP and headers). Nothing of the model loads
// before the button is pressed; then the worker fetches Whisper tiny from /models/ (the same files
// as Speech to Text), checks every hash, and makes subtitles with timestamps from real speech: the
// public-domain LibriVox reading of the Gettysburg Address (e2e/fixtures/README.md), as WAV and as
// a WebM video. Every wait is for a state the page shows (data-state on the workspace).
//
// The expected words are ones Whisper tiny gives for these clips; each is checked without regard to
// case. The subtitle files are parsed back and checked line by line: numbered, in time order, never
// overlapping, inside the clip, and at most two lines of 42 characters.

test.use({ baseURL: edgeURL });
test.setTimeout(300_000);

const PATH = "/subtitle-generator/";
const DONE = { timeout: 240_000 };
const fixture = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url));
const wav = (name: string, buffer: Buffer) => ({ name, mimeType: "audio/wav", buffer });
const SHORT = () => wav("gettysburg.wav", fixture("speech-13s.wav"));
const LONG = () => wav("gettysburg-70s.wav", fixture("speech-70s.wav"));
const VIDEO = () => ({
  name: "gettysburg.webm",
  mimeType: "video/webm",
  buffer: fixture("speech-13s-vp9-opus.webm"),
});

const workspace = (page: Page) => page.locator("#subtitle-generator-workspace");
const input = (page: Page) => page.locator("#subtitle-generator-file");
const start = (page: Page) => page.locator("#subtitle-generator-start");
const cues = (page: Page) => page.locator("#subtitle-generator-cues textarea");
const MODEL_URLS = [
  MODEL.encoder.url,
  ...MODEL.decoderParts.map((part) => part.url),
  MODEL.vocab.url,
];

function watchRequests(page: Page) {
  const paths: string[] = [];
  const foreign: string[] = [];
  page.context().on("request", (request) => {
    const url = new URL(request.url());
    if (url.origin === new URL(edgeURL).origin) paths.push(url.pathname);
    else if (url.protocol.startsWith("http")) foreign.push(request.url());
  });
  return { paths, foreign, models: () => paths.filter((path) => path.startsWith("/models/")) };
}

async function choose(page: Page, file: ReturnType<typeof SHORT>) {
  await input(page).setInputFiles(file);
  await expect(workspace(page)).toHaveAttribute("data-state", "ready", { timeout: 60_000 });
}

async function allText(page: Page) {
  return (
    await cues(page).evaluateAll((nodes) => nodes.map((n) => (n as HTMLTextAreaElement).value))
  )
    .map((value) => value.replaceAll("\n", " "))
    .join(" ")
    .toLowerCase();
}

const expectWords = async (page: Page, words: readonly string[]) => {
  const text = await allText(page);
  for (const word of words) expect(text, `"${word}" in: ${text}`).toContain(word);
};

async function save(page: Page, format: "srt" | "vtt" | "txt") {
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.locator(`#subtitle-generator-save-${format}`).click(),
  ]);
  return {
    name: download.suggestedFilename(),
    text: readFileSync((await download.path()) ?? "", "utf8"),
  };
}

const seconds = (time: string) => {
  const [h, m, rest] = time.split(":");
  return Number(h) * 3600 + Number(m) * 60 + Number((rest ?? "").replace(",", "."));
};

/** An SRT file read back: every block numbered from 1, its times, its lines. */
function parseSrt(text: string) {
  expect(text).not.toMatch(/(?<!\r)\n/); // CRLF only
  const blocks = text.trimEnd().split("\r\n\r\n");
  return blocks.map((block, index) => {
    const [number, times, ...lines] = block.split("\r\n");
    expect(number).toBe(String(index + 1));
    const match = /^(\d\d:\d\d:\d\d,\d{3}) --> (\d\d:\d\d:\d\d,\d{3})$/.exec(times ?? "");
    expect(match, times).not.toBeNull();
    return { start: seconds(match?.[1] ?? ""), end: seconds(match?.[2] ?? ""), lines };
  });
}

function expectGoodCues(parsed: ReturnType<typeof parseSrt>, clipSeconds: number) {
  expect(parsed.length).toBeGreaterThan(0);
  for (const [index, cue] of parsed.entries()) {
    expect(cue.end).toBeGreaterThan(cue.start);
    expect(cue.end).toBeLessThanOrEqual(clipSeconds + 0.05);
    expect(cue.lines.length).toBeGreaterThan(0);
    expect(cue.lines.length).toBeLessThanOrEqual(2);
    for (const line of cue.lines) expect(line.length).toBeLessThanOrEqual(42);
    const previous = parsed[index - 1];
    if (previous) expect(cue.start).toBeGreaterThanOrEqual(previous.end);
  }
}

test("makes subtitles from a short English clip after the visitor asks for the model, from this site only", async ({
  page,
}) => {
  const errors = collectErrors(page);
  const violations = await watchViolations(page);
  const requests = watchRequests(page);
  await openTool(page, PATH);
  await expect(page.locator("#subtitle-generator-download")).toHaveText(
    "The model is 39.9 MB and downloads only when you press the button. The engine that runs it adds 13.6 MB unless your browser already has it. After that, your file stays on this device.",
  );

  await choose(page, SHORT());
  await expect(page.locator("#subtitle-generator-file-info")).toHaveText("gettysburg.wav: 0:13");
  await expect(start(page)).toHaveText("Download the model (39.9 MB) and make subtitles");
  expect(requests.models()).toEqual([]);

  await start(page).click();
  await expect(workspace(page)).toHaveAttribute("data-state", "done", DONE);
  const count = await cues(page).count();
  await expect(page.locator("#subtitle-generator-summary")).toHaveText(
    `gettysburg.wav: 0:13, ${count} subtitle ${count === 1 ? "line" : "lines"}. Correct any line, then download.`,
  );
  await expectWords(page, ["brought forth", "continent", "created equal"]);
  console.log(`subtitle-generator short: ${await allText(page)}`);

  const srt = await save(page, "srt");
  expect(srt.name).toBe("gettysburg.srt");
  const parsed = parseSrt(srt.text);
  expectGoodCues(parsed, 13.1);
  expect(parsed).toHaveLength(count);
  expect(
    parsed
      .map((cue) => cue.lines.join(" "))
      .join(" ")
      .toLowerCase(),
  ).toBe(await allText(page));

  const vtt = await save(page, "vtt");
  expect(vtt.name).toBe("gettysburg.vtt");
  expect(vtt.text.startsWith("WEBVTT\n\n")).toBe(true);
  expect(vtt.text.match(/ --> /g)).toHaveLength(count);

  const txt = await save(page, "txt");
  expect(txt.name).toBe("gettysburg-transcript.txt");
  expect(txt.text.toLowerCase()).toBe(`${await allText(page)}\n`);

  // An edited line is what the file holds; an emptied line leaves the file, and the rest renumber.
  await cues(page).first().fill("Four score <and> seven");
  if (count > 1) await cues(page).nth(1).fill("  ");
  const edited = parseSrt((await save(page, "srt")).text);
  expect(edited[0]?.lines).toEqual(["Four score <and> seven"]);
  expect(edited).toHaveLength(count > 1 ? count - 1 : 1);
  expect((await save(page, "vtt")).text).toContain("Four score &lt;and&gt; seven");
  await expectNoAxeViolations(page);

  // The model stays in the worker: the next file needs no download.
  await choose(page, SHORT());
  await expect(start(page)).toHaveText("Make subtitles");

  for (const url of MODEL_URLS) expect(requests.models()).toContain(url);
  expect(requests.paths).toContain(`${ENGINE.base}${ENGINE.wasm}`);
  expect(requests.paths.some((path) => /jsep|jspi|asyncify|webgpu/.test(path))).toBe(false);
  expect(requests.foreign).toEqual([]);
  expect(errors).toEqual([]);
  expect(await violations()).toEqual([]);
});

test("makes subtitles for 70 seconds, with words from every part and lines in time order", async ({
  page,
}) => {
  const errors = collectErrors(page);
  await openTool(page, PATH);
  await choose(page, LONG());
  await start(page).click();
  await expect(workspace(page)).toHaveAttribute("data-state", "done", DONE);
  console.log(`subtitle-generator 70 s: ${await allText(page)}`);
  await expectWords(page, ["brought forth", "created equal"]);
  await expectWords(page, ["resting place", "consecrate"]);
  await expectWords(page, ["never forget"]);
  const parsed = parseSrt((await save(page, "srt")).text);
  expectGoodCues(parsed, 70.1);
  // The speech runs to the end: the last line ends in the last ten seconds.
  expect(parsed.at(-1)?.end ?? 0).toBeGreaterThan(60);
  expect(errors).toEqual([]);
});

test("makes subtitles from a video's sound where the browser decodes it, and says so where not", async ({
  page,
}) => {
  await openTool(page, PATH);
  const can = await browserCodecs(page);
  await input(page).setInputFiles(VIDEO());
  if (can.decodeOpus) {
    await expect(workspace(page)).toHaveAttribute("data-state", "ready", { timeout: 60_000 });
    await expect(page.locator("#subtitle-generator-file-info")).toHaveText("gettysburg.webm: 0:13");
    await start(page).click();
    await expect(workspace(page)).toHaveAttribute("data-state", "done", DONE);
    await expectWords(page, ["brought forth", "created equal"]);
    expect((await save(page, "srt")).name).toBe("gettysburg.srt");
  } else {
    await expect(page.locator("#subtitle-generator-error")).toHaveText(MESSAGES.cannotDecode, {
      timeout: 60_000,
    });
  }
});

test("refuses a file over three minutes and a file that is not media, before any download", async ({
  page,
}) => {
  const requests = watchRequests(page);
  await openTool(page, PATH);
  await input(page).setInputFiles({
    name: "notes.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("text"),
  });
  await expect(page.locator("#subtitle-generator-error")).toHaveText(MESSAGES.notMedia);

  // 3 minutes and 1 second of a quiet tone, 8 kHz mono: 2.9 MB.
  await input(page).setInputFiles(wav("long.wav", sineWav(181, 8000, 1)));
  await expect(page.locator("#subtitle-generator-error")).toHaveText(MESSAGES.tooLong(181), {
    timeout: 60_000,
  });
  expect(requests.models()).toEqual([]);
});

/** Holds every request for the decoder's second part until released, and says when one came. */
async function holdPart(page: Page) {
  const held: Route[] = [];
  let arrived: () => void = () => {};
  const came = new Promise<void>((resolve) => {
    arrived = resolve;
  });
  await page.route(`**${MODEL.decoderParts[1].url}`, (route) => {
    held.push(route);
    arrived();
  });
  return {
    came,
    release: async () => {
      await page.unroute(`**${MODEL.decoderParts[1].url}`);
      for (const route of held) await route.abort().catch(() => {});
    },
  };
}

test("Cancel during the download keeps nothing, a part with the wrong bytes is refused, and Retry works", async ({
  page,
}) => {
  await openTool(page, PATH);
  await choose(page, SHORT());
  const part = await holdPart(page);
  await start(page).click();
  await part.came;
  await expect(page.locator("#subtitle-generator-stage")).toHaveText("Downloading the model");
  await page.locator("#subtitle-generator-cancel").click();
  await expect(workspace(page)).toHaveAttribute("data-state", "stopped");
  await expect(page.locator("#subtitle-generator-stopped")).toHaveText(
    "Nothing was kept. Press Retry to start again.",
  );
  await part.release();

  // The right size, the wrong bytes: refused, nothing kept.
  const url = `**${MODEL.decoderParts[0].url}`;
  await page.route(url, (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/octet-stream",
      body: Buffer.alloc(MODEL.decoderParts[0].bytes, 7),
    }),
  );
  await start(page).click();
  await expect(workspace(page)).toHaveAttribute("data-state", "error", DONE);
  await expect(page.locator("#subtitle-generator-error")).toHaveText(MESSAGES.modelFailed);
  await page.unroute(url);
  await page.locator("#subtitle-generator-retry").click();
  await expect(workspace(page)).toHaveAttribute("data-state", "done", DONE);
  await expectWords(page, ["brought forth", "created equal"]);
});

test("Cancel while listening stops the work and shows no subtitles", async ({ page }) => {
  await openTool(page, PATH);
  await choose(page, LONG());
  await start(page).click();
  await expect(page.locator("#subtitle-generator-stage")).toHaveText(
    /^Listening from 0:[1-9]\d of 1:10$/,
    DONE,
  );
  await page.locator("#subtitle-generator-cancel").click();
  await expect(workspace(page)).toHaveAttribute("data-state", "stopped");
  await expect(cues(page)).toHaveCount(0);
  await expect(start(page)).toHaveText("Retry");
});

for (const theme of ["light", "dark"] as const) {
  test(`axe finds no violations, ${theme} theme`, async ({ page }) => {
    await useTheme(page, theme);
    await openTool(page, PATH);
    await choose(page, SHORT());
    await expectNoAxeViolations(page);
    await input(page).setInputFiles({
      name: "notes.txt",
      mimeType: "text/plain",
      buffer: Buffer.from("text"),
    });
    await expect(page.locator("#subtitle-generator-error")).toBeVisible();
    await expectNoAxeViolations(page);
  });
}

test("structured data and Quick facts are the manifest's", async ({ page }) => {
  await openTool(page, PATH);
  await expectStructuredData(page, manifest, PATH);
  await expectQuickFacts(page, manifest);
});
