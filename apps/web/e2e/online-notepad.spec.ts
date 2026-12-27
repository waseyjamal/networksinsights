import { readFile } from "node:fs/promises";
import { expect, type Page, test } from "@playwright/test";
import manifest from "../../../tools/text/online-notepad/tool.config";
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

// Online Notepad against `wrangler dev` (real CSP and headers): notes are kept in this browser
// under the tool's own key and come back after a reload, two tabs stay in step, Delete all notes
// leaves nothing behind, .txt files go out and come in, and find and replace treats text as text.
// Each test has a fresh browser context, so it starts with no notes.

test.use({ baseURL: edgeURL });

const PATH = "/online-notepad/";
const KEY = "ni-tool-online-notepad";
const editor = (page: Page) => page.locator("#online-notepad-text");
const status = (page: Page) => page.locator("#online-notepad-status");
const kept = (page: Page) => page.evaluate((key) => window.localStorage.getItem(key), KEY);

test("a note is kept on this device and comes back after a reload", async ({ page }) => {
  const errors = collectErrors(page);
  const violations = await watchViolations(page);
  await openTool(page, PATH);
  await expect(status(page)).toHaveText("Notes are kept on this device only once you type.");
  expect(await kept(page)).toBeNull();

  await editor(page).fill("Groceries\nmilk\n2 loaves of bread\neggs\ntomatoes");
  await expect(page.locator("#online-notepad-counts")).toHaveText(
    "8 words, 46 characters, 5 lines",
  );
  await expect(status(page)).toHaveAttribute("data-status", "saved");
  await expect(status(page)).toHaveText("Saved on this device just now.");
  expect(JSON.parse((await kept(page)) ?? "{}")).toMatchObject({
    version: 1,
    notes: [{ text: "Groceries\nmilk\n2 loaves of bread\neggs\ntomatoes" }],
  });

  await openTool(page, PATH);
  await expect(editor(page)).toHaveValue("Groceries\nmilk\n2 loaves of bread\neggs\ntomatoes");
  await expect(page.getByLabel("Note", { exact: true })).toHaveText("Groceries");
  expect(errors).toEqual([]);
  expect(await violations()).toEqual([]);
});

test("several notes, each named by its first line", async ({ page }) => {
  await openTool(page, PATH);
  await editor(page).fill("First note");
  await page.getByRole("button", { name: "New note" }).click();
  await expect(editor(page)).toHaveValue("");
  await expect(editor(page)).toBeFocused();
  await editor(page).fill("Second note");
  const picker = page.getByLabel("Note", { exact: true });
  await expect(picker.locator("option")).toHaveText(["Second note", "First note"]);
  await picker.selectOption({ label: "First note" });
  await expect(editor(page)).toHaveValue("First note");

  await page.getByRole("button", { name: "Delete note" }).click();
  await page.getByRole("button", { name: "Press again to delete this note" }).click();
  await expect(picker.locator("option")).toHaveText(["Second note"]);
  await expect(editor(page)).toHaveValue("Second note");
});

test("Delete all notes leaves nothing on this device", async ({ page }) => {
  await openTool(page, PATH);
  await editor(page).fill("Private plans");
  await expect(status(page)).toHaveAttribute("data-status", "saved");
  await page.getByRole("button", { name: "Delete all notes" }).click();
  await page.getByRole("button", { name: "Press again to delete every note" }).click();
  await expect(status(page)).toHaveText("Every note was deleted from this device.");
  await expect(editor(page)).toHaveValue("");
  expect(await kept(page)).toBeNull();
  await openTool(page, PATH);
  await expect(editor(page)).toHaveValue("");
  expect(await kept(page)).toBeNull();
});

test("two tabs stay in step", async ({ page, context }) => {
  await openTool(page, PATH);
  const other = await context.newPage();
  await openTool(other, PATH);
  await editor(page).fill("Written in the first tab");
  await expect(editor(other)).toHaveValue("Written in the first tab");
  await expect(other.locator("#online-notepad-notice")).toHaveText(
    "The notes were changed in another tab, so this tab now shows that version.",
  );
});

