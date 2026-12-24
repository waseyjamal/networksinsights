import { readFileSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import manifest from "../../../tools/generators/address-label-maker/tool.config";
import { edgeURL } from "./edge";
import { collectErrors } from "./helpers";
import { pdfPlaces } from "./support/pdf-places";
import { numberCell, testWorkbook, textCell } from "./support/test-workbook";
import {
  expectNoAxeViolations,
  expectQuickFacts,
  expectStructuredData,
  openTool,
  useTheme,
  watchViolations,
} from "./tool-page";

// Address Label Maker against `wrangler dev` (real CSP and headers). The saved PDF is read back in
// Node, and every line of text must start where its label starts, in millimetres.

test.use({ baseURL: edgeURL });

const PATH = "/address-label-maker/";
const facts = (page: Page) => page.locator("#address-label-maker-facts");
const addresses = (page: Page) => page.getByLabel("Addresses", { exact: true });

async function save(page: Page, name: string) {
  const [saved] = await Promise.all([
    page.waitForEvent("download", { timeout: 30_000 }),
    page.getByRole("button", { name }).click(),
  ]);
  return { name: saved.suggestedFilename(), bytes: readFileSync((await saved.path()) ?? "") };
}

test("prints pasted addresses on the labels chosen, to a tenth of a millimetre", async ({
  page,
}) => {
  const errors = collectErrors(page);
  const violations = await watchViolations(page);
  await openTool(page, PATH);
  await expect(page.getByRole("button", { name: "Download labels (PDF)" })).toBeDisabled();
  await addresses(page).fill(
    "Asha Rao\n12 MG Road\nPune 411001\n\nकमला देवी\nदिल्ली\n\nImran Khan\nAgra",
  );
  await page.getByLabel("Start at label").fill("20");
  await expect(facts(page)).toHaveText("3 labels on 2 sheets.", { timeout: 30_000 });
  const { name, bytes } = await save(page, "Download labels (PDF)");
  expect(name).toBe("address-labels.pdf");
  const [first, second] = await pdfPlaces(bytes);
  expect(first?.width).toBeCloseTo(210, 0);
  // Label 20 is the second of the last row: 7.25 + 66 mm from the left, and 3 mm into the label.
  const asha = first?.texts.find((text) => text.text.startsWith("Asha"));
  expect(asha?.x).toBeCloseTo(7.25 + 66 + 3, 1);
  expect(asha?.y).toBeGreaterThan(15.15 + 6 * 38.1 + 3);
  expect(asha?.y).toBeLessThan(15.15 + 7 * 38.1 - 3);
  expect(first?.texts.filter((text) => text.x > 7.25 + 132)).not.toHaveLength(0);
  const imran = second?.texts.find((text) => text.text.startsWith("Imran"));
  expect(imran?.x).toBeCloseTo(7.25 + 3, 1);
  expect(imran?.y).toBeLessThan(15.15 + 38.1);

  await page.getByLabel("Shift right (mm)").fill("-1.5");
  await expect(facts(page)).toHaveText("3 labels on 2 sheets.");
  const moved = await pdfPlaces((await save(page, "Download labels (PDF)")).bytes);
  expect(moved[0]?.texts.find((text) => text.text.startsWith("Asha"))?.x).toBeCloseTo(
    7.25 + 66 + 3 - 1.5,
    1,
  );
  expect(errors).toEqual([]);
  expect(await violations()).toEqual([]);
});

test("makes the lines from the columns of an Excel file, and lists what does not fit", async ({
  page,
}) => {
  await openTool(page, PATH);
  const people: [string, string, string, string, number][] = [
    ["Asha Rao", "12 MG Road", "Pune", "Maharashtra", 411001],
    ["Ravi", `${"A very long address with many words in it ".repeat(30)}end`, "Agra", "", 282001],
    ["ராஜா", "5 Beach Road", "Chennai", "Tamil Nadu", 600001],
    ["José", "4 Rua Nova", "Goa", "", 403001],
  ];
  const head = ["Name", "Address", "City", "State", "PIN code"];
  const xml = [head, ...people]
    .map(
      (row, r) =>
        `<row r="${r + 1}">${row
          .map((value, c) => {
            const ref = `${"ABCDE"[c]}${r + 1}`;
            return typeof value === "number" ? numberCell(ref, value) : textCell(ref, value);
          })
          .join("")}</row>`,
    )
    .join("");
  await page.locator("#address-label-maker-list-file").setInputFiles({
    name: "people.xlsx",
    mimeType: "application/octet-stream",
    buffer: testWorkbook([{ name: "People", xml: `<sheetData>${xml}</sheetData>` }]),
  });
  await expect(page.getByLabel("The first row holds the names")).toBeChecked();
  const lines = page.getByLabel("Lines of each label");
  await expect(lines).toHaveValue("{Name}\n{Address}\n{City}, {State} {PIN code}");
  await expect(facts(page)).toHaveText("2 labels on 1 sheet.", { timeout: 30_000 });
  await expect(page.locator("#address-label-maker-problems")).toContainText("2 addresses are left");
  const table = page.locator("#address-label-maker-problem-table");
  await expect(table).toContainText("too long for this label");
  await expect(table).toContainText("Tamil letters");

  await lines.fill("{Name}\n{Town}");
  await expect(page.getByText("No column is called Town.")).toBeVisible();
  await lines.fill("{Name}\n{City}, {State} {PIN code}\nINDIA");
  await expect(facts(page)).toHaveText("3 labels on 1 sheet.");
  const { bytes } = await save(page, "Download labels (PDF)");
  const texts = (await pdfPlaces(bytes))[0]?.texts.map((text) => text.text) ?? [];
  expect(texts.join("|")).toContain("Pune, Maharashtra 411001");
  // No state: no comma is left behind.
  expect(texts.join("|")).toContain("Goa 403001");
});

test("fills the sheet with one address, and refuses a wrong sheet", async ({ page }) => {
  await openTool(page, PATH);
  await addresses(page).fill("Asha Rao\n12 MG Road\nPune 411001");
  await page.getByLabel("Label sheet").selectOption("us-30");
  await expect(facts(page)).toHaveText("30 labels on 1 sheet.", { timeout: 30_000 });
  await page.getByLabel("Label sheet").selectOption("custom");
  await expect(facts(page)).toHaveText("24 labels on 1 sheet.");
  await page.getByLabel("Label width (mm)").fill("90");
  await expect(page.getByText("so labels would overlap")).toBeVisible();
  await expect(page.getByRole("button", { name: "Download labels (PDF)" })).toBeDisabled();
});

for (const theme of ["light", "dark"] as const) {
  test(`axe finds no violations with a list and its preview, ${theme} theme`, async ({ page }) => {
    await useTheme(page, theme);
    await openTool(page, PATH);
    await addresses(page).fill("Asha Rao\tPune\nராஜா\tChennai");
    await expect(page.locator("#address-label-maker-problem-table")).toBeVisible({
      timeout: 30_000,
    });
    await expectNoAxeViolations(page);
  });
}

test("structured data and Quick facts are the manifest's", async ({ page }) => {
  await openTool(page, PATH);
  await expectStructuredData(page, manifest, PATH);
  await expectQuickFacts(page, manifest);
});
