import { readFileSync, writeFileSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import { strFromU8, unzipSync } from "fflate";
import {
  degrees,
  PDFDocument,
  rgb,
  StandardFonts,
  setTextRenderingMode,
  TextRenderingMode,
} from "../../../tools/node_modules/pdf-lib/cjs/index.js";
import manifest from "../../../tools/pdf/pdf-to-powerpoint/tool.config";
import { edgeURL } from "./edge";
import { collectErrors } from "./helpers";
import { lockPdf } from "./support/lock-pdf";
import { makeTestPng } from "./support/test-image";
import { makeTestPdf } from "./support/test-pdf";
import {
  expectNoAxeViolations,
  expectQuickFacts,
  expectStructuredData,
  openTool,
  useTheme,
  watchViolations,
} from "./tool-page";

// PDF to PowerPoint against `wrangler dev` (real CSP and headers). The deck is made here with pdf-lib;
// the slides are read back from the .pptx: the words, colours, sizes and places of the text boxes, and
// the picture behind them, whose pixels must hold the shapes and none of the words.

test.use({ baseURL: edgeURL });
test.setTimeout(180_000);

const ID = "pdf-to-powerpoint";
const PATH = `/${ID}/`;
const LIMIT = manifest.limits?.maxInputBytes ?? 0;
const part = (page: Page, name: string) => page.locator(`#${ID}-${name}`);
const results = (page: Page) => page.getByRole("list", { name: "Presentation" }).locator("li");
const convert = (page: Page) => page.getByRole("button", { name: "Make the slides" });

/** Three slides: a coloured one with a title, a bar, bullets and turned text; a plain one; a photo. */
async function deck(page: Page) {
  const document = await PDFDocument.create();
  const plain = await document.embedFont(StandardFonts.Helvetica);
  const bold = await document.embedFont(StandardFonts.HelveticaBold);
  const one = document.addPage([720, 405]);
  one.drawRectangle({ x: 0, y: 0, width: 720, height: 405, color: rgb(0.1, 0.2, 0.5) });
  one.drawRectangle({ x: 400, y: 50, width: 60, height: 200, color: rgb(0.9, 0.6, 0.1) });
  one.drawText("Quarterly results", { x: 50, y: 320, size: 40, font: bold, color: rgb(1, 1, 1) });
  const sales = ["Sales grew", "Costs fell"];
  for (const [index, words] of sales.entries()) {
    const y = 240 - index * 28;
    one.drawText("\u2022", { x: 50, y, size: 20, font: plain, color: rgb(1, 1, 1) });
    one.drawText(words, { x: 72, y, size: 20, font: plain, color: rgb(1, 1, 1) });
  }
  one.drawText("Millions", {
    x: 390,
    y: 100,
    size: 12,
    font: plain,
    color: rgb(1, 0.8, 0),
    rotate: degrees(90),
  });
  const two = document.addPage([720, 405]);
  two.drawText("Thank you", { x: 260, y: 200, size: 36, font: plain });
  const three = document.addPage([720, 405]);
  const png = await makeTestPng(page, "photo.png", { width: 720, height: 405 });
  three.drawImage(await document.embedPng(png.buffer), { x: 0, y: 0, width: 720, height: 405 });
  // The hidden layer an OCR program puts over a scan.
  three.pushOperators(setTextRenderingMode(TextRenderingMode.Invisible));
  three.drawText("hidden words", { x: 100, y: 100, size: 20, font: plain });
  return {
    name: "deck.pdf",
    mimeType: "application/pdf",
    buffer: Buffer.from(await document.save()),
  };
}

async function download(page: Page, name: string) {
  await expect(results(page)).toHaveCount(1, { timeout: 90_000 });
  const [saved] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: `Download ${name}` }).click(),
  ]);
  expect(saved.suggestedFilename()).toBe(name);
  const bytes = readFileSync((await saved.path()) ?? "");
  const files = unzipSync(new Uint8Array(bytes));
  const slide = (number: number) => {
    const xml = strFromU8(files[`ppt/slides/slide${number}.xml`] ?? new Uint8Array(0));
    return xml
      .split("<p:sp>")
      .slice(1)
      .filter((shape) => shape.includes("txBox"));
  };
  return { files, slide };
}
const textOf = (shape: string) => [...shape.matchAll(/<a:t>([^<]*)<\/a:t>/g)].map((one) => one[1]);
const offOf = (shape: string) =>
  ["x", "y"].map(
    (side) => Number(new RegExp(`<a:off [^>]*${side}="(-?\\d+)"`).exec(shape)?.[1]) / 12700,
  );

/** The colours of a slide's picture at some points of the page. */
async function colorsAt(page: Page, bytes: Uint8Array, points: [number, number][]) {
  return page.evaluate(
    async ({ base64, points }) => {
      const data = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
      const bitmap = await createImageBitmap(new Blob([data]));
      const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
      const context = canvas.getContext("2d");
      if (!context) throw new Error("no 2d context");
      context.drawImage(bitmap, 0, 0);
      const scale = bitmap.width / 720;
      return points.map(([x, y]) => [
        ...context
          .getImageData(Math.round(x * scale), Math.round(y * scale), 1, 1)
          .data.slice(0, 3),
      ]);
    },
    { base64: Buffer.from(bytes).toString("base64"), points },
  );
}

