import { readFileSync, writeFileSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import { init } from "../../../tools/node_modules/@embedpdf/pdfium/dist/index.cjs";
import {
  PDFDict,
  PDFDocument,
  PDFName,
  PDFString,
} from "../../../tools/node_modules/pdf-lib/cjs/index.js";
import manifest from "../../../tools/pdf/protect-pdf/tool.config";
import { edgeURL } from "./edge";
import { collectErrors } from "./helpers";
import { makeTestPdf, pdfTexts } from "./support/test-pdf";
import {
  expectNoAxeViolations,
  expectQuickFacts,
  expectStructuredData,
  openTool,
  useTheme,
  watchViolations,
} from "./tool-page";

// Protect PDF with Password against `wrangler dev` (real CSP and headers). Every locked copy is read
// again here in Node by PDFium: which passwords open it, the kind of encryption, the limits it holds and
// the text of its pages; PDF.js must be refused without the password.

test.use({ baseURL: edgeURL });
test.setTimeout(180_000);

const PATH = "/protect-pdf/";
const LIMIT = manifest.limits?.maxInputBytes ?? 0;
const SECRET = "correct horse 42";
const file = (page: Page) => page.locator("#protect-pdf-file");
const field = (page: Page, name: string) => page.locator(`#protect-pdf-${name}`);
const results = (page: Page) => page.getByRole("list", { name: "Protected PDF" }).locator("li");
const protect = (page: Page) => page.getByRole("button", { name: "Protect PDF", exact: true });

/** What PDFium says of a copy opened with a password, or null when it does not open. */
async function openCopy(bytes: Buffer, password: string) {
  const module = await init({ print: () => {}, printErr: () => {} });
  module.PDFiumExt_Init();
  const heap = module.pdfium.wasmExports as unknown as {
    malloc(size: number): number;
    memory: WebAssembly.Memory;
  };
  const pointer = heap.malloc(bytes.length);
  new Uint8Array(heap.memory.buffer).set(bytes, pointer);
  const handle = module.FPDF_LoadMemDocument(pointer, bytes.length, password);
  if (!handle) return null;
  const page = module.FPDF_LoadPage(handle, 0);
  const text = module.FPDFText_LoadPage(page);
  let words = "";
  for (let index = 0; index < module.FPDFText_CountChars(text); index++)
    words += String.fromCodePoint(module.FPDFText_GetUnicode(text, index));
  return {
    pages: module.FPDF_GetPageCount(handle),
    revision: module.FPDF_GetSecurityHandlerRevision(handle),
    limits: module.FPDF_GetDocUserPermissions(handle) | 0,
    rights: module.FPDF_GetDocPermissions(handle) | 0,
    words,
  };
}

async function download(page: Page, name: string): Promise<Buffer> {
  await expect(results(page)).toHaveCount(1, { timeout: 60_000 });
  const [saved] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: `Download ${name}` }).click(),
  ]);
  expect(saved.suggestedFilename()).toBe(name);
  return readFileSync((await saved.path()) ?? "");
}

test("locks a PDF with a password, and only that password opens it", async ({ page }) => {
  const errors = collectErrors(page);
  const violations = await watchViolations(page);
  await openTool(page, PATH);
  await file(page).setInputFiles(makeTestPdf("payslip.pdf", 3));
  await expect(field(page, "original")).toContainText("payslip.pdf: 3 pages", { timeout: 60_000 });

  await protect(page).click();
  await expect(page.getByText("Type a password.")).toBeVisible();
  await field(page, "open").fill("short");
  await expect(page.getByText(/Short passwords can be guessed/)).toBeVisible();
  await field(page, "open").fill(SECRET);
  await field(page, "openAgain").fill("correct horse 24");
  await protect(page).click();
  await expect(page.getByText("Type the same password in both boxes.")).toBeVisible();
  await expect(results(page)).toHaveCount(0);

  await field(page, "openAgain").fill(SECRET);
  await field(page, "openAgain").press("Enter");
  await expect(results(page).first()).toContainText("3 pages", { timeout: 60_000 });
  await expect(results(page).first()).toContainText("asks for the password");
  const copy = await download(page, "payslip-protected.pdf");
  await expect(pdfTexts(copy)).rejects.toThrow(/password/i);
  expect(await openCopy(copy, "")).toBeNull();
  expect(await openCopy(copy, "correct horse 24")).toBeNull();
  expect(await openCopy(copy, SECRET)).toMatchObject({ pages: 3, revision: 6, words: "Page 1" });
  expect(errors).toEqual([]);
  expect(await violations()).toEqual([]);
});

