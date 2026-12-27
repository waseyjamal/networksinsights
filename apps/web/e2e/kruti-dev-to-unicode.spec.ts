import { readFileSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import manifest from "../../../tools/converters/kruti-dev-to-unicode/tool.config";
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

// Kruti Dev to Unicode Converter against `wrangler dev` (real CSP and headers): the examples of its
// page both ways, a long text through the worker, and a .docx whose Hindi changes while its English,
// its picture and every other part come back byte for byte. Wrong and damaged files are refused.

test.use({ baseURL: edgeURL });
test.setTimeout(90_000);

const PATH = "/kruti-dev-to-unicode/";
const source = (page: Page) => page.locator("#kruti-dev-to-unicode-text");
const result = (page: Page) => page.locator("#kruti-dev-to-unicode-result");
const file = (page: Page) => page.locator("#kruti-dev-to-unicode-file");

const NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const RELS = "http://schemas.openxmlformats.org/package/2006/relationships";
const KRUTI = '<w:rPr><w:rFonts w:ascii="Kruti Dev 010" w:hAnsi="Kruti Dev 010"/><w:b/></w:rPr>';
const text = (words: string, look = "") =>
  `<w:r>${look}<w:t xml:space="preserve">${words}</w:t></w:r>`;

/** Bytes that do not compress, in the place of a picture. */
const picture = Uint8Array.from({ length: 5000 }, (_, index) => (index * 7919) % 251);

function docx(name: string, body: string) {
  const files: Record<string, Uint8Array> = {
    "[Content_Types].xml": strToU8(
      `<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="png" ContentType="image/png"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`,
    ),
    "_rels/.rels": strToU8(
      `<Relationships xmlns="${RELS}"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="word/document.xml"/></Relationships>`,
    ),
    "word/document.xml": strToU8(
      `<?xml version="1.0" encoding="UTF-8"?><w:document ${NS}><w:body>${body}</w:body></w:document>`,
    ),
    "word/media/image1.png": picture,
  };
  return {
    name,
    mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    buffer: Buffer.from(zipSync(files)),
  };
}

test("converts pasted text both ways, and keeps English words", async ({ page }) => {
  const errors = collectErrors(page);
  const violations = await watchViolations(page);
  await openTool(page, PATH);

  await source(page).fill("Hkkjr ljdkj] fo|ky; esa Nk=");
  await expect(result(page)).toHaveValue("भारत सरकार, विद्यालय में छात्र");
  await source(page).fill("PDF Q+kby 2026");
  await expect(result(page)).toHaveValue("PDF फ़ाइल 2026");
  await page.getByLabel("Keep English words, such as PDF, as they are").uncheck();
  await page.getByLabel("Write digits as ०१२३").check();
  await expect(result(page)).toHaveValue("च्क्थ् फ़ाइल २०२६");

  await page.getByLabel("Convert", { exact: true }).selectOption("toKrutiDev");
  await source(page).fill("हिंदी में कार्य");
  await expect(result(page)).toHaveValue("fganh esa dk;Z");
  const [saved] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Download .txt" }).click(),
  ]);
  expect(saved.suggestedFilename()).toBe("kruti-dev.txt");
  expect(readFileSync((await saved.path()) ?? "", "utf8")).toBe("fganh esa dk;Z");

  await page.getByRole("button", { name: "Clear", exact: true }).click();
  await expect(result(page)).toHaveValue("");
  expect(errors).toEqual([]);
  expect(await violations()).toEqual([]);
});

test("converts a long text in the worker", async ({ page }) => {
  await openTool(page, PATH);
  await source(page).fill("Hkkjr ljdkj ".repeat(4000));
  await expect(result(page)).toHaveValue("भारत सरकार ".repeat(4000), { timeout: 30_000 });
});

