import { readFileSync, writeFileSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import {
  degrees,
  PDFCheckBox,
  PDFDict,
  PDFDocument,
  PDFDropdown,
  PDFName,
  PDFRadioGroup,
  PDFTextField,
} from "../../../tools/node_modules/pdf-lib/cjs/index.js";
import manifest from "../../../tools/pdf/fillable-pdf-form-creator/tool.config";
import { edgeURL } from "./edge";
import { collectErrors } from "./helpers";
import { lockPdf } from "./support/lock-pdf";
import { pdfPlaces } from "./support/pdf-places";
import { makeTestPdf, pdfTexts } from "./support/test-pdf";
import {
  expectNoAxeViolations,
  expectQuickFacts,
  expectStructuredData,
  openTool,
  useTheme,
  watchViolations,
} from "./tool-page";

// Fillable PDF Form Creator against `wrangler dev` (real CSP and headers). Every form is read back here
// with pdf-lib: the kind, name, place, answers and rules of each field; the words printed on the page
// are read with PDF.js. The forms are also filled in here, as a reader program would.

test.use({ baseURL: edgeURL });
test.setTimeout(180_000);

const ID = "fillable-pdf-form-creator";
const PATH = `/${ID}/`;
const LIMIT = manifest.limits?.maxInputBytes ?? 0;
const part = (page: Page, name: string) => page.locator(`#${ID}-${name}`);
const sheet = (page: Page) => part(page, "page");
const add = (page: Page, kind: string) =>
  part(page, "add").getByRole("button", { name: kind, exact: true }).click();

async function openPdf(page: Page, file: { name: string; mimeType: string; buffer: Buffer }) {
  await part(page, "file").setInputFiles(file);
  await expect(part(page, "pages")).toContainText("Page 1 of", { timeout: 60_000 });
  await expect(sheet(page).locator("img")).toBeVisible({ timeout: 60_000 });
}

async function startBlank(page: Page) {
  await page.getByRole("button", { name: "Start with a blank page" }).click();
  await expect(sheet(page).locator("img")).toBeVisible({ timeout: 60_000 });
}

async function finish(page: Page, name: string): Promise<Buffer> {
  await page.getByRole("button", { name: "Make the form" }).click();
  const button = page.getByRole("button", { name: `Download ${name}` });
  await expect(button).toBeVisible({ timeout: 60_000 });
  const [saved] = await Promise.all([page.waitForEvent("download"), button.click()]);
  expect(saved.suggestedFilename()).toBe(name);
  return readFileSync((await saved.path()) ?? "");
}

test("makes a form from a blank page with every kind of field, and it can be filled in", async ({
  page,
}) => {
  const errors = collectErrors(page);
  const violations = await watchViolations(page);
  await openTool(page, PATH);
  await startBlank(page);
  await expect(page.getByRole("button", { name: "Make the form" })).toBeDisabled();

  await add(page, "Label");
  await part(page, "words").fill("सदस्यता Membership");
  await add(page, "Text box");
  await part(page, "name").fill("Full name");
  await part(page, "required").check();
  await part(page, "max").fill("40");
  await add(page, "Text box");
  await part(page, "name").fill("Notes");
  await part(page, "multiline").check();
  await add(page, "Tick box");
  await part(page, "name").fill("Newsletter");
  await add(page, "Single choice");
  await part(page, "name").fill("Size");
  await part(page, "answer").fill("Small");
  await expect(part(page, "problems")).toContainText("“Size” has one circle");
  await add(page, "Single choice");
  await expect(part(page, "name")).toHaveValue("Size");
  await part(page, "answer").fill("बड़ा");
  await add(page, "Dropdown list");
  await part(page, "name").fill("Plan");
  await part(page, "options").fill("Bronze\nSilver\nGold");
  await add(page, "Signature");
  await part(page, "name").fill("Signature of parent");
  await expect(part(page, "problems")).toHaveCount(0);

  const bytes = await finish(page, "form-fillable.pdf");
  const document = await PDFDocument.load(bytes);
  expect(document.getPage(0).getSize()).toMatchObject({ width: 595.28, height: 841.89 });
  const form = document.getForm();
  // In the order Tab follows.
  expect(form.getFields().map((field) => field.getName())).toEqual([
    "Full name",
    "Notes",
    "Newsletter",
    "Size",
    "Plan",
    "Signature of parent",
  ]);
  const name = form.getTextField("Full name");
  expect(name).toBeInstanceOf(PDFTextField);
  expect([name.isRequired(), name.getMaxLength(), name.isMultiline()]).toEqual([true, 40, false]);
  expect(form.getTextField("Notes").isMultiline()).toBe(true);
  expect(form.getField("Newsletter")).toBeInstanceOf(PDFCheckBox);
  expect(form.getField("Size")).toBeInstanceOf(PDFRadioGroup);
  expect(form.getRadioGroup("Size").getOptions()).toEqual(["Small", "बड़ा"]);
  expect(form.getField("Plan")).toBeInstanceOf(PDFDropdown);
  expect(form.getDropdown("Plan").getOptions()).toEqual(["Bronze", "Silver", "Gold"]);
  const signature = form.getField("Signature of parent").acroField.dict;
  expect(signature.lookup(PDFName.of("FT"))).toBe(PDFName.of("Sig"));
  expect(signature.has(PDFName.of("V"))).toBe(false);
  // 220 by 22 points, as it was placed: 10 % from the left.
  const [widget] = name.acroField.getWidgets();
  const box = widget?.getRectangle();
  expect(box?.width).toBeCloseTo(220, 0);
  expect(box?.height).toBeCloseTo(22, 0);
  expect(box?.x).toBeCloseTo(59.5, 0);
  expect((await pdfTexts(bytes))[0]).toContain("Membership");

  name.setText("Asha Rao");
  form.getCheckBox("Newsletter").check();
  form.getRadioGroup("Size").select("बड़ा");
  form.getDropdown("Plan").select("Gold");
  const filled = (await PDFDocument.load(await document.save())).getForm();
  expect(filled.getTextField("Full name").getText()).toBe("Asha Rao");
  expect(filled.getRadioGroup("Size").getSelected()).toBe("बड़ा");
  expect(errors).toEqual([]);
  expect(await violations()).toEqual([]);
});

test("moves, resizes, copies and deletes with the keyboard and the mouse", async ({ page }) => {
  await openTool(page, PATH);
  await openPdf(page, makeTestPdf("sheet.pdf", 1, { size: [600, 800] }));
  await add(page, "Text box");
  const first = sheet(page).getByRole("button", { name: "Text box: Text 1" });
  await first.focus();
  const x = part(page, "x");
  const width = part(page, "width");
  const before = [Number(await x.inputValue()), Number(await width.inputValue())];
  await first.press("Shift+ArrowRight");
  // A tenth of 600 points is 21.2 mm, and both numbers are shown to the nearest half.
  const moved = Number(await x.inputValue()) - (before[0] ?? 0);
  expect(Math.abs(moved - 21.17)).toBeLessThanOrEqual(0.5);
  await first.press("Alt+ArrowRight");
  expect(Number(await width.inputValue())).toBeGreaterThan(before[1] ?? 0);
  await x.fill("50");
  await width.fill("60");

  const handle = sheet(page).locator(".ni-pagecanvas__handle");
  await handle.scrollIntoViewIfNeeded();
  const grip = await handle.boundingBox();
  if (!grip) throw new Error("no handle");
  await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
  await page.mouse.down();
  await page.mouse.move(grip.x + grip.width / 2 + 60, grip.y + grip.height / 2 + 20, { steps: 5 });
  await page.mouse.up();
  const wide = Number(await width.inputValue());
  expect(wide).toBeGreaterThan(65);
  expect(await x.inputValue()).toBe("50");

  await page.getByRole("button", { name: "Copy", exact: true }).click();
  await expect(part(page, "name")).toHaveValue("Text 2");
  await page.getByRole("button", { name: "Copy", exact: true }).click();
  await page.getByRole("button", { name: "Delete", exact: true }).click();
  const bytes = await finish(page, "sheet-fillable.pdf");
  const fields = (await PDFDocument.load(bytes)).getForm().getFields();
  expect(fields.map((field) => field.getName())).toEqual(["Text 1", "Text 2"]);
  const box = fields[0]?.acroField.getWidgets()[0]?.getRectangle();
  expect(((box?.x ?? 0) * 25.4) / 72).toBeCloseTo(50, 0);
  expect(((box?.width ?? 0) * 25.4) / 72).toBeCloseTo(wide, 0);
  expect(await pdfTexts(bytes)).toEqual(["Page 1"]);
});

test("a small tick box can be moved by dragging it, and resized by its corner", async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await openTool(page, PATH);
  await openPdf(page, makeTestPdf("sheet.pdf", 1, { size: [600, 800] }));
  await add(page, "Tick box");
  const x = part(page, "x");
  const width = part(page, "width");
  const before = [Number(await x.inputValue()), Number(await width.inputValue())] as const;
  const drag = async (selector: string, by: number) => {
    const target = sheet(page).locator(selector);
    await target.scrollIntoViewIfNeeded();
    const box = await target.boundingBox();
    if (!box) throw new Error(`no ${selector}`);
    const [left, top] = [box.x + box.width / 2, box.y + box.height / 2];
    await page.mouse.move(left, top);
    await page.mouse.down();
    await page.mouse.move(left + by, top, { steps: 5 });
    await page.mouse.up();
  };
  // The middle of the box itself: on a phone the corner used to cover it, and it only grew.
  await drag(".ni-pagecanvas__item", 40);
  expect(Number(await x.inputValue())).toBeGreaterThan(before[0] + 10);
  expect(Number(await width.inputValue())).toBe(before[1]);
  await drag(".ni-pagecanvas__handle", 30);
  expect(Number(await width.inputValue())).toBeGreaterThan(before[1] + 5);
});

