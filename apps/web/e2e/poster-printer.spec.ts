import { readFileSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import manifest from "../../../tools/image/poster-printer/tool.config";
import { edgeURL } from "./edge";
import { collectErrors } from "./helpers";
import { type Box, pdfPlaces } from "./support/pdf-places";
import { makeTestJpg, makeTestPng, withExifOrientation } from "./support/test-image";
import { makeTestPdf, pdfPages } from "./support/test-pdf";
import {
  expectNoAxeViolations,
  expectQuickFacts,
  expectStructuredData,
  openTool,
  useTheme,
  watchViolations,
} from "./tool-page";

// Poster Printer against `wrangler dev` (real CSP and headers). The saved PDF is read back in Node:
// every sheet must show the same poster, moved by exactly the width of a sheet less its overlap.

test.use({ baseURL: edgeURL });

const PATH = "/poster-printer/";
const file = (page: Page) => page.locator("#poster-printer-file");
const facts = (page: Page) => page.locator("#poster-printer-facts");

async function save(page: Page) {
  const [saved] = await Promise.all([
    page.waitForEvent("download", { timeout: 30_000 }),
    page.getByRole("button", { name: "Download poster (PDF)" }).click(),
  ]);
  return { name: saved.suggestedFilename(), bytes: readFileSync((await saved.path()) ?? "") };
}

/** Compares a place to a twentieth of a millimetre. */
function expectBox(found: Box | undefined, box: Box) {
  for (const key of ["x", "y", "width", "height"] as const)
    expect(found?.[key], key).toBeCloseTo(box[key], 1);
}

test("lays a photo over sheets of A4 that overlap, and keeps the photo as it is", async ({
  page,
}) => {
  const errors = collectErrors(page);
  const violations = await watchViolations(page);
  await openTool(page, PATH);
  await expect(page.getByRole("button", { name: "Download poster (PDF)" })).toBeDisabled();
  const photo = await makeTestJpg(page, "beach.jpg", { width: 1500, height: 1000 });
  await file(page).setInputFiles(photo);
  await page.getByLabel("Turn the paper").selectOption("portrait");
  // Three sheets give 190 + 180 + 180 mm, and two thirds of that in height.
  await expect(facts(page)).toHaveText(
    "6 sheets, 3 across and 2 down. The poster is 55 × 36.7 cm (21.7 × 14.4 in).",
  );
  await expect(page.locator("#poster-printer-sharpness")).toContainText("69 dots per inch");
  await expect(page.getByRole("img", { name: /^The poster on 6 sheets/ })).toBeVisible();

  const { name, bytes } = await save(page);
  expect(name).toBe("beach-poster.pdf");
  expect(await pdfPages(bytes)).toHaveLength(7);
  // The JPG is in the file once, byte for byte.
  expect(bytes.includes(photo.buffer)).toBe(true);
  expect(bytes.length).toBeLessThan(photo.buffer.length + 30_000);
  const [map, ...sheets] = await pdfPlaces(bytes);
  expect(map?.texts.map(({ text }) => text).join(" ")).toContain("How the sheets join");
  expect(map?.texts.filter(({ text }) => /^[AB][123]$/.test(text))).toHaveLength(6);
  sheets.forEach((sheet, index) => {
    const [row, column] = [Math.floor(index / 3), index % 3];
    expectBox(sheet.images[0], {
      x: 10 - column * 180,
      y: 10 - row * 267,
      width: 550,
      height: 550 / 1.5,
    });
    expect(sheet.texts.map(({ text }) => text).join("")).toContain(
      `Sheet ${"AB"[row]}${column + 1}`,
    );
    // Every mark lies in the white edge, off the picture.
    for (const { x, y, width, height } of sheet.shapes.filter(
      (box) => box.width + box.height < 20,
    )) {
      const [across, down] = [x + width / 2, y + height / 2];
      const wide = Math.min(190, 550 - column * 180);
      const high = Math.min(277, 550 / 1.5 - row * 267);
      expect(across > 10.5 && across < 9.5 + wide && down > 10.5 && down < 9.5 + high).toBe(false);
    }
  });
  expect(errors).toEqual([]);
  expect(await violations()).toEqual([]);
});

test("turns a photo that was held upright, and makes a poster of an exact width", async ({
  page,
}) => {
  await openTool(page, PATH);
  const photo = await makeTestJpg(page, "tower.jpg", { width: 1200, height: 800 });
  await file(page).setInputFiles(withExifOrientation(photo, 6));
  await expect(page.locator("#poster-printer-source")).toHaveText("tower.jpg: 800 × 1200 pixels");
  await page.getByLabel("Size of the poster").selectOption("width");
  await page.getByLabel("Width", { exact: true }).fill("20");
  await page.getByLabel("In", { exact: true }).selectOption("in");
  await expect(facts(page)).toContainText("The poster is 50.8 × 76.2 cm (20 × 30 in).");
  await page.getByLabel(/^A first page/).uncheck();
  await page.getByLabel("Overlap to glue on (mm)").fill("0");
  await expect(page.locator("#poster-printer-sharpness")).toContainText("40 dots per inch");
  const [first] = await pdfPlaces((await save(page)).bytes);
  expectBox(first?.images[0], { x: 10, y: 10, width: 508, height: 762 });
});

test("enlarges a page of a PDF as drawing, turned as the PDF says", async ({ page }) => {
  await openTool(page, PATH);
  await file(page).setInputFiles(makeTestPdf("plan.pdf", 2, { size: [400, 300], rotate: 90 }));
  await expect(page.locator("#poster-printer-source")).toHaveText("plan.pdf: page 1 of 2", {
    timeout: 30_000,
  });
  await page.getByLabel("Page of the PDF").fill("2");
  await expect(page.locator("#poster-printer-source")).toHaveText("plan.pdf: page 2 of 2");
  await page.getByLabel("Turn the paper").selectOption("portrait");
  await page.getByLabel("Sheets side by side").fill("2");
  await expect(facts(page)).toContainText("4 sheets, 2 across and 2 down.");
  await expect(page.locator("#poster-printer-sharpness")).toContainText("stay sharp");
  const [, first, second] = await pdfPlaces((await save(page)).bytes);
  // The words begin half way across the turned page and a tenth of the way down: at 185 and 49.3 mm
  // of a poster 370 mm wide. Both sheets carry that strip.
  const start = (sheet: typeof first) => sheet?.texts.find(({ text }) => text.startsWith("Page"));
  expect(start(second)?.x).toBeCloseTo(10 - 180 + 185, 1);
  expect(start(second)?.y).toBeCloseTo(10 + (370 * (400 / 300)) / 10, 1);
  expect(start(first)?.x).toBeCloseTo(10 + 185, 1);
  expect(first?.images).toHaveLength(0);
});

test("explains files and sizes it cannot use", async ({ page }) => {
  await openTool(page, PATH);
  const notOpened = page.getByText("This file was not opened");
  await file(page).setInputFiles({
    name: "photo.jpg",
    mimeType: "image/jpeg",
    buffer: Buffer.from("not a picture"),
  });
  await expect(notOpened).toBeVisible();
  await expect(page.getByText("Choose a JPG, PNG or WebP picture, or a PDF.")).toBeVisible();
  await file(page).setInputFiles(makeTestPdf("locked.pdf", 1, { ownerPassword: "secret" }));
  await expect(page.getByText("protected with a password")).toBeVisible();
  await file(page).setInputFiles(await makeTestPng(page, "small.png", { width: 300, height: 300 }));
  await expect(notOpened).toBeHidden();
  await expect(page.locator("#poster-printer-sharpness")).toContainText("small for this size");
  await page.getByLabel("Sheets side by side").fill("15");
  await expect(page.locator("#poster-printer-problem")).toContainText("Up to 100 are possible");
  await expect(page.getByRole("button", { name: "Download poster (PDF)" })).toBeDisabled();
  await page.getByLabel("Sheets side by side").fill("1");
  // A square is as wide as one sheet and no higher when the sheet stands upright.
  await page.getByLabel("Turn the paper").selectOption("portrait");
  await expect(facts(page)).toContainText("1 sheet, 1 across and 1 down.");
});

for (const theme of ["light", "dark"] as const) {
  test(`axe finds no violations with a poster planned, ${theme} theme`, async ({ page }) => {
    await useTheme(page, theme);
    await openTool(page, PATH);
    await file(page).setInputFiles(
      await makeTestPng(page, "small.png", { width: 600, height: 400 }),
    );
    await expect(page.locator("#poster-printer-preview")).toBeVisible();
    await expectNoAxeViolations(page);
  });
}

test("structured data and Quick facts are the manifest's", async ({ page }) => {
  await openTool(page, PATH);
  await expectStructuredData(page, manifest, PATH);
  await expectQuickFacts(page, manifest);
});
