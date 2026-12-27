import { readFileSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import manifest from "../../../tools/image/duplicate-photo-finder/tool.config";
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

// Duplicate Photo Finder against `wrangler dev` (real CSP and headers): copies are found among
// drawn photos and a real HEIC file, the list is saved, and in a folder the browser lets the page
// change, copies move to "Duplicates" and back without a byte changing. That folder is the browser's
// private one (OPFS), which has the same handles as a real folder.

test.use({ baseURL: edgeURL });
test.setTimeout(180_000);

const PATH = "/duplicate-photo-finder/";
const groups = (page: Page) => page.getByRole("list", { name: /^Group \d+$/ });
const summary = (page: Page) => page.locator("#duplicate-summary");
type Drawing = { name: string; scene: "hill" | "sea"; width: number; quality: number };

/** Photos drawn in the browser under test, as JPG files. */
async function photos(page: Page, drawings: readonly Drawing[]) {
  const files = await page.evaluate(async (list) => {
    const out: { name: string; base64: string }[] = [];
    for (const { name, scene, width, quality } of list) {
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = (width * 3) / 4;
      const context = canvas.getContext("2d");
      if (!context) throw new Error("no 2d context");
      context.scale(width / 400, width / 400);
      const paint = (color: string, x: number, y: number, w: number, h: number) => {
        context.fillStyle = color;
        context.fillRect(x, y, w, h);
      };
      if (scene === "hill") {
        paint("#8ec5ff", 0, 0, 400, 300);
        paint("#2f7d32", 0, 180, 400, 120);
        paint("#ffe066", 300, 30, 50, 50);
        paint("#7a4a20", 90, 90, 40, 120);
      } else {
        paint("#f5b971", 0, 0, 400, 110);
        paint("#134e7a", 0, 110, 400, 190);
        paint("#f8fafc", 60, 200, 120, 20);
        paint("#111827", 250, 60, 30, 100);
      }
      out.push({ name, base64: canvas.toDataURL("image/jpeg", quality).split(",")[1] ?? "" });
    }
    return out;
  }, drawings);
  return files.map(({ name, base64 }) => ({
    name,
    mimeType: "image/jpeg",
    buffer: Buffer.from(base64, "base64"),
  }));
}
const ALBUM: readonly Drawing[] = [
  { name: "hill.jpg", scene: "hill", width: 1200, quality: 0.92 },
  { name: "hill (1).jpg", scene: "hill", width: 1200, quality: 0.92 },
  { name: "hill-small.jpg", scene: "hill", width: 500, quality: 0.7 },
  { name: "sea.jpg", scene: "sea", width: 1200, quality: 0.92 },
];

test("copies are found among the photos, HEIC included, and listed", async ({ page }) => {
  const errors = collectErrors(page);
  const violations = await watchViolations(page);
  await openTool(page, PATH);
  const heic = readFileSync(new URL("./fixtures/landscape.heic", import.meta.url));
  await page
    .locator("#duplicate-photos")
    .setInputFiles([
      ...(await photos(page, ALBUM)),
      { name: "phone.heic", mimeType: "image/heic", buffer: heic },
      { name: "phone (2).heic", mimeType: "image/heic", buffer: heic },
      { name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("no photo") },
      { name: "broken.jpg", mimeType: "image/jpeg", buffer: Buffer.from("not a photo") },
    ]);
  await expect(summary(page)).toContainText("Looked at 6 photos: 2 groups", { timeout: 60_000 });
  await expect(summary(page)).toContainText("3 photos can go");
  await expect(page.getByText("broken.jpg: could not be read")).toBeVisible();
  await expect(groups(page)).toHaveCount(2);
  const hill = groups(page).filter({ hasText: "hill-small.jpg" }).getByRole("listitem");
  await expect(hill).toHaveCount(3);
  await expect(hill.nth(0)).toContainText("hill.jpg");
  await expect(hill.nth(1)).toContainText("the same file");
  await expect(hill.nth(2)).toContainText("500 × 375 pixels");

  // The last one that stays cannot be ticked.
  await expect(page.getByLabel("Can go: hill.jpg")).toBeDisabled();
  await page.getByLabel("Can go: hill-small.jpg").uncheck();
  await expect(page.getByLabel("Can go: hill.jpg")).toBeEnabled();
  const [saved] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Save the list (CSV)" }).click(),
  ]);
  expect(saved.suggestedFilename()).toBe("photos-duplicates.csv");
  const list = readFileSync((await saved.path()) ?? "", "utf8");
  expect(list).toMatch(/copy,hill \(1\)\.jpg,1200,900,\d+,yes/);
  expect(list).toMatch(/keep,hill-small\.jpg,500,375,\d+,no/);
  // Photos that were only handed over cannot be moved.
  await expect(page.getByRole("button", { name: /^Move/ })).toHaveCount(0);
  expect(await violations()).toEqual([]);
  expect(errors).toEqual([]);
});