test("converts only the Hindi of a Word file", async ({ page }) => {
  await openTool(page, PATH);
  await page.getByRole("tab", { name: "Word file" }).click();
  const original = docx(
    "order.docx",
    `<w:p>${text("Office Order No. 5")}</w:p><w:p>${text("f", KRUTI)}${text("ganh esa ", KRUTI)}${text("PDF")}</w:p>`,
  );
  await file(page).setInputFiles(original);
  const fonts = page.locator("#kruti-dev-to-unicode-fonts");
  await expect(fonts.getByRole("checkbox")).toHaveCount(2);
  await expect(
    fonts.getByRole("checkbox", { name: /^Kruti Dev 010 \(8 characters\)/ }),
  ).toBeChecked();
  await expect(fonts.getByRole("checkbox", { name: /18 characters/ })).not.toBeChecked();

  await page.getByLabel("New font for the Hindi text").selectOption("Mangal");
  await page.getByRole("button", { name: "Convert document" }).click();
  await expect(page.locator("#kruti-dev-to-unicode-summary")).toContainText(
    "8 characters converted: order-unicode.docx",
  );
  await expect(page.locator("#kruti-dev-to-unicode-sample")).toHaveText("हिंदी में");
  const [saved] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Download Word file" }).click(),
  ]);
  expect(saved.suggestedFilename()).toBe("order-unicode.docx");
  const before = unzipSync(original.buffer);
  const after = unzipSync(readFileSync((await saved.path()) ?? ""));
  expect(Object.keys(after)).toEqual(Object.keys(before));
  for (const name of Object.keys(before))
    if (name !== "word/document.xml")
      expect(Buffer.from(after[name] ?? []).equals(Buffer.from(before[name] ?? []))).toBe(true);
  const xml = strFromU8(after["word/document.xml"] ?? new Uint8Array());
  expect(xml).toContain(text("Office Order No. 5"));
  expect(xml).toContain(text("PDF"));
  expect(xml).toContain('w:cs="Mangal"');
  expect([...xml.matchAll(/<w:t[^>]*>([^<]*)</g)].map((match) => match[1]).join("|")).toBe(
    "Office Order No. 5|हिंदी| में |PDF",
  );
});

test("refuses files it cannot convert, and says why", async ({ page }) => {
  await openTool(page, PATH);
  await page.getByRole("tab", { name: "Word file" }).click();
  const alert = page.getByRole("alert");
  await file(page).setInputFiles({
    name: "old.doc",
    mimeType: "application/msword",
    buffer: Buffer.from("x"),
  });
  await expect(alert).toContainText("This is an older Word file (.doc)");
  await file(page).setInputFiles({
    ...docx("bad.docx", ""),
    buffer: Buffer.from("not a zip file"),
  });
  await expect(alert).toContainText("bad.docx: This file is not a Word document (.docx).");
  await file(page).setInputFiles(docx("plain.docx", `<w:p>${text("Hello")}</w:p>`));
  await expect(page.locator(".ni-alert")).toContainText("No font here is called Kruti Dev");
  await expect(page.getByRole("button", { name: "Convert document" })).toBeDisabled();
  await file(page).setInputFiles(docx("empty.docx", "<w:p/>"));
  await expect(page.locator(".ni-alert")).toContainText("No text found");
});

for (const theme of ["light", "dark"] as const) {
  test(`has no axe violations on both tabs in ${theme}`, async ({ page }) => {
    await useTheme(page, theme);
    await openTool(page, PATH);
    await source(page).fill("Hkkjr");
    await expectNoAxeViolations(page);
    await page.getByRole("tab", { name: "Word file" }).click();
    await file(page).setInputFiles(docx("order.docx", `<w:p>${text("Hkkjr", KRUTI)}</w:p>`));
    await page.getByRole("button", { name: "Convert document" }).click();
    await expect(page.locator("#kruti-dev-to-unicode-sample")).toHaveText("भारत");
    await expectNoAxeViolations(page);
  });
}

test("says the same in its structured data and Quick facts", async ({ page }) => {
  await openTool(page, PATH);
  await expectStructuredData(page, manifest, PATH);
  await expectQuickFacts(page, manifest);
});