test("saves and opens .txt files", async ({ page }) => {
  await openTool(page, PATH);
  await editor(page).fill("Plan: A/B?\nship on Friday");
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Save as .txt" }).click(),
  ]);
  // The tool names it "Plan A B.txt"; WebKit on Linux turns the spaces of a download name into
  // underscores.
  expect(download.suggestedFilename()).toMatch(/^Plan[ _]A[ _]B\.txt$/);
  const path = await download.path();
  expect(await readFile(path, "utf8")).toBe("Plan: A/B?\nship on Friday");

  await page.locator("#online-notepad-file").setInputFiles({
    name: "todo.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("To do\nपुणे 👍🏽", "utf8"),
  });
  await expect(page.locator("#online-notepad-notice")).toHaveText("Opened todo.txt as a new note.");
  await expect(editor(page)).toHaveValue("To do\nपुणे 👍🏽");
  await expect(page.getByLabel("Note", { exact: true }).locator("option")).toHaveText([
    "To do",
    "Plan: A/B?",
  ]);
});

test("find and replace treats text as text", async ({ page }) => {
  await openTool(page, PATH);
  await editor(page).fill("The colour, a Colour and colourful. Price $5 (net).");
  await page.locator("summary", { hasText: "Find and replace" }).click();
  await page.getByLabel("Find", { exact: true }).fill("colour");
  await page.getByLabel("Replace with").fill("color");
  await page.getByLabel("Whole words only").check();
  await page.getByRole("button", { name: "Replace all" }).click();
  await expect(page.locator("#online-notepad-find-result")).toHaveText("Replaced 2 matches.");
  await expect(editor(page)).toHaveValue("The color, a color and colourful. Price $5 (net).");

  await page.getByLabel("Whole words only").uncheck();
  await page.getByLabel("Find", { exact: true }).fill("$5 (net)");
  await page.getByLabel("Replace with").fill("$1");
  await page.getByRole("button", { name: "Replace all" }).click();
  await expect(editor(page)).toHaveValue("The color, a color and colourful. Price $1.");

  await page.getByLabel("Find", { exact: true }).fill("dog");
  await page.getByRole("button", { name: "Find next" }).click();
  await expect(page.locator("#online-notepad-find-result")).toHaveText(
    "“dog” is not in this note.",
  );
});

test("a damaged kept value is reported, not trusted", async ({ page }) => {
  await page.addInitScript((key) => window.localStorage.setItem(key, "{broken"), KEY);
  await openTool(page, PATH);
  await expect(page.locator(".ni-alert")).toContainText("could not be read");
  await expect(editor(page)).toHaveValue("");
});

test("the privacy page names the key the notepad keeps", async ({ page }) => {
  await page.goto("/privacy/", { waitUntil: "domcontentloaded" });
  await expect(
    page.getByRole("listitem").filter({ hasText: "Online Notepad keeps your notes" }),
  ).toHaveText("Online Notepad keeps your notes, under the key ni-tool-online-notepad.");
});

for (const theme of ["light", "dark"] as const) {
  test(`axe finds no violations, ${theme} theme`, async ({ page }) => {
    await useTheme(page, theme);
    await openTool(page, PATH);
    await editor(page).fill("Groceries\nmilk");
    await expect(status(page)).toHaveAttribute("data-status", "saved");
    await page.locator("summary", { hasText: "Find and replace" }).click();
    await page.getByRole("button", { name: "Delete all notes" }).click();
    await expect(
      page.getByRole("button", { name: "Press again to delete every note" }),
    ).toBeVisible();
    await expectNoAxeViolations(page);
  });
}

test("structured data and Quick facts match the page and the manifest", async ({ page }) => {
  await openTool(page, PATH);
  await expectStructuredData(page, manifest, PATH);
  await expectQuickFacts(page, manifest);
  await expect(
    page.getByRole("region", { name: "Quick facts" }).locator("dd", {
      hasText: "Your notes, in this browser only, until you delete them",
    }),
  ).toBeVisible();
});
