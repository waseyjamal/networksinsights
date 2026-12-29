import { readFileSync } from "node:fs";
import { crc32, deflateSync } from "node:zlib";
import { DOWNLOAD_MESSAGES } from "@networksinsights/tool-sdk/model-download";
import { expect, type Page, test } from "@playwright/test";
import {
  ENGINE,
  formatSize,
  GROW,
  MESSAGES,
  MODEL,
  modelBytes,
} from "../../../tools/image/object-remover/logic";
import manifest from "../../../tools/image/object-remover/tool.config";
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

// Object Remover against `wrangler dev` (real CSP and headers), with the real MI-GAN model in every
// browser. The picture is drawn here: a 640 × 480 colour gradient with a dark 60 × 60 square on it.
// The box marks the square with 2 pixels to spare, the page widens it by 4, and the model fills it.
// The limits are those of ADR 0084, set before the first browser run from the same model and the
// same picture under Node (mean 1.50 levels from the true gradient, at most 7):
// - every pixel outside the widened box is exactly as it was;
// - inside it, the mean difference from the true gradient is at most 3 levels, and none is over 24.
const MAX_MEAN_LEVELS = 3;
const MAX_LEVELS = 24;

test.use({ baseURL: edgeURL });
test.setTimeout(300_000);

const PATH = "/object-remover/";
const DONE = { timeout: 180_000 };
const WIDTH = 640;
const HEIGHT = 480;
/** The dark square: left, top, size. */
const SQUARE = { x: 300, y: 200, size: 60 } as const;
/** The box typed over it, 2 pixels larger on every side. */
const BOX = { left: 298, top: 198, width: 64, height: 64 } as const;

const file = (page: Page) => page.locator("#object-remover-file");
const run = (page: Page) => page.locator("#object-remover-run");
const marks = (page: Page) => page.locator("#object-remover-marks");

interface Rect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** The scene's RGBA pixels: the gradient, with the dark square over it unless `square` is null. */
function scene(width: number, height: number, square: typeof SQUARE | null): Uint8Array {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      const dark =
        square !== null &&
        x >= square.x &&
        x < square.x + square.size &&
        y >= square.y &&
        y < square.y + square.size;
      data[i] = dark ? 10 : Math.round(40 + (160 * x) / width);
      data[i + 1] = dark ? 10 : Math.round(60 + (120 * y) / height);
      data[i + 2] = dark ? 10 : 150;
      data[i + 3] = 255;
    }
  }
  return data;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, crc]);
}

