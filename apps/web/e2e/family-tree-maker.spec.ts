import { expect, type Page, test } from "@playwright/test";
import manifest from "../../../tools/generators/family-tree-maker/tool.config";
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

// Family Tree Maker against `wrangler dev` (real CSP and headers): the saved PDF is read back, parents
// must stand above their children, and a GEDCOM file must bring back the family it was made of.

test.use({ baseURL: edgeURL });

const ID = "family-tree-maker";
const PATH = `/${ID}/`;
const at = (page: Page, part: string) => page.locator(`#${ID}-${part}`);

const chart = (page: Page) => at(page, "chart");
const people = (page: Page, count: number) =>
  expect(chart(page).getByRole("button")).toHaveCount(count, { timeout: 60_000 });

async function add(page: Page, relation: string, given: string, surname: string, birth: string) {
  await page.getByRole("button", { name: relation, exact: true }).click();
  await at(page, "given").fill(given);
  await at(page, "surname").fill(surname);
  await at(page, "birth").fill(birth);
}

/** Asha with her father, her husband and their daughter. */
async function make(page: Page) {
  await add(page, "Start with one person", "Asha", "Rao", "12 Jan 1950");
  const back = () => at(page, "person").selectOption({ index: 1 });
  await add(page, "Father", "कमल", "राव", "1920");
  await back();
  await add(page, "Partner", "Tom", "Hill", "1948");
  await back();
  await add(page, "Child", "Maya", "Hill", "3 March 1975");
  await people(page, 4);
}

const gedcom = (buffer: Buffer) => ({ name: "family.ged", mimeType: "text/plain", buffer });

/** The same family from a file: quicker than typing it, for tests about something else. */
const FAMILY = `0 HEAD
1 GEDC
2 VERS 5.5.1
1 CHAR UTF-8
0 @I1@ INDI
1 NAME Asha /Rao/
1 SEX F
1 BIRT
2 DATE 12 JAN 1950
1 FAMC @F1@
1 FAMS @F2@
0 @I2@ INDI
1 NAME कमल /राव/
1 SEX M
1 BIRT
2 DATE 1920
1 FAMS @F1@
0 @I3@ INDI
1 NAME Tom /Hill/
1 SEX M
1 BIRT
2 DATE 1948
1 FAMS @F2@
0 @I4@ INDI
1 NAME Maya /Hill/
1 BIRT
2 DATE 3 MAR 1975
1 FAMC @F2@
0 @F1@ FAM
1 HUSB @I2@
1 CHIL @I1@
0 @F2@ FAM
1 HUSB @I3@
1 WIFE @I1@
1 CHIL @I4@
0 TRLR
`;
async function open(page: Page) {
  await at(page, "gedcom").setInputFiles(gedcom(Buffer.from(FAMILY)));
  await people(page, 4);
}

test("draws three generations, and the PDF puts parents above their children", async ({ page }) => {
  const errors = collectErrors(page);
  const violations = await watchViolations(page);
  await openTool(page, PATH);
  await make(page);
  await at(page, "heading").fill("The Rao family");
  const { name, bytes } = await save(page, "Download PDF");
  // WebKit on Linux writes spaces in file names as underscores.
  expect(name).toMatch(/^The[ _]Rao[ _]family\.pdf$/);
  const pages = await pdfPlaces(bytes);
  expect(pages).toHaveLength(1);
  const y = (text: string) => {
    const found = pages[0]?.texts.find((one) => one.text.includes(text));
    if (!found) throw new Error(`${text} is not in the PDF.`);
    return found.y;
  };
  expect(y("कमल")).toBeLessThan(y("Asha") - 5);
  expect(Math.abs(y("Tom") - y("Asha"))).toBeLessThan(2);
  expect(y("Maya")).toBeGreaterThan(y("Asha") + 5);
  expect(errors).toEqual([]);
  expect(await violations()).toEqual([]);
});

test("a GEDCOM file goes out and brings the same family back", async ({ page }) => {
  await openTool(page, PATH);
  await make(page);
  const { name, bytes } = await save(page, "Download GEDCOM");
  expect(name).toMatch(/\.ged$/);
  const text = bytes.toString("utf8");
  expect(text).toContain("1 CHAR UTF-8");
  expect(text).toContain("2 DATE 12 JAN 1950");
  await page.locator("summary", { hasText: "Open a GEDCOM file" }).click();
  await at(page, "gedcom").setInputFiles(gedcom(bytes));
  await expect(at(page, "notes")).toBeVisible();
  await people(page, 4);
  await expect(chart(page).getByRole("button", { name: /कमल राव/ })).toBeVisible();
});

test("a GEDCOM file whose letters would come out wrong is refused, and the tree stays", async ({
  page,
}) => {
  await openTool(page, PATH);
  await open(page);
  const old = Buffer.from(
    "0 HEAD\n1 CHAR ANSEL\n0 @I1@ INDI\n1 NAME Jos\xe2e /Diaz/\n0 TRLR\n",
    "latin1",
  );
  await at(page, "gedcom").setInputFiles(gedcom(old));
  await expect(page.getByText("old ANSEL letters")).toBeVisible();
  await people(page, 4);
});

test("details of people who may be alive can be left out", async ({ page }) => {
  await openTool(page, PATH);
  await open(page);
  await at(page, "hideLiving").check();
  const texts = (await pdfPlaces((await save(page, "Download PDF")).bytes))[0]?.texts
    .map((one) => one.text)
    .join(" ");
  expect(texts).toContain("Maya");
  expect(texts).not.toContain("1975");
  expect((await save(page, "Download GEDCOM")).bytes.toString("utf8")).not.toContain("1975");
});

test("the tree is kept until it is deleted, and travels in a file", async ({ page }) => {
  await expectKeptWork(
    page,
    ID,
    () => open(page),
    () => people(page, 4),
  );
});

for (const theme of ["light", "dark"] as const) {
  test(`axe finds no violations while someone works, ${theme} theme`, async ({ page }) => {
    await useTheme(page, theme);
    await openTool(page, PATH);
    await make(page);
    await expect(at(page, "form")).toBeVisible();
    await expectNoAxeViolations(page);
  });
}

test("structured data and Quick facts are the manifest's", async ({ page }) => {
  await openTool(page, PATH);
  await expectStructuredData(page, manifest, PATH);
  await expectQuickFacts(page, manifest);
});
