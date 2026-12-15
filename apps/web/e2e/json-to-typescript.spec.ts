import { readFile } from "node:fs/promises";
import { expect, type Page, test } from "@playwright/test";
import manifest from "../../../tools/developer/json-to-typescript/tool.config";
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

// JSON to TypeScript against `wrangler dev` (real CSP and headers): it converts its sample on
// load, follows the options, marks optional keys and unions from every item, saves a .ts file,
// refuses bad JSON, and converts a 1.5 MB sample.

test.use({ baseURL: edgeURL });

const PATH = "/json-to-typescript/";
const input = (page: Page) => page.locator("#json-to-typescript-input");
const output = (page: Page) => page.locator("#json-to-typescript-output");

/** Set a long value in one go: typing or `fill` of a megabyte is too slow. */
async function setValue(page: Page, text: string) {
  await input(page).evaluate((element, value) => {
    const area = element as HTMLTextAreaElement;
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;
    setter?.call(area, value);
    area.dispatchEvent(new Event("input", { bubbles: true }));
  }, text);
}

test("converts the sample, follows the options and saves a .ts file", async ({ page }) => {
  const errors = collectErrors(page);
  const violations = await watchViolations(page);
  await openTool(page, PATH);
  await expect(output(page)).toHaveValue(/export interface Root \{\n {2}id: number;/);
  await expect(output(page)).toHaveValue(/ {2}orders: Order\[\];/);
  await expect(output(page)).toHaveValue(/ {2}coupon\?: string;/);
  await expect(page.locator("#json-to-typescript-result")).toHaveText("3 types, 1 optional key");

  await page.locator("#json-to-typescript-root").fill("user profile");
  await page.locator("#json-to-typescript-style").selectOption("type");
  await page.getByLabel("Add export").uncheck();
  await expect(output(page)).toHaveValue(/^type UserProfile = \{\n/);

  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download .ts" }).click();
  const file = await download;
  expect(file.suggestedFilename()).toBe("types.ts");
  const saved = await readFile(await file.path(), "utf8");
  expect(saved).toBe(await output(page).inputValue());
  expect(errors).toEqual([]);
  expect(await violations()).toEqual([]);
});

test("unions, nulls, empty arrays and quoted keys", async ({ page }) => {
  await openTool(page, PATH);
  await setValue(page, `{"a": [1, "x", null], "b": [], "first-name": "Ada", "n": null}`);
  await expect(output(page)).toHaveValue(
    [
      "export interface Root {",
      "  a: (string | number | null)[];",
      "  b: unknown[];",
      '  "first-name": string;',
      "  n: null;",
      "}",
      "",
    ].join("\n"),
  );
});

test("refuses bad JSON and says so", async ({ page }) => {
  await openTool(page, PATH);
  await setValue(page, `{"a": 1,}`);
  await expect(page.locator(".ni-field__error")).toContainText("This is not valid JSON.");
  await expect(output(page)).toHaveCount(0);
});

test("converts a 1.5 MB sample of 20,000 records", async ({ page }) => {
  await openTool(page, PATH);
  const records = Array.from({ length: 20_000 }, (_, index) => ({
    id: index,
    name: `Person ${index}`,
    email: `p${index}@example.org`,
    ...(index % 2 ? { phone: "+44 20 7946 0000" } : {}),
    tags: ["a", "b"],
  }));
  const text = JSON.stringify(records);
  expect(text.length).toBeGreaterThan(1_500_000);
  await setValue(page, text);
  await expect(output(page)).toHaveValue(/^export type Root = RootItem\[\];/);
  await expect(output(page)).toHaveValue(/ {2}phone\?: string;/);
});

test("copies the result", async ({ page, context, browserName }) => {
  test.skip(browserName !== "chromium", "only Chromium lets a test grant clipboard access");
  await context.grantPermissions(["clipboard-write"]);
  await openTool(page, PATH);
  await page.getByRole("button", { name: "Copy", exact: true }).click();
  await expect(page.locator("#json-to-typescript-message")).toHaveText("Copied to the clipboard.");
});

for (const theme of ["light", "dark"] as const) {
  test(`axe finds no violations, ${theme} theme`, async ({ page }) => {
    await useTheme(page, theme);
    await openTool(page, PATH);
    await expect(output(page)).toBeVisible();
    await expectNoAxeViolations(page);
  });
}

test("structured data and Quick facts match the page and the manifest", async ({ page }) => {
  await openTool(page, PATH);
  await expectStructuredData(page, manifest, PATH);
  await expectQuickFacts(page, manifest);
});
