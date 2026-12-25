import { expect, type Page, test } from "@playwright/test";
import manifest from "../../../tools/generators/org-chart-maker/tool.config";
import { edgeURL } from "./edge";
import { collectErrors } from "./helpers";
import { expectKeptWork, listFile, save } from "./support/charts";
import { pdfPlaces } from "./support/pdf-places";
import {
  expectNoAxeViolations,
  expectQuickFacts,
  expectStructuredData,
  openTool,
  useTheme,
  watchViolations,
} from "./tool-page";

// Org Chart Maker against `wrangler dev` (real CSP and headers): the saved PDF is read back, and
// everyone must stand under their manager.

test.use({ baseURL: edgeURL });

const ID = "org-chart-maker";
const PATH = `/${ID}/`;
const at = (page: Page, part: string) => page.locator(`#${ID}-${part}`);

const LIST =
  "Name\tTitle\tManager\tDepartment\nAsha Rao\tDirector\t\tOffice\nImran Khan\tSales\tAsha Rao\tSales\nकमला देवी\tप्रबंधक\tAsha Rao\tOffice\nMei Lin\tSeller\tImran Khan\tSales";
const chart = (page: Page) => at(page, "chart");

async function make(page: Page) {
  await at(page, "list").fill(LIST);
  await page.getByRole("button", { name: "Make the chart" }).click();
  await expect(chart(page).getByRole("button")).toHaveCount(4, { timeout: 60_000 });
}

test("draws a pasted list as a tree, and the PDF holds everyone in the right place", async ({
  page,
}) => {
  const errors = collectErrors(page);
  const violations = await watchViolations(page);
  await openTool(page, PATH);
  await expect(page.getByRole("button", { name: "Download PDF" })).toBeDisabled();
  await make(page);
  await at(page, "heading").fill("Our team");
  const { name, bytes } = await save(page, "Download PDF");
  // WebKit on Linux writes spaces in file names as underscores.
  expect(name).toMatch(/^Our[ _]team\.pdf$/);
  const [sheet, ...others] = await pdfPlaces(bytes);
  expect(others).toEqual([]);
  expect([sheet?.width ?? 0, sheet?.height ?? 0].map((side) => Math.round(side)).sort()).toEqual([
    210, 297,
  ]);
  const place = (text: string) => {
    const found = sheet?.texts.find((one) => one.text.includes(text));
    if (!found) throw new Error(`${text} is not in the PDF.`);
    return { x: found.x + found.width / 2, y: found.y };
  };
  const [asha, imran, kamala, mei] = ["Asha Rao", "Imran Khan", "कमला", "Mei Lin"].map(place);
  expect(asha?.y).toBeLessThan(imran?.y ?? 0);
  expect(Math.abs((imran?.y ?? 0) - (kamala?.y ?? 99))).toBeLessThan(2);
  expect(mei?.y).toBeGreaterThan(imran?.y ?? 0);
  // In the order of the list, with the manager in the middle.
  expect(imran?.x).toBeLessThan(asha?.x ?? 0);
  expect(kamala?.x).toBeGreaterThan(asha?.x ?? 0);
  expect(mei?.x).toBeCloseTo(imran?.x ?? 0, 0);
  expect(errors).toEqual([]);
  expect(await violations()).toEqual([]);
});

test("reads an Excel file, and names circles and managers who are missing", async ({ page }) => {
  await openTool(page, PATH);
  await at(page, "list-file").setInputFiles(
    listFile([
      ["Employee", "Job title", "Reports to"],
      ["Ann", "Lead", "Bob"],
      ["Bob", "Lead", "Ann"],
      ["Cem", "Clerk", "Zoe"],
    ]),
  );
  await page.getByRole("button", { name: "Make the chart" }).click();
  await expect(at(page, "notes")).toContainText("in a circle");
  await expect(at(page, "notes")).toContainText("not in the list");
  await expect(at(page, "notes")).toContainText("Zoe");
  await expect(chart(page).getByRole("button")).toHaveCount(3, { timeout: 60_000 });
});

test("the keyboard goes through the chart, and changes can be undone", async ({ page }) => {
  await openTool(page, PATH);
  await make(page);
  await chart(page)
    .getByRole("button", { name: /^Asha Rao/ })
    .focus();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(at(page, "form")).toBeVisible();
  const below = await at(page, "name").inputValue();
  expect(["Imran Khan", "कमला देवी"]).toContain(below);
  await page.getByRole("button", { name: `Add someone under ${below}` }).click();
  await at(page, "name").fill("New Person");
  await expect(chart(page).getByRole("button", { name: "New Person" })).toBeVisible();
  await page.getByRole("button", { name: "Undo" }).click();
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(chart(page).getByRole("button")).toHaveCount(4);
});

test("the chart is kept until it is deleted, and travels in a file", async ({ page }) => {
  await expectKeptWork(
    page,
    ID,
    () => make(page),
    () => expect(chart(page).getByRole("button")).toHaveCount(4, { timeout: 60_000 }),
  );
});

for (const theme of ["light", "dark"] as const) {
  test(`axe finds no violations while someone works, ${theme} theme`, async ({ page }) => {
    await useTheme(page, theme);
    await openTool(page, PATH);
    await make(page);
    await chart(page)
      .getByRole("button", { name: /^Asha Rao/ })
      .click();
    await expect(at(page, "form")).toBeVisible();
    await expectNoAxeViolations(page);
  });
}

test("structured data and Quick facts are the manifest's", async ({ page }) => {
  await openTool(page, PATH);
  await expectStructuredData(page, manifest, PATH);
  await expectQuickFacts(page, manifest);
});