test("puts fields and labels upright on a turned page, and adds a page", async ({ page }) => {
  await openTool(page, PATH);
  await openPdf(page, makeTestPdf("turned.pdf", 1, { size: [400, 600], rotate: 90 }));
  await add(page, "Label");
  await part(page, "words").fill("Upright");
  await add(page, "Text box");
  await part(page, "x").fill("100");
  await part(page, "y").fill("50");
  await page.getByRole("button", { name: "Add a blank page" }).click();
  await expect(part(page, "pages")).toContainText("Page 2 of 2", { timeout: 60_000 });
  await expect(sheet(page).locator("img")).toBeVisible({ timeout: 60_000 });
  await add(page, "Tick box");
  const bytes = await finish(page, "turned-fillable.pdf");
  const document = await PDFDocument.load(bytes);
  expect(document.getPageCount()).toBe(2);
  // The new page is as wide as the first one is seen.
  expect(document.getPage(1).getSize()).toEqual({ width: 600, height: 400 });
  const box = document.getForm().getTextField("Text 1").acroField.getWidgets()[0]?.getRectangle();
  // Turned a quarter: its width runs up the page.
  expect(box?.height).toBeCloseTo(220, 0);
  expect(box?.width).toBeCloseTo(22, 0);
  expect(box?.y).toBeCloseTo((100 * 72) / 25.4, 0);
  const [first] = await pdfPlaces(bytes);
  expect(JSON.stringify(first)).toContain("Upright");
});

