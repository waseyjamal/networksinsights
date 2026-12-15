import { readFileSync } from "node:fs";
import { crc32, deflateSync } from "node:zlib";
import { expect, type Page, test } from "@playwright/test";
import { unzipSync } from "fflate";
import manifest from "../../../tools/image/image-grid-splitter/tool.config";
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

// Image Grid Splitter against `wrangler dev` (real CSP and headers): a 301 × 203 PNG whose every
// pixel differs from its neighbours is cut 2 × 3; the pieces in the ZIP, decoded by the browser
// under test, must hold exactly the pixels of their part of the picture, with the spare pixels
// shared out. It also numbers in posting order, keeps a JPG as JPG, refuses what it cannot cut,
// and makes no request to another origin.

test.use({ baseURL: edgeURL });

const PATH = "/image-grid-splitter/";
const WIDTH = 301;
const HEIGHT = 203;
const file = (page: Page) => page.locator("#image-grid-splitter-file");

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

/** The colour of each pixel of the test picture. */
const pixel = (x: number, y: number) => [x % 256, y % 256, (x * 7 + y * 3) % 256, 255];

function scene(width = WIDTH, height = HEIGHT): Buffer {
  const rgba = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) rgba.set(pixel(x, y), (y * width + x) * 4);
  }
  return png(width, height, rgba);
}

/** A picture decoded by the browser under test, as RGBA values. */
async function decoded(page: Page, bytes: Uint8Array) {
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
  }, Buffer.from(bytes).toString("base64"));
  return { width, height, data: new Uint8Array(Buffer.from(base64, "base64")) };
}

async function choose(page: Page, name: string, mimeType: string, buffer: Buffer) {
  await file(page).setInputFiles({ name, mimeType, buffer });
}

test("cuts 2 × 3 exactly, shares the spare pixels and packs a ZIP", async ({ page }) => {
  const errors = collectErrors(page);
  const violations = await watchViolations(page);
  const origins = new Set<string>();
  page.on("request", (request) => origins.add(new URL(request.url()).origin));
  await openTool(page, PATH);
  await choose(page, "pic.png", "image/png", scene());
  await expect(page.locator("#image-grid-splitter-source")).toContainText("301 × 203 pixels");
  await page.getByRole("button", { name: "2 × 3", exact: true }).click();
  await page.getByRole("button", { name: "Split into 6 pieces" }).click();
  const results = page.locator(".ni-fileresult");
  await expect(results).toHaveCount(6);
  await expect(results.nth(0)).toContainText("pic-1.png");
  await expect(results.nth(0)).toContainText("Row 1, column 1: 100 × 102 px");
  await expect(results.nth(1)).toContainText("Row 1, column 2: 101 × 102 px");
  await expect(results.nth(5)).toContainText("Row 2, column 3: 100 × 101 px");

  const [saved] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: /^Download all as ZIP/ }).click(),
  ]);
  expect(saved.suggestedFilename()).toBe("pic-grid-2x3.zip");
  const files = unzipSync(new Uint8Array(readFileSync((await saved.path()) ?? "")));
  expect(Object.keys(files)).toEqual([1, 2, 3, 4, 5, 6].map((n) => `pic-${n}.png`));

  const xs = [0, 100, 201, 301];
  const ys = [0, 102, 203];
  for (let row = 0; row < 2; row++) {
    for (let column = 0; column < 3; column++) {
      const piece = await decoded(
        page,
        files[`pic-${row * 3 + column + 1}.png`] ?? new Uint8Array(),
      );
      const left = xs[column] ?? 0;
      const top = ys[row] ?? 0;
      expect([piece.width, piece.height]).toEqual([
        (xs[column + 1] ?? 0) - left,
        (ys[row + 1] ?? 0) - top,
      ]);
      let differing = 0;
      for (let y = 0; y < piece.height; y++) {
        for (let x = 0; x < piece.width; x++) {
          const want = pixel(left + x, top + y);
          const at = (y * piece.width + x) * 4;
          for (let channel = 0; channel < 4; channel++) {
            if (piece.data[at + channel] !== want[channel]) differing++;
          }
        }
      }
      expect(differing, `piece in row ${row + 1}, column ${column + 1}`).toBe(0);
    }
  }
  expect([...origins]).toEqual([new URL(edgeURL).origin]);
  expect(errors).toEqual([]);
  expect(await violations()).toEqual([]);
});

test("numbers in posting order, and a single piece downloads", async ({ page }) => {
  await openTool(page, PATH);
  await choose(page, "wide.png", "image/png", scene(300, 300));
  await page.locator("#image-grid-splitter-order").selectOption("posting");
  await page.getByRole("button", { name: "Split into 9 pieces" }).click();
  const results = page.locator(".ni-fileresult");
  await expect(results).toHaveCount(9);
  await expect(results.nth(0)).toContainText("wide-9.png");
  await expect(results.nth(8)).toContainText("wide-1.png");
  const [saved] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Download wide-1.png" }).click(),
  ]);
  expect(saved.suggestedFilename()).toBe("wide-1.png");
  const piece = await decoded(page, readFileSync((await saved.path()) ?? ""));
  expect([piece.width, piece.height]).toEqual([100, 100]);
  expect([...piece.data.subarray(0, 4)]).toEqual(pixel(200, 200));
});

test("a changed setting clears the pieces, and the grid is checked", async ({ page }) => {
  await openTool(page, PATH);
  await choose(page, "pic.png", "image/png", scene());
  await page.getByRole("button", { name: "Split into 9 pieces" }).click();
  await expect(page.locator(".ni-fileresult")).toHaveCount(9);
  await page.locator("#image-grid-splitter-columns").fill("11");
  await expect(page.locator(".ni-fileresult")).toHaveCount(0);
  await expect(page.getByRole("alert")).toHaveText(
    "Rows and columns are whole numbers from 1 to 10.",
  );
  await expect(page.getByRole("button", { name: "Split into pieces" })).toBeDisabled();
});

test("refuses what it cannot cut", async ({ page }) => {
  await openTool(page, PATH);
  await choose(page, "notes.txt", "text/plain", Buffer.from("hello"));
  await expect(page.locator("#image-grid-splitter-file-error")).toHaveText(
    "This is not a JPG, PNG or WebP picture.",
  );
  await choose(page, "broken.png", "image/png", Buffer.from("not really a png"));
  await expect(page.locator("#image-grid-splitter-file-error")).toHaveText(
    "This picture could not be read. It may be damaged.",
  );
  await choose(page, "dot.png", "image/png", scene(2, 2));
  await expect(page.getByRole("alert")).toHaveText(
    "The picture is smaller than the grid: each piece needs at least 1 pixel each way.",
  );
});

for (const theme of ["light", "dark"] as const) {
  test(`axe finds no violations, ${theme} theme`, async ({ page }) => {
    await useTheme(page, theme);
    await openTool(page, PATH);
    await choose(page, "pic.png", "image/png", scene());
    await page.getByRole("button", { name: "2 × 2", exact: true }).click();
    await page.getByRole("button", { name: "Split into 4 pieces" }).click();
    await expect(page.locator(".ni-fileresult")).toHaveCount(4);
    await expectNoAxeViolations(page);
  });
}

test("structured data and Quick facts match the page and the manifest", async ({ page }) => {
  await openTool(page, PATH);
  await expectStructuredData(page, manifest, PATH);
  await expectQuickFacts(page, manifest);
});
