import { expect, type Page, test } from "@playwright/test";
import manifest from "../../../tools/developer/chmod-calculator/tool.config";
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

// Chmod Calculator against `wrangler dev` (real CSP and headers): it opens on 644, the boxes and
// the text box stay in step, a symbolic change applies to the mode before it, special bits show
// as s and t, and a bad mode is refused with the reason.

test.use({ baseURL: edgeURL });

const PATH = "/chmod-calculator/";
const box = (page: Page) => page.locator("#chmod-calculator-mode");
const value = (page: Page, form: string) =>
  page
    .locator("#chmod-calculator-result tr", {
      has: page.getByRole("rowheader", { name: form, exact: true }),
    })
    .locator("td");

test("ticks, presets and typed modes stay in step", async ({ page }) => {
  const errors = collectErrors(page);
  const violations = await watchViolations(page);
  await openTool(page, PATH);
  await expect(value(page, "Octal")).toHaveText("644");
  await expect(value(page, "Symbolic")).toHaveText("rw-r--r--");

  await page.getByRole("group", { name: "Owner (u)" }).getByLabel("Execute").check();
  await expect(box(page)).toHaveValue("744");
  await expect(value(page, "ls -l (file)")).toHaveText("-rwxr--r--");

  await page.getByRole("button", { name: /^755/ }).click();
  await expect(value(page, "chmod command")).toHaveText("chmod 755 file");
  await expect(value(page, "chmod symbolic command")).toHaveText("chmod u=rwx,g=rx,o=rx file");
  await expect(
    page.getByRole("group", { name: "Others (o)" }).getByLabel("Write"),
  ).not.toBeChecked();

  await box(page).fill("drwxr-x---");
  await expect(value(page, "Octal")).toHaveText("750");
  await expect(page.locator("#chmod-calculator-words")).toContainText("Others: no access.");
  expect(errors).toEqual([]);
  expect(await violations()).toEqual([]);
});

test("a symbolic change applies to the mode before it", async ({ page }) => {
  await openTool(page, PATH);
  await box(page).fill("u+x");
  await expect(value(page, "Octal")).toHaveText("744");
  await expect(page.locator("#chmod-calculator-base")).toHaveText(
    "Applied to 644 (rw-r--r--), the mode before this change.",
  );
  await box(page).fill("go-r");
  await expect(value(page, "Octal")).toHaveText("600");
});

test("special bits and the world-writable warning", async ({ page }) => {
  await openTool(page, PATH);
  await box(page).fill("1777");
  await expect(value(page, "Symbolic")).toHaveText("rwxrwxrwt");
  await expect(page.getByLabel("Sticky")).toBeChecked();
  await expect(page.locator(".ni-alert")).toContainText("Others can write");
  await page.getByLabel("Sticky").uncheck();
  await page.getByLabel("Setuid").check();
  await expect(value(page, "Octal")).toHaveText("4777");
  await expect(value(page, "Symbolic")).toHaveText("rwsrwxrwx");
});

test("copies the command", async ({ page, browserName }) => {
  test.skip(browserName !== "chromium", "Only Chromium lets a test grant clipboard access");
  await page.context().grantPermissions(["clipboard-write"]);
  await openTool(page, PATH);
  await page.getByRole("button", { name: "Copy command", exact: true }).click();
  await expect(page.locator("#chmod-calculator-message")).toHaveText(
    "The command copied to the clipboard.",
  );
});

test("refuses a bad mode and says why", async ({ page }) => {
  await openTool(page, PATH);
  await box(page).fill("758");
  await expect(page.locator(".ni-field__error")).toContainText(
    `"758" is not octal: each digit is 0 to 7.`,
  );
  await box(page).fill("a+X");
  await expect(page.locator(".ni-field__error")).toContainText("depends on the file itself");
});

for (const theme of ["light", "dark"] as const) {
  test(`axe finds no violations, ${theme} theme`, async ({ page }) => {
    await useTheme(page, theme);
    await openTool(page, PATH);
    await box(page).fill("4777");
    await expect(page.locator(".ni-alert").first()).toBeVisible();
    await expectNoAxeViolations(page);
  });
}

test("structured data and Quick facts match the page and the manifest", async ({ page }) => {
  await openTool(page, PATH);
  await expectStructuredData(page, manifest, PATH);
  await expectQuickFacts(page, manifest);
});
