import { expect, type Page, test } from "@playwright/test";
import manifest from "../../../tools/generators/gantt-chart-maker/tool.config";
import { edgeURL } from "./edge";
import { collectErrors } from "./helpers";
import { expectKeptWork, save } from "./support/charts";
import { pdfPlaces } from "./support/pdf-places";
import {
  expectNoAxeViolations,
  expectQuickFacts,
  expectStructuredData,
  openTool,
  useTheme,
  watchViolations,
} from "./tool-page";

// Gantt Chart Maker against `wrangler dev` (real CSP and headers): the saved PDF is read back, and a
// task that waits for another must begin where that one ends.

test.use({ baseURL: edgeURL });

const ID = "gantt-chart-maker";
const PATH = `/${ID}/`;
const at = (page: Page, part: string) => page.locator(`#${ID}-${part}`);

const LIST =
  "No\tTask\tStart\tDays\tStarts after\n1\tFind the shop\t2026-01-05\t10\t\n2\tदुकान का रंग\t\t5\t1\n3\tOpening day\t\t0\t2";
const chart = (page: Page) => at(page, "chart");

async function make(page: Page) {
  await at(page, "list").fill(LIST);
  await page.getByRole("button", { name: "Make the plan" }).click();
  await expect(chart(page).getByRole("button")).toHaveCount(3, { timeout: 60_000 });
}

test("a task moves with the one it waits for, over weekends and holidays", async ({ page }) => {
  const errors = collectErrors(page);
  const violations = await watchViolations(page);
  await openTool(page, PATH);
  await make(page);
  // Ten working days from Monday 5 January end on Friday the 16th.
  await at(page, "task").selectOption({ index: 2 });
  await expect(at(page, "dates")).toContainText("From 19 Jan 2026 to 23 Jan 2026.");
  await page.locator("summary", { hasText: "Days off and holidays" }).click();
  await at(page, "holiday").fill("2026-01-14");
  await at(page, "holiday-name").fill("Pongal");
  await page.getByRole("button", { name: "Add this holiday" }).click();
  await expect(at(page, "dates")).toContainText("From 20 Jan 2026 to 26 Jan 2026.");

  await at(page, "heading").fill("Shop opening");
  const { name, bytes } = await save(page, "Download PDF");
  // WebKit on Linux writes spaces in file names as underscores.
  expect(name).toMatch(/^Shop[ _]opening\.pdf$/);
  const [sheet, ...others] = await pdfPlaces(bytes);
  expect(others).toEqual([]);
  const texts = sheet?.texts.map((one) => one.text).join(" ") ?? "";
  for (const word of ["Shop opening", "Find the shop", "रंग", "Opening day"])
    expect(texts).toContain(word);
  const y = (text: string) => sheet?.texts.find((one) => one.text.includes(text))?.y ?? 0;
  expect(y("Find the shop")).toBeLessThan(y("रंग"));
  expect(y("रंग")).toBeLessThan(y("Opening day"));
  expect(errors).toEqual([]);
  expect(await violations()).toEqual([]);
});

test("the Excel file it saves opens here again as the same plan", async ({ page }) => {
  await openTool(page, PATH);
  await make(page);
  const { name, bytes } = await save(page, "Download Excel");
  expect(name).toMatch(/\.xlsx$/);
  await page.locator(`#${ID}-work-delete`).click();
  await page.locator(`#${ID}-work-delete`).click();
  await expect(at(page, "task")).toHaveCount(0);
  await at(page, "list-file").setInputFiles({
    name,
    mimeType: "application/octet-stream",
    buffer: bytes,
  });
  await page.getByRole("button", { name: "Make the plan" }).click();
  await at(page, "task").selectOption({ index: 2 });
  await expect(at(page, "dates")).toContainText("From 19 Jan 2026 to 23 Jan 2026.");
  await expect(page.getByRole("button", { name: "Stop waiting for Find the shop" })).toBeVisible();
});

test("the keyboard goes from task to task, and a circle is not offered", async ({ page }) => {
  await openTool(page, PATH);
  await make(page);
  await chart(page).getByRole("button").first().focus();
  await page.keyboard.press("ArrowDown");
  await expect(at(page, "name")).toHaveValue("दुकान का रंग");
  await page.keyboard.press("ArrowUp");
  await expect(at(page, "name")).toHaveValue("Find the shop");
  // Both others wait for this one, directly or not.
  await expect(at(page, "after").locator("option:not([value=''])")).toHaveCount(0);
});

test("the plan is kept until it is deleted, and travels in a file", async ({ page }) => {
  await expectKeptWork(
    page,
    ID,
    () => make(page),
    () => expect(chart(page).getByRole("button")).toHaveCount(3, { timeout: 60_000 }),
  );
});

for (const theme of ["light", "dark"] as const) {
  test(`axe finds no violations while someone works, ${theme} theme`, async ({ page }) => {
    await useTheme(page, theme);
    await openTool(page, PATH);
    await make(page);
    await at(page, "task").selectOption({ index: 2 });
    await expect(at(page, "form")).toBeVisible();
    await expectNoAxeViolations(page);
  });
}

test("structured data and Quick facts are the manifest's", async ({ page }) => {
  await openTool(page, PATH);
  await expectStructuredData(page, manifest, PATH);
  await expectQuickFacts(page, manifest);
});
