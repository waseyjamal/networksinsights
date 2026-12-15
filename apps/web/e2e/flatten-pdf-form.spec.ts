import { readFileSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFHexString,
  PDFName,
  StandardFonts,
} from "../../../tools/node_modules/pdf-lib/cjs/index.js";
import { MESSAGES } from "../../../tools/pdf/flatten-pdf-form/logic";
import manifest from "../../../tools/pdf/flatten-pdf-form/tool.config";
import { edgeURL } from "./edge";
import { collectErrors } from "./helpers";
import { makeTestPdf } from "./support/test-pdf";
import {
  expectNoAxeViolations,
  expectQuickFacts,
  expectStructuredData,
  openTool,
  useTheme,
  watchViolations,
} from "./tool-page";

// Flatten PDF Form against `wrangler dev` (real CSP and headers). A form made here with pdf-lib
// holds a filled text field, a ticked check box, a drop-down, radio buttons, a hidden field, a
// field whose answer was never drawn (as forms filled by some programs leave it) and, in other
// tests, an XFA form, a signature, and answers in Hindi. Each flattened file is read back in Node:
// no form and no widget is left, the answers are text on the page where the fields were, and the
// hidden one is not.

test.use({ baseURL: edgeURL });
test.setTimeout(120_000);

const PATH = "/flatten-pdf-form/";
const file = (page: Page) => page.locator("#flatten-pdf-form-file");
const notOpened = (page: Page) =>
  page.locator(".ni-alert", { hasText: "This file was not opened" });

interface FormOptions {
  xfa?: boolean;
  signed?: boolean;
  hindi?: boolean;
}

async function applicationForm(name: string, options: FormOptions = {}) {
  const document = await PDFDocument.create({ updateMetadata: false });
  const page = document.addPage([600, 400]);
  const helvetica = await document.embedFont(StandardFonts.Helvetica);
  page.drawText("Application form", { x: 50, y: 360, size: 18, font: helvetica });
  const form = document.getForm();
  const applicant = form.createTextField("applicant.name");
  applicant.setText("Asha Rao");
  applicant.addToPage(page, { x: 50, y: 300, width: 250, height: 24 });
  const agree = form.createCheckBox("agree");
  agree.addToPage(page, { x: 50, y: 260, width: 18, height: 18 });
  agree.check();
  const country = form.createDropdown("country");
  country.addOptions(["India", "Kenya"]);
  country.select("India");
  country.addToPage(page, { x: 50, y: 220, width: 150, height: 24 });
  const plan = form.createRadioGroup("plan");
  plan.addOptionToPage("basic", page, { x: 50, y: 180, width: 16, height: 16 });
  plan.addOptionToPage("pro", page, { x: 100, y: 180, width: 16, height: 16 });
  plan.select("pro");
  const internal = form.createTextField("internal");
  internal.setText("SECRET-HIDDEN");
  internal.addToPage(page, { x: 300, y: 300, width: 200, height: 24, hidden: true });
  const city = form.createTextField("city");
  city.addToPage(page, { x: 50, y: 140, width: 200, height: 24 });
  const hindi = options.hindi ? form.createTextField("city_hindi") : null;
  hindi?.addToPage(page, { x: 300, y: 140, width: 200, height: 24 });
  const drawn = options.hindi ? form.createTextField("motto_hindi") : null;
  drawn?.addToPage(page, { x: 300, y: 100, width: 200, height: 24 });
  form.updateFieldAppearances(helvetica);

  // Answers with no look of their own, left for the reader to draw.
  city.acroField.dict.set(PDFName.of("V"), PDFHexString.fromText("Pune"));
  for (const widget of city.acroField.getWidgets()) widget.dict.delete(PDFName.of("AP"));
  if (hindi) {
    hindi.acroField.dict.set(PDFName.of("V"), PDFHexString.fromText("पुणे"));
    for (const widget of hindi.acroField.getWidgets()) widget.dict.delete(PDFName.of("AP"));
  }
  if (drawn) {
    // A Hindi answer whose look the program that filled it drew (here as plain marker text), in a
    // PDF that asks readers to draw the looks again: the tool cannot, so the old look stays.
    drawn.acroField.dict.set(PDFName.of("V"), PDFHexString.fromText("सत्यमेव जयते"));
    const look = document.context.register(
      document.context.stream("BT /F1 12 Tf 2 7 Td (MOTTO-LOOK) Tj ET", {
        Type: "XObject",
        Subtype: "Form",
        BBox: [0, 0, 200, 24],
        Resources: { Font: { F1: helvetica.ref } },
      }),
    );
    for (const widget of drawn.acroField.getWidgets()) {
      widget.dict.set(PDFName.of("AP"), document.context.obj({ N: look }));
    }
    form.acroForm.dict.set(PDFName.of("NeedAppearances"), document.context.obj(true));
  }
  if (options.xfa) {
    const xfa = document.context.stream('<xdp:xdp xmlns:xdp="http://ns.adobe.com/xdp/"/>');
    form.acroForm.dict.set(PDFName.of("XFA"), document.context.register(xfa));
  }
  if (options.signed) {
    const signature = document.context.register(
      document.context.obj({
        Type: "Annot",
        Subtype: "Widget",
        FT: "Sig",
        T: PDFHexString.fromText("signature"),
        V: document.context.obj({ Type: "Sig", Filter: "Adobe.PPKLite" }),
        Rect: [0, 0, 0, 0],
        F: 4,
        P: page.ref,
      }),
    );
    form.acroForm.dict.lookup(PDFName.of("Fields"), PDFArray).push(signature);
    page.node.lookup(PDFName.of("Annots"), PDFArray).push(signature);
  }
  const buffer = Buffer.from(await document.save({ updateFieldAppearances: false }));
  return { name, mimeType: "application/pdf", buffer };
}