test("limits printing and changes on a PDF that opens freely, with a second password to lift them", async ({
  page,
}) => {
  await openTool(page, PATH);
  await file(page).setInputFiles(makeTestPdf("prices.pdf", 1));
  await field(page, "ask").uncheck({ timeout: 60_000 });
  await protect(page).click();
  await expect(page.getByRole("alert")).toHaveText(
    "Choose a password to open the PDF, limits, or both.",
  );
  await field(page, "limit").check();
  await field(page, "copy").uncheck();
  await field(page, "lift").fill(SECRET);
  await field(page, "liftAgain").fill(SECRET);
  await protect(page).click();
  await expect(results(page).first()).toContainText("opens freely, no printing or changes", {
    timeout: 60_000,
  });
  const copy = await download(page, "prices-protected.pdf");
  // Bits 3 and 12 print, 4, 6, 9 and 11 change; copying (5) and reading aloud (10) stay allowed.
  const limits = -4 & ~(4 | 2048 | 8 | 32 | 256 | 1024);
  expect(await openCopy(copy, "")).toMatchObject({ limits, rights: limits, words: "Page 1" });
  // Every right: the two lowest bits are reserved and always 0.
  expect(await openCopy(copy, SECRET)).toMatchObject({ limits, rights: -4 });
  expect(await pdfTexts(copy)).toEqual(["Page 1"]);
});

test("takes a Hindi password with limits, and refuses the same password twice", async ({
  page,
}) => {
  const hindi = "मेरा पासवर्ड ₹500";
  await openTool(page, PATH);
  await file(page).setInputFiles(makeTestPdf("exam.pdf", 1));
  await field(page, "open").fill(hindi, { timeout: 60_000 });
  await field(page, "openAgain").fill(hindi);
  await field(page, "limit").check();
  await field(page, "lift").fill(hindi);
  await protect(page).click();
  await expect(page.getByText(/Use two different passwords/)).toBeVisible();
  await field(page, "lift").fill(SECRET);
  await field(page, "liftAgain").fill(SECRET);
  await protect(page).click();
  const copy = await download(page, "exam-protected.pdf");
  expect(await openCopy(copy, "")).toBeNull();
  expect(await openCopy(copy, hindi)).toMatchObject({ revision: 6, words: "Page 1" });
});

test("sends a PDF that is locked already to Unlock PDF, and warns about a signature", async ({
  page,
}) => {
  await openTool(page, PATH);
  await file(page).setInputFiles(makeTestPdf("limited.pdf", 1, { ownerPassword: "boss" }));
  await expect(page.getByText(/limited\.pdf: This PDF already has limits set/)).toBeVisible({
    timeout: 60_000,
  });
  await expect(protect(page)).toHaveCount(0);

  const document = await PDFDocument.create();
  const sheet = document.addPage([300, 300]);
  const { context } = document;
  const signature = context.register(
    context.obj({ Type: "Sig", Filter: "Adobe.PPKLite", Contents: PDFString.of("x") }),
  );
  const widget = context.register(
    context.obj({
      Type: "Annot",
      Subtype: "Widget",
      FT: "Sig",
      T: PDFString.of("Signature"),
      V: signature,
      Rect: [10, 10, 100, 40],
      P: sheet.ref,
    }),
  );
  sheet.node.addAnnot(widget);
  document.getForm().acroForm.addField(widget);
  expect(document.catalog.lookup(PDFName.of("AcroForm"), PDFDict)).toBeDefined();
  await file(page).setInputFiles({
    name: "signed.pdf",
    mimeType: "application/pdf",
    buffer: Buffer.from(await document.save()),
  });
  await expect(field(page, "signed")).toContainText("This PDF is signed", { timeout: 60_000 });
});

test("refuses a damaged PDF and one byte over 100 MB, and locks one of exactly 100 MB", async ({
  page,
}, testInfo) => {
  await openTool(page, PATH);
  await file(page).setInputFiles({
    name: "broken.pdf",
    mimeType: "application/pdf",
    buffer: Buffer.from("%PDF-1.7 nothing here at all"),
  });
  await expect(page.getByText(/broken\.pdf: This PDF could not be read/)).toBeVisible({
    timeout: 60_000,
  });
  const over = testInfo.outputPath("over.pdf");
  writeFileSync(over, makeTestPdf("over.pdf", 1, { padding: LIMIT + 1 }).buffer);
  await file(page).setInputFiles(over);
  await expect(page.getByText("over.pdf: This file is larger than 100 MB.")).toBeVisible();
  const atLimit = testInfo.outputPath("big.pdf");
  writeFileSync(atLimit, makeTestPdf("big.pdf", 2, { padding: LIMIT }).buffer);
  await file(page).setInputFiles(atLimit);
  await field(page, "open").fill(SECRET, { timeout: 120_000 });
  await field(page, "openAgain").fill(SECRET);
  await protect(page).click();
  await expect(results(page).first()).toContainText("2 pages", { timeout: 120_000 });
});

for (const theme of ["light", "dark"] as const) {
  test(`axe finds no violations with every box shown, ${theme} theme`, async ({ page }) => {
    await useTheme(page, theme);
    await openTool(page, PATH);
    await file(page).setInputFiles(makeTestPdf("a.pdf", 1));
    await field(page, "limit").check({ timeout: 60_000 });
    await field(page, "open").fill(SECRET);
    await field(page, "openAgain").fill(SECRET);
    await field(page, "lift").fill("another long one");
    await field(page, "liftAgain").fill("another long one");
    await protect(page).click();
    await expect(results(page)).toHaveCount(1, { timeout: 60_000 });
    await expectNoAxeViolations(page);
  });
}

test("structured data and Quick facts match the page and the manifest", async ({ page }) => {
  await openTool(page, PATH);
  await expectStructuredData(page, manifest, PATH);
  await expectQuickFacts(page, manifest);
});