test("makes slides with text to edit over a picture of the rest", async ({ page }) => {
  const errors = collectErrors(page);
  const violations = await watchViolations(page);
  await openTool(page, PATH);
  await part(page, "file").setInputFiles(await deck(page));
  await expect(part(page, "original")).toContainText("deck.pdf: 3 pages", { timeout: 60_000 });
  await convert(page).click();
  await expect(results(page).first()).toContainText("3 slides, 4 text boxes", { timeout: 90_000 });
  await expect(part(page, "scans")).toContainText("1 of the 3 slides has no text to edit");
  const { files, slide } = await download(page, "deck.pptx");
  expect(strFromU8(files["ppt/presentation.xml"] ?? new Uint8Array(0))).toContain(
    '<p:sldSz cx="9144000" cy="5143500"/>',
  );
  const [title = "", list = "", turned = ""] = slide(1);
  expect(textOf(title)).toEqual(["Quarterly results"]);
  expect(title).toContain('sz="4000" b="1"');
  expect(title).toContain('srgbClr val="FFFFFF"');
  expect(title).toContain('typeface="Arial"');
  // The baseline is 85 points from the top; Arial's letters rise 0.905 of their size above it.
  expect(offOf(title)[0]).toBeCloseTo(50, 0);
  expect(offOf(title)[1]).toBeCloseTo(85 - 0.905 * 40, 0);
  const all = [list, turned];
  const bullets = all.find((shape) => shape.includes("Sales")) ?? "";
  expect(textOf(bullets)).toEqual(["Sales grew", "Costs fell"]);
  expect(bullets.match(/<a:buChar char="•"\/>/g)).toHaveLength(2);
  const axis = all.find((shape) => shape.includes("Millions")) ?? "";
  expect(axis).toContain('rot="16200000"');
  expect(axis).toContain('srgbClr val="FFCC00"');

  // Behind the title there is only the blue ground; the orange bar is still there.
  const picture = files["ppt/media/page1.png"];
  if (!picture) throw new Error("no picture behind slide 1");
  const letters = Array.from({ length: 60 }, (_, index): [number, number] => [52 + index * 5, 72]);
  const [bar, ...ground] = await colorsAt(page, picture, [[430, 250], ...letters]);
  expect(bar).toEqual([230, 153, 26]);
  for (const color of ground)
    for (const [index, value] of [26, 51, 128].entries())
      expect(Math.abs((color?.[index] ?? 0) - value)).toBeLessThan(4);
  // A page with nothing but words needs no picture, and the scan's hidden words stay out.
  expect(Object.keys(files).filter((path) => path.includes("media/page2"))).toEqual([]);
  expect(slide(2).map(textOf)).toEqual([["Thank you"]]);
  expect(slide(3)).toEqual([]);
  expect(Object.keys(files).some((path) => path.includes("media/page3"))).toBe(true);
  expect(errors).toEqual([]);
  expect(await violations()).toEqual([]);
});

test("makes picture slides of the chosen pages", async ({ page }) => {
  await openTool(page, PATH);
  await part(page, "file").setInputFiles(await deck(page));
  await part(page, "mode").selectOption("pictures", { timeout: 60_000 });
  await part(page, "which").selectOption("chosen");
  await part(page, "pages").fill("4");
  await convert(page).click();
  await expect(page.getByRole("alert")).toContainText("Page 4 does not exist");
  await part(page, "pages").fill("1-2");
  await convert(page).click();
  await expect(results(page).first()).toContainText("2 slides", { timeout: 90_000 });
  const { files, slide } = await download(page, "deck.pptx");
  expect(slide(1)).toEqual([]);
  const media = Object.keys(files).filter((path) => path.startsWith("ppt/media/"));
  expect(media).toEqual(["ppt/media/page1.png", "ppt/media/page2.png"]);
  const [letter] = await colorsAt(page, files["ppt/media/page1.png"] ?? new Uint8Array(0), [
    [430, 250],
  ]);
  expect(letter).toEqual([230, 153, 26]);
});

test("refuses locked, damaged and oversized PDFs", async ({ page }, testInfo) => {
  await openTool(page, PATH);
  await part(page, "file").setInputFiles({
    name: "locked.pdf",
    mimeType: "application/pdf",
    buffer: await lockPdf(makeTestPdf("x.pdf", 1).buffer, "secret"),
  });
  await expect(page.getByText(/locked\.pdf: This PDF is locked with a password/)).toBeVisible({
    timeout: 60_000,
  });
  await part(page, "file").setInputFiles({
    name: "broken.pdf",
    mimeType: "application/pdf",
    buffer: Buffer.from("not a pdf"),
  });
  await expect(page.getByText(/broken\.pdf: This PDF could not be read/)).toBeVisible({
    timeout: 60_000,
  });
  const over = testInfo.outputPath("over.pdf");
  writeFileSync(over, makeTestPdf("over.pdf", 1, { padding: LIMIT + 1 }).buffer);
  await part(page, "file").setInputFiles(over);
  await expect(page.getByText("over.pdf: This file is larger than 100 MB.")).toBeVisible();
});

for (const theme of ["light", "dark"] as const) {
  test(`axe finds no violations with the slides made, ${theme} theme`, async ({ page }) => {
    await useTheme(page, theme);
    await openTool(page, PATH);
    await part(page, "file").setInputFiles(makeTestPdf("a.pdf", 1));
    await convert(page).click({ timeout: 60_000 });
    await expect(results(page)).toHaveCount(1, { timeout: 60_000 });
    await expectNoAxeViolations(page);
  });
}

test("structured data and Quick facts match the page and the manifest", async ({ page }) => {
  await openTool(page, PATH);
  await expectStructuredData(page, manifest, PATH);
  await expectQuickFacts(page, manifest);
});