/** An 8-bit RGBA PNG of the pixels, with no colour profile, written here. */
function png(width: number, height: number, rgba: Uint8Array): Buffer {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 6, 0, 0, 0], 8);
  const rows = Buffer.alloc(height * (1 + width * 4));
  for (let y = 0; y < height; y++) {
    rows.set(rgba.subarray(y * width * 4, (y + 1) * width * 4), y * (1 + width * 4) + 1);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk("IHDR", header),
    pngChunk("IDAT", deflateSync(rows)),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

const scenePng = (width = WIDTH, height = HEIGHT, square: typeof SQUARE | null = SQUARE) => ({
  name: "scene.png",
  mimeType: "image/png",
  buffer: png(width, height, scene(width, height, square)),
});

/** The pixels the browser under test decodes from a file. */
async function decoded(page: Page, bytes: Buffer) {
  const { width, height, base64 } = await page.evaluate(async (text) => {
    const data = Uint8Array.from(atob(text), (char) => char.charCodeAt(0));
    const bitmap = await createImageBitmap(new Blob([data]));
    const canvas = document.createElement("canvas");
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    context?.drawImage(bitmap, 0, 0);
    const values = context?.getImageData(0, 0, bitmap.width, bitmap.height).data ?? [];
    let binary = "";
    for (const value of values) binary += String.fromCharCode(value);
    return { width: bitmap.width, height: bitmap.height, base64: btoa(binary) };
  }, bytes.toString("base64"));
  return { width, height, data: new Uint8Array(Buffer.from(base64, "base64")) };
}

async function download(page: Page, name: string): Promise<Buffer> {
  const [saved] = await Promise.all([
    page.waitForEvent("download"),
    page.locator("#object-remover-download").click(),
  ]);
  expect(saved.suggestedFilename()).toBe(name);
  return readFileSync((await saved.path()) ?? "");
}

/**
 * The result decoded by the browser under test and compared with the scene: how many values
 * outside `changed` differ from the picture that was sent, and inside `filled`, how far the result
 * is from the true gradient.
 */
async function measure(page: Page, result: Buffer, changed: Rect, filled: Rect) {
  const got = await decoded(page, result);
  const sent = scene(WIDTH, HEIGHT, SQUARE);
  const truth = scene(WIDTH, HEIGHT, null);
  const inside = (rect: Rect, x: number, y: number) =>
    x >= rect.left && x < rect.right && y >= rect.top && y < rect.bottom;
  let outside = 0;
  let sum = 0;
  let count = 0;
  let max = 0;
  for (let y = 0; y < HEIGHT; y++) {
    for (let x = 0; x < WIDTH; x++) {
      const i = (y * WIDTH + x) * 4;
      if (!inside(changed, x, y)) {
        for (let c = 0; c < 4; c++) if (got.data[i + c] !== sent[i + c]) outside++;
        continue;
      }
      if (!inside(filled, x, y)) continue;
      for (let c = 0; c < 3; c++) {
        const d = Math.abs((got.data[i + c] ?? 0) - (truth[i + c] ?? 0));
        sum += d;
        count++;
        max = Math.max(max, d);
      }
    }
  }
  return { width: got.width, height: got.height, outside, mean: count ? sum / count : 0, max };
}

/** The box as the page fills it: widened by GROW pixels on every side, cut to the picture. */
const widened = (box: { left: number; top: number; width: number; height: number }): Rect => ({
  left: Math.max(0, box.left - GROW),
  top: Math.max(0, box.top - GROW),
  right: Math.min(WIDTH, box.left + box.width + GROW),
  bottom: Math.min(HEIGHT, box.top + box.height + GROW),
});
async function typeBox(
  page: Page,
  box: { left: number; top: number; width: number; height: number },
) {
  await page.locator("#object-remover-box-left").fill(String(box.left));
  await page.locator("#object-remover-box-top").fill(String(box.top));
  await page.locator("#object-remover-box-width").fill(String(box.width));
  await page.locator("#object-remover-box-height").fill(String(box.height));
  await page.getByRole("button", { name: "Add box" }).click();
}

async function openScene(page: Page) {
  await openTool(page, PATH);
  await file(page).setInputFiles(scenePng());
  await expect(page.locator("#object-remover-source")).toContainText("scene.png: 640 × 480 pixels");
}

function watchRequests(page: Page) {
  const paths: string[] = [];
  const foreign: string[] = [];
  page.context().on("request", (request) => {
    const url = new URL(request.url());
    if (url.origin === new URL(edgeURL).origin) paths.push(url.pathname);
    else if (url.protocol.startsWith("http")) foreign.push(request.url());
  });
  return { paths, foreign };
}

test("fills a box typed in pixels from the gradient around it, and changes no pixel outside it", async ({
  page,
}, testInfo) => {
  const errors = collectErrors(page);
  const violations = await watchViolations(page);
  const requests = watchRequests(page);
  await openScene(page);
  await expect(page.locator("#object-remover-notes")).toContainText(
    formatSize(modelBytes() + ENGINE.bytes),
  );
  await typeBox(page, BOX);
  await expect(marks(page)).toHaveText("1 mark.");
  await run(page).click();
  await expect(page.locator("#object-remover-result")).toHaveText(
    "1 removal, 640 × 480 pixels",
    DONE,
  );
  const png = await download(page, "scene-edited.png");
  const found = await measure(page, png, widened(BOX), widened(BOX));
  testInfo.annotations.push({
    type: "measured",
    description: `mean ${found.mean.toFixed(2)} levels, max ${found.max}, outside changed ${found.outside}`,
  });
  expect(found).toMatchObject({ width: WIDTH, height: HEIGHT, outside: 0 });
  expect(found.mean).toBeLessThanOrEqual(MAX_MEAN_LEVELS);
  expect(found.max).toBeLessThanOrEqual(MAX_LEVELS);

  await page.locator("#object-remover-output").selectOption("image/jpeg");
  const jpg = await download(page, "scene-edited.jpg");
  expect([...jpg.subarray(0, 3)]).toEqual([0xff, 0xd8, 0xff]);

  // The engine and both parts came from this site, each once, and nothing went anywhere else.
  for (const part of MODEL.parts)
    expect(requests.paths.filter((p) => p === part.url)).toHaveLength(1);
  expect(requests.paths).toContain(`${ENGINE.base}${ENGINE.wasm}`);
  expect(requests.foreign).toEqual([]);
  expect(errors).toEqual([]);
  expect(await violations()).toEqual([]);
});

test("paints with the brush, removes twice, and Undo brings back the picture before the last removal", async ({
  page,
}) => {
  await openScene(page);
  await page.locator("#object-remover-brush").selectOption("large");
  // A stroke across the middle of the square, left to right, at its centre line.
  // page.mouse does not scroll, so the picture's middle is put in view first.
  const surface = page.locator("#object-remover-picture");
  await surface.evaluate((element) => element.scrollIntoView({ block: "center" }));
  const area = await surface.boundingBox();
  if (!area) throw new Error("no picture");
  const at = (x: number, y: number) => ({
    x: area.x + (x / WIDTH) * area.width,
    y: area.y + (y / HEIGHT) * area.height,
  });
  const row = SQUARE.y + SQUARE.size / 2;
  const start = at(SQUARE.x + 10, row);
  const end = at(SQUARE.x + SQUARE.size - 10, row);
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(end.x, end.y, { steps: 8 });
  await page.mouse.up();
  await expect(marks(page)).toHaveText("1 mark.");
  await run(page).click();
  await expect(page.locator("#object-remover-result")).toHaveText(
    "1 removal, 640 × 480 pixels",
    DONE,
  );
  const first = await download(page, "scene-edited.png");
  // The large brush is 29 pixels round (6% of 480), widened by 4: everything more than 40 pixels
  // from the stroke is as it was, and the centre of the stroke is filled from the gradient.
  const reach = 40;
  const stroke: Rect = {
    left: SQUARE.x + 10 - reach,
    top: row - reach,
    right: SQUARE.x + SQUARE.size - 10 + reach,
    bottom: row + reach,
  };
  const centre: Rect = { left: SQUARE.x + 12, top: row - 2, right: SQUARE.x + 48, bottom: row + 2 };
  // The square is dark (10, 10, 10), far from the gradient: a mean within 24 levels means filled.
  const found = await measure(page, first, stroke, centre);
  expect(found.outside).toBe(0);
  expect(found.mean).toBeLessThanOrEqual(MAX_LEVELS);

  // A second removal on the result, then Undo: the picture is the first result again, exactly.
  await typeBox(page, { left: 40, top: 40, width: 40, height: 40 });
  await run(page).click();
  await expect(page.locator("#object-remover-result")).toHaveText(
    "2 removals, 640 × 480 pixels",
    DONE,
  );
  const second = await download(page, "scene-edited.png");
  expect(second.equals(first)).toBe(false);
  await page.locator("#object-remover-undo").click();
  await expect(page.locator("#object-remover-result")).toHaveText("1 removal, 640 × 480 pixels");
  const back = await download(page, "scene-edited.png");
  const pixels = async (bytes: Buffer) => Buffer.from((await decoded(page, bytes)).data);
  expect((await pixels(back)).equals(await pixels(first))).toBe(true);
  await page.locator("#object-remover-undo").click();
  await expect(page.locator("#object-remover-result")).toHaveCount(0);
  await expect(page.locator("#object-remover-undo")).toBeDisabled();
});

test("a lost connection says so, and the next try keeps the part that had arrived", async ({
  page,
}) => {
  await openScene(page);
  const [first, second] = MODEL.parts;
  const asked: string[] = [];
  page.on("request", (request) => asked.push(new URL(request.url()).pathname));
  const url = `**${second.url}`;
  await page.route(url, (route) => route.abort("connectionreset"));
  await typeBox(page, BOX);
  await run(page).click();
  await expect(page.locator("#object-remover-error")).toHaveText(DOWNLOAD_MESSAGES.lost, DONE);
  await page.unroute(url);
  await run(page).click();
  await expect(page.locator("#object-remover-result")).toHaveText(
    "1 removal, 640 × 480 pixels",
    DONE,
  );
  expect(asked.filter((path) => path === first.url)).toHaveLength(1);
  expect(asked.filter((path) => path === second.url)).toHaveLength(2);
});

test("a model part that does not match its hash is refused, and Remove then works", async ({
  page,
}) => {
  await openScene(page);
  const [, second] = MODEL.parts;
  const url = `**${second.url}`;
  // The right size, the wrong bytes.
  await page.route(url, (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/octet-stream",
      body: Buffer.alloc(second.bytes, 7),
    }),
  );
  await typeBox(page, BOX);
  await run(page).click();
  await expect(page.locator("#object-remover-error")).toHaveText(MESSAGES.modelFailed, DONE);
  await expect(page.locator("#object-remover-result")).toHaveCount(0);
  await page.unroute(url);
  await run(page).click();
  await expect(page.locator("#object-remover-result")).toHaveText(
    "1 removal, 640 × 480 pixels",
    DONE,
  );
});

