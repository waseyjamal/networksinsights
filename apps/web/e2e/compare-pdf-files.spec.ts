import { readFileSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import {
  PDFDocument,
  PDFName,
  PDFRawStream,
  StandardFonts,
} from "../../../tools/node_modules/pdf-lib/cjs/index.js";
import { MESSAGES } from "../../../tools/pdf/compare-pdf-files/logic";
import manifest from "../../../tools/pdf/compare-pdf-files/tool.config";
import { edgeURL } from "./edge";
import { collectErrors } from "./helpers";
import { lockPdf } from "./support/lock-pdf";
import { pdfTexts } from "./support/test-pdf";
import {
  expectNoAxeViolations,
  expectQuickFacts,
  expectStructuredData,
  openTool,
  useTheme,
  watchViolations,
} from "./tool-page";

// Compare Two PDFs against `wrangler dev` (real CSP and headers). Two versions of a made-up lease are
// written at run time with pdf-lib: one number changes, and a new clause pushes the last line to
// page 2, which must not count as a change. Then two "scans", pages that hold only a picture, whose
// one difference must be found in the pixels.

test.use({ baseURL: edgeURL });

const PATH = "/compare-pdf-files/";
const ID = "#compare-pdf-files";

const pdf = (name: string, buffer: Buffer) => ({ name, mimeType: "application/pdf", buffer });

async function textPdf(pages: string[][]): Promise<Buffer> {
  const document = await PDFDocument.create();
  const font = await document.embedFont(StandardFonts.Helvetica);
  for (const [index, lines] of pages.entries()) {
    const page = document.addPage([400, 500]);
    page.drawText("Example lease", { x: 150, y: 480, size: 9, font });
    for (const [at, line] of lines.entries())
      page.drawText(line, { x: 40, y: 400 - at * 24, size: 12, font });
    page.drawText(`Page ${index + 1} of ${pages.length}`, { x: 170, y: 20, size: 9, font });
  }
  return Buffer.from(await document.save());
}

const OLD = () =>
  textPdf([
    ["The rent is 900 a month.", "Notice is 30 days in writing.", "Pets are allowed here."],
    ["Signed by both parties."],
  ]);
const NEW = () =>
  textPdf([
    ["The rent is 900 a month.", "Notice is 45 days in writing.", "Smoking is not permitted."],
    ["Pets are allowed here.", "Signed by both parties."],
  ]);

/** A page that is one grey picture of black bars, as a scan of print is, moved by a few pixels. */
async function scanPdf(extra: boolean, shift: number): Promise<Buffer> {
  const [width, height] = [400, 500];
  const pixels = new Uint8Array(width * height).fill(245);
  const bar = (x: number, y: number, w: number, h: number) => {
    for (let v = y + shift; v < y + shift + h; v++)
      pixels.fill(25, v * width + x + shift, v * width + x + shift + w);
  };
  for (let i = 0; i < 40; i++)
    bar(40 + (i % 5) * 62 + ((i * 7) % 13), 50 + Math.floor(i / 5) * 35, 45, 8);
  if (extra) bar(200, 400, 90, 24);
  const document = await PDFDocument.create();
  const image = document.context.register(
    PDFRawStream.of(
      document.context.obj({
        Type: "XObject",
        Subtype: "Image",
        Width: width,
        Height: height,
        BitsPerComponent: 8,
        ColorSpace: "DeviceGray",
      }),
      pixels,
    ),
  );
  const page = document.addPage([width, height]);
  page.node.setXObject(PDFName.of("Scan"), image);
  const content = document.context.stream(`q ${width} 0 0 ${height} 0 0 cm /Scan Do Q`);
  page.node.addContentStream(document.context.register(content));
  return Buffer.from(await document.save());
}

async function choose(page: Page, side: "left" | "right", name: string, buffer: Buffer) {
  await page.locator(`${ID}-${side}`).setInputFiles(pdf(name, buffer));
}

const step = (page: Page) => page.locator(`${ID}-step`);
const marks = (page: Page, side: "left" | "right") =>
  page.locator(`${ID}-${side}-page .ni-markedpage__mark`);

test("finds the changed words, not the moved ones, and saves a marked copy", async ({ page }) => {
  const errors = collectErrors(page);
  const violations = await watchViolations(page);
  await openTool(page, PATH);
  await choose(page, "left", "lease.pdf", await OLD());
  await expect(page.locator(`${ID}-left-name`)).toHaveText("lease.pdf: 2 pages");
  await choose(page, "right", "lease-new.pdf", await NEW());

  await expect(step(page)).toHaveText("Change 1 of 2: changed");
  await expect(page.locator(`${ID}-left-text`)).toHaveText("Before: 30");
  await expect(page.locator(`${ID}-right-text`)).toHaveText("After: 45");
  await expect(marks(page, "left")).toHaveCount(1);
  await expect(marks(page, "right")).toHaveCount(2);
  // The mark lies on "30": right of "Notice is", on the second line of the page.
  const place = await marks(page, "left").evaluate((mark) => {
    const box = mark.getBoundingClientRect();
    const sheet = mark.parentElement?.getBoundingClientRect() ?? box;
    return [(box.x - sheet.x) / sheet.width, (box.y - sheet.y) / sheet.height];
  });
  expect(place[0]).toBeGreaterThan(0.2);
  expect(place[0]).toBeLessThan(0.26);
  expect(place[1]).toBeGreaterThan(0.21);
  expect(place[1]).toBeLessThan(0.25);
  for (const side of ["left", "right"])
    await expect(page.locator(`${ID}-${side}-page img`)).toBeVisible();

  await page.getByRole("button", { name: "Next change" }).click();
  await expect(step(page)).toHaveText("Change 2 of 2: added");
  await expect(page.locator(`${ID}-left-text`)).toHaveText("Before: Nothing");
  await expect(page.locator(`${ID}-right-text`)).toHaveText("After: Smoking is not permitted.");
  await expect(page.getByRole("button", { name: "Next change" })).toBeDisabled();
  await expect(page.locator(`${ID}-table tbody tr`)).toHaveCount(2);
  await expectNoAxeViolations(page);

  const [file] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Download the newer PDF, marked" }).click(),
  ]);
  expect(file.suggestedFilename()).toBe("lease-new-marked.pdf");
  const copy = readFileSync((await file.path()) ?? "");
  expect((await pdfTexts(copy)).join(" ")).toContain("45 days");
  expect(copy.length).toBeGreaterThan((await NEW()).length);

  // With headers and page numbers counted, the line that moved past them is a change as well.
  await page.locator(`${ID}-repeats`).uncheck();
  await expect(step(page)).toHaveText("Change 1 of 3: changed");
  expect(errors).toEqual([]);
  expect(await violations()).toEqual([]);
});