test("keeps the fields a PDF has, never takes their names, and says what is wrong", async ({
  page,
}) => {
  const source = await PDFDocument.create();
  const old = source.addPage([400, 400]);
  const field = source.getForm().createTextField("Text 1");
  field.addToPage(old, { x: 20, y: 20, width: 100, height: 20, rotate: degrees(0) });
  field.setText("kept");
  await openTool(page, PATH);
  await openPdf(page, {
    name: "old.pdf",
    mimeType: "application/pdf",
    buffer: Buffer.from(await source.save()),
  });
  await expect(part(page, "existing")).toBeVisible();
  await add(page, "Text box");
  await expect(part(page, "name")).toHaveValue("Text 2");
  await part(page, "name").fill("Text 1");
  await expect(part(page, "problems")).toContainText("already has a field named “Text 1”");
  await part(page, "name").fill("a.b");
  await expect(part(page, "problems")).toContainText("has a dot");
  await expect(page.getByRole("button", { name: "Make the form" })).toBeDisabled();
  await part(page, "name").fill("City");
  await add(page, "Dropdown list");
  await part(page, "options").fill("Delhi\nमुंबई");
  await expect(part(page, "problems")).toContainText("only Latin letters");
  await part(page, "options").fill("Delhi\nMumbai");
  const form = (await PDFDocument.load(await finish(page, "old-fillable.pdf"))).getForm();
  expect(form.getTextField("Text 1").getText()).toBe("kept");
  expect(form.getFields().map((one) => one.getName())).toEqual(["Text 1", "City", "List 1"]);

  await add(page, "Label");
  await part(page, "words").fill("中文");
  await page.getByRole("button", { name: "Make the form" }).click();
  await expect(page.getByRole("alert")).toContainText(
    "A label uses letters this tool has no font",
    {
      timeout: 60_000,
    },
  );
});

