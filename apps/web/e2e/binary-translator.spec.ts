import { expect, type Page, test } from "@playwright/test";
import manifest from "../../../tools/converters/binary-translator/tool.config";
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

// Binary Translator against `wrangler dev` (real CSP and headers): text to every code and back,
// characters beyond English, other ways of writing the code, and errors that name the place.

test.use({ baseURL: edgeURL });

const PATH = "/binary-translator/";
const input = (page: Page) => page.locator("#binary-input");
const output = (page: Page) => page.locator("#binary-output");

test("writes text in every code while typing", async ({ page }) => {
  const errors = collectErrors(page);
  const violations = await watchViolations(page);
  await openTool(page, PATH);
  await input(page).fill("Hi!");
  await expect(output(page)).toHaveValue("01001000 01101001 00100001");
  await page.getByLabel("Code", { exact: true }).selectOption("octal");
  await expect(output(page)).toHaveValue("110 151 041");
  await page.getByLabel("Code", { exact: true }).selectOption("decimal");
  await expect(output(page)).toHaveValue("72 105 33");
  await page.getByLabel("Code", { exact: true }).selectOption("hexadecimal");
  await page.getByLabel("Between bytes").selectOption("comma");
  await page.getByLabel(/^Write a prefix/).check();
  await expect(output(page)).toHaveValue("0x48, 0x69, 0x21");
  expect(errors).toEqual([]);
  expect(await violations()).toEqual([]);
});

test("shows the bytes of characters beyond English, and goes back", async ({ page }) => {
  await openTool(page, PATH);
  await page.getByLabel("Code", { exact: true }).selectOption("hexadecimal");
  await input(page).fill("न 😀");
  await expect(output(page)).toHaveValue("E0 A4 A8 20 F0 9F 98 80");
  await expect(page.locator("#binary-counts")).toHaveText("3 characters, 8 bytes.");
  await expect(page.locator("#binary-table tbody tr").nth(1)).toHaveText(
    /\(space\)\s*U\+0020\s*20/,
  );
  await expect(page.locator("#binary-table tbody tr").nth(2)).toHaveText(
    /😀\s*U\+1F600\s*F0 9F 98 80/,
  );
  await page.getByRole("button", { name: "Translate the result back" }).click();
  await expect(input(page)).toHaveValue("E0 A4 A8 20 F0 9F 98 80");
  await expect(output(page)).toHaveValue("न 😀");
});

test("reads unbroken code and names what is wrong", async ({ page }) => {
  await openTool(page, PATH);
  await page.getByLabel("Translate", { exact: true }).selectOption("decode");
  await input(page).fill("0100100001101001");
  await expect(output(page)).toHaveValue("Hi");
  const error = page.locator(".ni-field__error");
  await input(page).fill("01001000 01102001");
  await expect(error).toHaveText("“2” at character 14 is not a binary digit.");
  await expect(output(page)).toHaveValue("");
  await expect(page.getByRole("button", { name: "Copy result" })).toBeDisabled();
  await input(page).fill("01001000 10101001");
  await expect(error).toHaveText("Byte 2 (0xA9) cannot start a UTF-8 character.");
});

test("saves the code as a text file", async ({ page }) => {
  await openTool(page, PATH);
  await input(page).fill("Hi");
  await expect(output(page)).toHaveValue("01001000 01101001");
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Save as TXT" }).click();
  const file = await download;
  expect(file.suggestedFilename()).toBe("binary.txt");
  const stream = await file.createReadStream();
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(chunk as Buffer);
  expect(Buffer.concat(chunks).toString("utf8")).toBe("01001000 01101001");
});

for (const theme of ["light", "dark"] as const) {
  test(`axe finds no violations, ${theme} theme`, async ({ page }) => {
    await useTheme(page, theme);
    await openTool(page, PATH);
    await expect(page.locator("#binary-table tbody tr")).toHaveCount(5);
    await expectNoAxeViolations(page);
    await page.getByLabel("Translate", { exact: true }).selectOption("decode");
    await expect(page.locator(".ni-field__error")).toBeVisible();
    await expectNoAxeViolations(page);
  });
}

test("structured data and Quick facts match the page and the manifest", async ({ page }) => {
  await openTool(page, PATH);
  await expectStructuredData(page, manifest, PATH);
  await expectQuickFacts(page, manifest);
});
