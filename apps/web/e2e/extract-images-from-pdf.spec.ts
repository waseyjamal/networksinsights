import { readFileSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import { unzipSync } from "fflate";
import {
  degrees,
  PDFDocument,
  PDFName,
  PDFRawStream,
} from "../../../tools/node_modules/pdf-lib/cjs/index.js";
import { MESSAGES } from "../../../tools/pdf/extract-images-from-pdf/logic";
import manifest from "../../../tools/pdf/extract-images-from-pdf/tool.config";
import { edgeURL } from "./edge";
import { collectErrors } from "./helpers";
import { lockPdf } from "./support/lock-pdf";
import { makeTestJpg } from "./support/test-image";
import { makeTestPdf } from "./support/test-pdf";
import {
  expectNoAxeViolations,
  expectQuickFacts,
  expectStructuredData,
  openTool,
  useTheme,
  watchViolations,
} from "./tool-page";

// Extract Images from PDF against `wrangler dev` (real CSP and headers). A two-page PDF is written
// at run time: a JPEG placed at an angle, which must come out byte for byte; a tiny raw RGB picture,
// which must come out as a PNG of the same pixels; and the JPEG again on page 2, which must be
// listed once.

test.use({ baseURL: edgeURL });

const PATH = "/extract-images-from-pdf/";
const ID = "#extract-images-from-pdf";
const input = (page: Page) => page.locator(`${ID}-file`);
const list = (page: Page) => page.getByRole("list", { name: "Pictures" }).locator("li");

async function picturePdf(photo: Buffer): Promise<Buffer> {
  const document = await PDFDocument.create();
  const image = await document.embedJpg(new Uint8Array(photo));
  const first = document.addPage([400, 400]);
  first.drawImage(image, { x: 100, y: 100, width: 150, height: 100, rotate: degrees(20) });
  const raw = document.context.register(
    PDFRawStream.of(
      document.context.obj({
        Type: "XObject",
        Subtype: "Image",
        Width: 2,
        Height: 2,
        BitsPerComponent: 8,
        ColorSpace: "DeviceRGB",
      }),
      Uint8Array.of(255, 0, 0, 0, 255, 0, 0, 0, 255, 9, 8, 7),
    ),
  );
  first.node.setXObject(PDFName.of("Raw"), raw);
  first.node.addContentStream(
    document.context.register(document.context.stream("q 40 0 0 40 20 20 cm /Raw Do Q")),
  );
  document.addPage([400, 400]).drawImage(image, { x: 0, y: 0, width: 400, height: 260 });
  return Buffer.from(await document.save());
}

async function save(page: Page, button: string) {
  const [file] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: button, exact: true }).click(),
  ]);
  return { name: file.suggestedFilename(), bytes: readFileSync((await file.path()) ?? "") };
}

test("takes out a photo byte for byte and other pictures as PNG", async ({ page }) => {
  const errors = collectErrors(page);
  const violations = await watchViolations(page);
  await openTool(page, PATH);
  const photo = (await makeTestJpg(page, "photo.jpg", { width: 300, height: 200 })).buffer;
  await input(page).setInputFiles({
    name: "brochure.pdf",
    mimeType: "application/pdf",
    buffer: await picturePdf(photo),
  });
  await expect(page.locator(`${ID}-summary`)).toContainText("2 pictures from brochure.pdf");
  await expect(list(page)).toHaveCount(2);
  await expect(list(page).nth(0)).toContainText("300 × 200, JPG, original");
  await expect(list(page).nth(0)).toContainText("page 1, used 2 times");
  await expect(list(page).nth(1)).toContainText("2 × 2, PNG");
  await expectNoAxeViolations(page);

  const one = await save(page, "Download brochure-page-1-image-1.jpg");
  expect(one.name).toBe("brochure-page-1-image-1.jpg");
  expect(one.bytes.equals(photo)).toBe(true);

  const all = await save(page, "Download all as ZIP");
  expect(all.name).toBe("brochure-images.zip");
  const files = unzipSync(new Uint8Array(all.bytes));
  expect(Object.keys(files)).toEqual([
    "brochure-page-1-image-1.jpg",
    "brochure-page-1-image-2.png",
  ]);
  // The browser reads the PNG back: four pixels, exactly the ones in the PDF.
  const pixels = await page.evaluate(
    async (bytes) => {
      const bitmap = await createImageBitmap(
        new Blob([new Uint8Array(bytes)], { type: "image/png" }),
      );
      const canvas = document.createElement("canvas");
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      const context = canvas.getContext("2d");
      context?.drawImage(bitmap, 0, 0);
      return [...(context?.getImageData(0, 0, bitmap.width, bitmap.height).data ?? [])];
    },
    [...(files["brochure-page-1-image-2.png"] ?? [])],
  );
  expect(pixels).toEqual([255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 9, 8, 7, 255]);

  await page.locator(`${ID}-tiny`).check();
  await expect(list(page)).toHaveCount(1);
  expect(errors).toEqual([]);
  expect(await violations()).toEqual([]);
});

test("says so when there are no pictures, and when a PDF cannot be read", async ({ page }) => {
  await openTool(page, PATH);
  const plain = await makeTestPdf("plain.pdf", 1);
  await input(page).setInputFiles(plain);
  await expect(page.locator(`${ID}-summary`)).toHaveText("No pictures in plain.pdf");
  await expect(page.getByText(MESSAGES.none)).toBeVisible();
  await input(page).setInputFiles({
    ...plain,
    name: "locked.pdf",
    buffer: await lockPdf(plain.buffer, "secret"),
  });
  await expect(page.getByText(MESSAGES.encrypted)).toBeVisible();
  await input(page).setInputFiles({ ...plain, buffer: Buffer.from("%PDF-1.7 not really") });
  await expect(page.getByText(MESSAGES.unreadable)).toBeVisible();
});

for (const theme of ["light", "dark"] as const) {
  test(`no accessibility problem in the ${theme} theme`, async ({ page }) => {
    await useTheme(page, theme);
    await openTool(page, PATH);
    await expectNoAxeViolations(page);
  });
}

test("structured data and Quick facts are the manifest's", async ({ page }) => {
  await openTool(page, PATH);
  await expectStructuredData(page, manifest, PATH);
  await expectQuickFacts(page, manifest);
});