/** Every file below the folder of the test, with its size and a sum of its bytes. */
const inside = (page: Page) =>
  page.evaluate(async () => {
    const out: string[] = [];
    const visit = async (folder: FileSystemDirectoryHandle, prefix: string) => {
      const entries = (
        folder as unknown as {
          values(): AsyncIterable<FileSystemDirectoryHandle | FileSystemFileHandle>;
        }
      ).values();
      for await (const entry of entries) {
        if (entry.kind === "directory")
          await visit(entry as FileSystemDirectoryHandle, `${prefix}${entry.name}/`);
        else {
          const file = await (entry as FileSystemFileHandle).getFile();
          const bytes = new Uint8Array(await file.arrayBuffer());
          const sum = bytes.reduce((total, byte) => (total * 31 + byte) % 1_000_003, 7);
          out.push(`${prefix}${entry.name} ${bytes.length} ${sum}`);
        }
      }
    };
    await visit(await (await navigator.storage.getDirectory()).getDirectoryHandle("Album"), "");
    return out.sort();
  });

test("copies move to a folder of their own and back", async ({ page, browserName }) => {
  test.skip(browserName !== "chromium", "only Chrome and Edge let a page change a folder");
  await openTool(page, PATH);
  const files = await photos(page, ALBUM);
  await page.evaluate(
    async (list) => {
      const root = await navigator.storage.getDirectory();
      const album = await root.getDirectoryHandle("Album", { create: true });
      const year = await album.getDirectoryHandle("2023", { create: true });
      for (const { name, base64 } of list) {
        const folder = name === "hill-small.jpg" ? year : album;
        const writer = await (await folder.getFileHandle(name, { create: true })).createWritable();
        await writer.write(Uint8Array.from(atob(base64), (letter) => letter.charCodeAt(0)));
        await writer.close();
      }
      Object.assign(window, { showDirectoryPicker: async () => album });
    },
    files.map(({ name, buffer }) => ({ name, base64: buffer.toString("base64") })),
  );
  const before = await inside(page);
  expect(before).toHaveLength(4);

  await page.getByRole("button", { name: "Choose a folder" }).click();
  await expect(summary(page)).toContainText("Looked at 4 photos: 1 group", { timeout: 60_000 });
  await page.getByRole("button", { name: "Move 2 photos to a “Duplicates” folder" }).click();
  await expect(page.getByText("Moved 2 photos to Album/Duplicates.")).toBeVisible();
  const moved = await inside(page);
  expect(moved.map((line) => line.replace(/ \d+ \d+$/, ""))).toEqual([
    "Duplicates/2023/hill-small.jpg",
    "Duplicates/hill (1).jpg",
    "hill.jpg",
    "sea.jpg",
  ]);
  expect(moved.map((line) => line.replace("Duplicates/", "")).sort()).toEqual(before);
  await expect(summary(page)).toContainText("Looked at 2 photos: no two are alike");

  await page.getByRole("button", { name: "Undo the move" }).click();
  await expect(page.getByText("Put 2 photos back.")).toBeVisible();
  expect(await inside(page)).toEqual(before);
  await expect(summary(page)).toContainText("Looked at 4 photos: 1 group");
});

for (const theme of ["light", "dark"] as const) {
  test(`the page has no accessibility violation in the ${theme} theme`, async ({ page }) => {
    await useTheme(page, theme);
    await openTool(page, PATH);
    await page.locator("#duplicate-photos").setInputFiles(await photos(page, ALBUM));
    await expect(groups(page)).toHaveCount(1, { timeout: 60_000 });
    await expectNoAxeViolations(page);
  });
}

test("structured data and Quick facts match the page and the manifest", async ({ page }) => {
  await openTool(page, PATH);
  await expectStructuredData(page, manifest, PATH);
  await expectQuickFacts(page, manifest);
});