test("Cancel stops the removal and keeps the picture and the marks; Retry then works", async ({
  page,
}) => {
  await openScene(page);
  await typeBox(page, BOX);
  await run(page).click();
  await expect(page.locator("#object-remover-stage")).toBeVisible();
  await page.locator("#object-remover-cancel").click();
  await expect(page.locator("#object-remover-stopped")).toBeVisible();
  await expect(run(page)).toHaveText("Retry");
  await expect(marks(page)).toHaveText("1 mark.");
  await expect(page.locator("#object-remover-result")).toHaveCount(0);
  await run(page).click();
  await expect(page.locator("#object-remover-result")).toHaveText(
    "1 removal, 640 × 480 pixels",
    DONE,
  );
  await expect(page.locator("#object-remover-stopped")).toHaveCount(0);
});

test("asks for a mark, refuses a box off the picture or over 90% of it, and a file that is not a picture", async ({
  page,
}) => {
  const errors = collectErrors(page);
  await openScene(page);
  await run(page).click();
  await expect(page.locator("#object-remover-error")).toHaveText(MESSAGES.nothingMarked);

  await typeBox(page, { left: 640, top: 0, width: 10, height: 10 });
  await expect(page.locator("#object-remover-box-error")).toHaveText(MESSAGES.badBox);
  await expect(marks(page)).toHaveText("Nothing marked yet.");

  // 608 × 480 is 95% of the picture: refused. 576 × 480 is exactly 90%: allowed.
  await typeBox(page, { left: 0, top: 0, width: 608, height: 480 });
  await expect(page.locator("#object-remover-box-error")).toHaveCount(0);
  await run(page).click();
  await expect(page.locator("#object-remover-error")).toHaveText(MESSAGES.tooMuchMarked);
  await page.getByRole("button", { name: "Clear marks" }).click();
  await expect(marks(page)).toHaveText("Nothing marked yet.");
  await expect(page.locator("#object-remover-error")).toHaveCount(0);

  await file(page).setInputFiles({
    name: "notes.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("not a picture"),
  });
  await expect(page.locator("#object-remover-file-error")).toHaveText(
    `notes.txt: ${MESSAGES.notImage}`,
  );
  await file(page).setInputFiles({
    name: "broken.png",
    mimeType: "image/png",
    buffer: Buffer.from("not a png at all"),
  });
  await expect(page.locator("#object-remover-file-error")).toHaveText(
    `broken.png: ${MESSAGES.unreadable}`,
  );
  // The picture that was open is still open.
  await expect(page.locator("#object-remover-source")).toContainText("scene.png");
  expect(errors).toEqual([]);
});

test("scales a picture with a side over 4,096 pixels down, and says so", async ({ page }) => {
  await openTool(page, PATH);
  await file(page).setInputFiles(scenePng(5000, 100, null));
  await expect(page.locator("#object-remover-source")).toContainText(
    "scene.png: 4,096 × 82 pixels",
  );
  await expect(page.locator("#object-remover-scaled")).toContainText(
    "This picture is 5,000 × 100 pixels.",
  );
});

for (const theme of ["light", "dark"] as const) {
  test(`axe finds no violations with a result, ${theme} theme`, async ({ page }) => {
    await useTheme(page, theme);
    await openScene(page);
    await typeBox(page, BOX);
    await run(page).click();
    await expect(page.locator("#object-remover-result")).toBeVisible(DONE);
    await expectNoAxeViolations(page);
  });
}

test("structured data and Quick facts match the page and the manifest", async ({ page }) => {
  await openTool(page, PATH);
  await expectStructuredData(page, manifest, PATH);
  await expectQuickFacts(page, manifest);
});