async function flatten(page: Page, name: string) {
  await page.getByRole("button", { name: "Flatten form" }).click();
  const button = page.getByRole("button", { name: `Download ${name}` });
  await expect(button).toBeVisible({ timeout: 60_000 });
  const [download] = await Promise.all([page.waitForEvent("download"), button.click()]);
  expect(download.suggestedFilename()).toBe(name);
  return readFileSync((await download.path()) ?? "");
}

/** The text on page 1, as PDF.js reads it, with where each piece starts. */
async function pageText(bytes: Buffer) {
  const pdfjs = await import("../../../tools/node_modules/pdfjs-dist/legacy/build/pdf.mjs");
  const task = pdfjs.getDocument({ data: new Uint8Array(bytes), verbosity: 0 });
  const document = await task.promise;
  try {
    const content = await (await document.getPage(1)).getTextContent();
    return content.items.flatMap((item) =>
      "str" in item && item.str.trim() !== ""
        ? [{ text: item.str, x: item.transform[4] as number, y: item.transform[5] as number }]
        : [],
    );
  } finally {
    await task.destroy();
  }
}

/** What is left of the form in a saved file, read with pdf-lib. */
async function formLeft(bytes: Buffer) {
  const document = await PDFDocument.load(bytes, { updateMetadata: false });
  const page = document.getPage(0);
  const annots = page.node.lookup(PDFName.of("Annots"));
  const widgets =
    annots instanceof PDFArray
      ? annots.asArray().filter((item) => {
          const dict = document.context.lookup(item);
          return (
            dict instanceof PDFDict && dict.get(PDFName.of("Subtype")) === PDFName.of("Widget")
          );
        }).length
      : 0;
  const xobjects = page.node.Resources()?.lookup(PDFName.of("XObject"));
  const flat =
    xobjects instanceof PDFDict
      ? xobjects.keys().filter((key) => key.toString().includes("FlatWidget")).length
      : 0;
  return { acroForm: document.catalog.has(PDFName.of("AcroForm")), widgets, flat };
}

