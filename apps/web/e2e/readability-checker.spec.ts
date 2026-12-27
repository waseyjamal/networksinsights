import { expect, type Page, test } from "@playwright/test";
import manifest from "../../../tools/text/readability-checker/tool.config";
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

// Readability Checker against `wrangler dev` (real CSP and headers): the scores its page quotes, long
// sentences with their hard words marked, a text that is not English, and a whole book at once.

test.use({ baseURL: edgeURL });

const PATH = "/readability-checker/";
const box = (page: Page) => page.getByRole("textbox", { name: "Your text" });
const stat = (page: Page, id: string) => page.locator(`[data-stat="${id}"] dd`);

const LONG =
  "The committee, which had met every week since the beginning of the year in the small hall behind the library, naturally decided to write a considerable report about all of the questions that nobody had asked. It was read. Nobody replied.";

test("scores the examples of its page as you type", async ({ page }) => {
  const errors = collectErrors(page);
  const violations = await watchViolations(page);
  await openTool(page, PATH);
  await expect(page.locator("#readability-checker-results")).toHaveCount(0);

  await box(page).fill("The cat sat on the mat");
  await expect(stat(page, "ease")).toHaveText("116.1");
  await expect(page.locator("#readability-checker-summary")).toContainText("Very easy.");
  await expect(page.locator("#readability-checker-short")).toContainText("6 words are too few");

  await box(page).fill("Organisational responsibilities necessitate comprehensive documentation");
  await expect(stat(page, "ease")).toHaveText("-221.2");
  await expect(stat(page, "hard")).toHaveText("100.0%");
  await expect(page.locator("#readability-checker-table tbody tr")).toHaveCount(5);

  await page.getByRole("button", { name: "Clear text" }).click();
  await expect(page.locator("#readability-checker-results")).toHaveCount(0);
  expect(errors).toEqual([]);
  expect(await violations()).toEqual([]);
});

test("shows the long sentence with its hard words marked, and the words used most", async ({
  page,
}) => {
  await openTool(page, PATH);
  await box(page).fill(LONG);
  await expect(page.locator("#readability-checker-long")).toContainText("1 sentence has more than");
  await expect(page.locator("#readability-checker-long-0")).toContainText("The committee, which");
  await expect(page.locator("#readability-checker-long-0 mark")).toHaveText([
    "committee",
    "library",
    "naturally",
    "considerable",
    "nobody",
  ]);
  await expect(page.locator("#readability-checker-words tbody th")).toHaveCount(5);
});

test("shows no scores for a text that is not English", async ({ page }) => {
  await openTool(page, PATH);
  await box(page).fill("यह वाक्य हिंदी में लिखा गया है। यह दूसरा वाक्य है।");
  await expect(page.locator(".ni-alert")).toContainText("This does not look like English");
  await expect(page.locator("#readability-checker-results")).toHaveCount(0);
});

test("takes a whole book without freezing the page", async ({ page }) => {
  await openTool(page, PATH);
  await box(page).evaluate((node: HTMLTextAreaElement, sentence) => {
    const text = `${sentence} `.repeat(2000);
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set?.call(node, text);
    node.dispatchEvent(new Event("input", { bubbles: true }));
  }, LONG);
  await expect(page.locator("#readability-checker-counts")).toContainText("6,000 sentences", {
    timeout: 20_000,
  });
  await expect(page.locator("#readability-checker-long")).toContainText(
    "The 15 longest are shown.",
  );
});

for (const theme of ["light", "dark"] as const) {
  test(`has no axe violations with results on show in ${theme}`, async ({ page }) => {
    await useTheme(page, theme);
    await openTool(page, PATH);
    await box(page).fill(LONG);
    await expect(page.locator("#readability-checker-words")).toBeVisible();
    await expectNoAxeViolations(page);
  });
}

test("says the same in its structured data and Quick facts", async ({ page }) => {
  await openTool(page, PATH);
  await expectStructuredData(page, manifest, PATH);
  await expectQuickFacts(page, manifest);
});