test("refuses locked, XFA, damaged and oversized PDFs", async ({ page }, testInfo) => {
  await openTool(page, PATH);
  const locked = await lockPdf(makeTestPdf("x.pdf", 1).buffer, "secret");
  const input = part(page, "file");
  await input.setInputFiles({ name: "locked.pdf", mimeType: "application/pdf", buffer: locked });
  await expect(page.getByText(/locked\.pdf: This PDF is locked with a password/)).toBeVisible({
    timeout: 60_000,
  });
  const xfa = await PDFDocument.create();
  xfa.addPage();
  xfa.getForm();
  xfa.catalog.lookup(PDFName.of("AcroForm"), PDFDict).set(PDFName.of("XFA"), xfa.context.obj([]));
  await input.setInputFiles({
    name: "xfa.pdf",
    mimeType: "application/pdf",
    buffer: Buffer.from(await xfa.save()),
  });
  await expect(page.getByText(/xfa\.pdf: This PDF holds an Adobe XFA form/)).toBeVisible({
    timeout: 60_000,
  });
  await input.setInputFiles({
    name: "broken.pdf",
    mimeType: "application/pdf",
    buffer: Buffer.from("not a pdf"),
  });
  await expect(page.getByText(/broken\.pdf: This PDF could not be read/)).toBeVisible({
    timeout: 60_000,
  });
  const over = testInfo.outputPath("over.pdf");
  writeFileSync(over, makeTestPdf("over.pdf", 1, { padding: LIMIT + 1 }).buffer);
  await input.setInputFiles(over);
  await expect(page.getByText("over.pdf: This file is larger than 50 MB.")).toBeVisible();
  await input.setInputFiles(makeTestPdf("long.pdf", 101));
  await expect(page.getByText(/long\.pdf: This PDF has 101 pages/)).toBeVisible({
    timeout: 60_000,
  });
});

for (const theme of ["light", "dark"] as const) {
  test(`axe finds no violations while a form is made, ${theme} theme`, async ({ page }) => {
    await useTheme(page, theme);
    await openTool(page, PATH);
    await startBlank(page);
    for (const kind of ["Label", "Tick box", "Single choice", "Dropdown list", "Text box"])
      await add(page, kind);
    await expectNoAxeViolations(page);
  });
}

test("structured data and Quick facts match the page and the manifest", async ({ page }) => {
  await openTool(page, PATH);
  await expectStructuredData(page, manifest, PATH);
  await expectQuickFacts(page, manifest);
});