test("compares scans by their looks, and says when nothing differs", async ({ page }) => {
  await openTool(page, PATH);
  await choose(page, "left", "scan.pdf", await scanPdf(false, 0));
  await choose(page, "right", "scan-2.pdf", await scanPdf(true, 4));
  await expect(step(page)).toHaveText("Change 1 of 1: changed");
  await expect(page.locator(`${ID}-notes`)).toContainText("1 page has no text");
  await expect(page.locator(`${ID}-left-text`)).toHaveText("Before: Looks different here");
  const box = await marks(page, "right").evaluate((mark) => {
    const { left, top } = (mark as HTMLElement).style;
    return [Number.parseFloat(left), Number.parseFloat(top)];
  });
  // The bar starts at 204 of 400 and 404 of 500.
  expect(box[0]).toBeGreaterThan(46);
  expect(box[0]).toBeLessThan(52);
  expect(box[1]).toBeGreaterThan(76);
  expect(box[1]).toBeLessThan(82);

  await choose(page, "right", "scan-3.pdf", await scanPdf(false, 5));
  await expect(page.locator(`${ID}-result`)).toContainText("No differences found");
});

test("says why a file cannot be compared", async ({ page }) => {
  await openTool(page, PATH);
  await choose(page, "left", "locked.pdf", await lockPdf(await OLD(), "secret"));
  await expect(page.getByRole("alert")).toHaveText(`locked.pdf: ${MESSAGES.locked}`);
  await choose(page, "left", "broken.pdf", Buffer.from("%PDF-1.7 not really"));
  await expect(page.getByRole("alert")).toHaveText(`broken.pdf: ${MESSAGES.unreadable}`);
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