test("lists the fields, then flattens them into the page where they were", async ({ page }) => {
  const errors = collectErrors(page);
  const violations = await watchViolations(page);
  await openTool(page, PATH);
  await file(page).setInputFiles(await applicationForm("application.pdf"));
  await expect(page.locator("#flatten-pdf-form-summary")).toHaveText(
    "application.pdf: 1 page, 6 form fields, 6 filled in.",
  );
  const table = page.locator("#flatten-pdf-form-fields");
  for (const [field, kind, value] of [
    ["applicant.name", "Text", "Asha Rao"],
    ["agree", "Check box", "Checked"],
    ["country", "Drop-down list", "India"],
    ["plan", "Radio buttons", "pro"],
    ["city", "Text", "Pune"],
  ] as const) {
    await expect(table.locator("tr", { hasText: field }).first()).toContainText(`${kind}${value}`);
  }
  const bytes = await flatten(page, "application-flattened.pdf");
  await expect(page.locator("#flatten-pdf-form-result")).toHaveText(
    "1 field was drawn anew, because the PDF left drawing them to the reader.",
  );

  // No form, no widget; one drawn look for each visible widget: name, box, list, two radio
  // buttons and city. The hidden field is not drawn.
  expect(await formLeft(bytes)).toEqual({ acroForm: false, widgets: 0, flat: 6 });
  const text = await pageText(bytes);
  const words = text.map((piece) => piece.text).join(" ");
  for (const answer of ["Application form", "Asha Rao", "India", "Pune"]) {
    expect(words).toContain(answer);
  }
  expect(words).not.toContain("SECRET-HIDDEN");
  // Each answer sits inside its field's box.
  const name = text.find((piece) => piece.text.includes("Asha Rao"));
  expect(name?.x).toBeGreaterThanOrEqual(50);
  expect(name?.x).toBeLessThan(60);
  expect(name?.y).toBeGreaterThanOrEqual(300);
  expect(name?.y).toBeLessThan(324);
  const city = text.find((piece) => piece.text.includes("Pune"));
  expect(city?.y).toBeGreaterThanOrEqual(140);
  expect(city?.y).toBeLessThan(164);
  expect(errors).toEqual([]);
  expect(await violations()).toEqual([]);
});

test("removes an XFA form and a digital signature, and says so first", async ({ page }) => {
  await openTool(page, PATH);
  await file(page).setInputFiles(await applicationForm("signed.pdf", { xfa: true, signed: true }));
  await expect(page.locator("#flatten-pdf-form-xfa")).toBeVisible();
  await expect(page.locator("#flatten-pdf-form-signed")).toContainText(
    "no longer a digital signature",
  );
  const bytes = await flatten(page, "signed-flattened.pdf");
  await expect(page.locator("#flatten-pdf-form-result")).toContainText(
    "The XFA form was removed. The digital signature was removed.",
  );
  expect(await formLeft(bytes)).toEqual({ acroForm: false, widgets: 0, flat: 6 });
});

test("says which Hindi answers keep their old look and which come out empty", async ({ page }) => {
  await openTool(page, PATH);
  await file(page).setInputFiles(await applicationForm("hindi.pdf", { hindi: true }));
  const bytes = await flatten(page, "hindi-flattened.pdf");
  await expect(page.locator("#flatten-pdf-form-empty")).toContainText(": city_hindi.");
  await expect(page.locator("#flatten-pdf-form-kept")).toContainText(": motto_hindi.");
  const words = (await pageText(bytes)).map((piece) => piece.text).join(" ");
  expect(words).toContain("MOTTO-LOOK");
  expect(await formLeft(bytes)).toMatchObject({ acroForm: false, widgets: 0 });
});

test("refuses a PDF with no form, a protected PDF and a file that is not a PDF", async ({
  page,
}) => {
  await openTool(page, PATH);
  await file(page).setInputFiles(makeTestPdf("plain.pdf", 2));
  await expect(notOpened(page)).toContainText(`plain.pdf: ${MESSAGES.noFields}`);
  await file(page).setInputFiles(makeTestPdf("locked.pdf", 1, { encrypted: true }));
  await expect(notOpened(page)).toContainText(`locked.pdf: ${MESSAGES.encrypted}`);
  await file(page).setInputFiles({
    name: "notes.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("hello"),
  });
  await expect(notOpened(page)).toContainText(`notes.txt: ${MESSAGES.notAPdf}`);
  await expect(page.getByRole("button", { name: "Flatten form" })).toHaveCount(0);
});

for (const theme of ["light", "dark"] as const) {
  test(`has no axe violations with a form listed, ${theme} theme`, async ({ page }) => {
    await useTheme(page, theme);
    await openTool(page, PATH);
    await file(page).setInputFiles(await applicationForm("application.pdf", { xfa: true }));
    await expect(page.locator("#flatten-pdf-form-fields")).toBeVisible();
    await expectNoAxeViolations(page);
  });
}

test("structured data and Quick facts match the page and the manifest", async ({ page }) => {
  await openTool(page, PATH);
  await expectStructuredData(page, manifest, PATH);
  await expectQuickFacts(page, manifest);
});
