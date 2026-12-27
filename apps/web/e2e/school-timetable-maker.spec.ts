import { expect, type Page, test } from "@playwright/test";
import manifest from "../../../tools/generators/school-timetable-maker/tool.config";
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

// School Timetable Maker against `wrangler dev` (real CSP and headers): a teacher in two rooms at once
// is named, and the PDF has a page for each class or teacher with every lesson in its place.

test.use({ baseURL: edgeURL });

const ID = "school-timetable-maker";
const PATH = `/${ID}/`;
const at = (page: Page, part: string) => page.locator(`#${ID}-${part}`);

const place = (page: Page, name: string) =>
  page.getByRole("button", { name: new RegExp(`^${name}:`) });

async function lesson(page: Page, where: string, subject: string, teacher: string, room: string) {
  await place(page, where).click();
  await at(page, "subject").fill(subject);
  await at(page, "teacher").fill(teacher);
  await at(page, "room").fill(room);
}

async function make(page: Page) {
  await at(page, "classes").fill("6A, 6B");
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await lesson(page, "Monday, period 1", "Maths", "A. Rao", "12");
  await lesson(page, "Tuesday, period 3", "कला", "कमला देवी", "14");
}

test("warns of a teacher in two classes at once, and stops when it is put right", async ({
  page,
}) => {
  const errors = collectErrors(page);
  const violations = await watchViolations(page);
  await openTool(page, PATH);
  await make(page);
  await at(page, "view").selectOption({ label: "6B" });
  await lesson(page, "Monday, period 1", "Physics", "a rao", "15");
  await expect(at(page, "clashes")).toContainText("Monday, period 1");
  await expect(at(page, "clashes")).toContainText("6A and 6B");
  await expect(place(page, "Monday, period 1")).toHaveAccessibleName(/Clash$/);
  await at(page, "teacher").fill("Imran Khan");
  await expect(at(page, "clashes")).toHaveCount(0);

  await at(page, "print").selectOption("class");
  const { bytes } = await save(page, "Download PDF");
  const pages = await pdfPlaces(bytes);
  expect(pages).toHaveLength(2);
  const find = (text: string) => {
    const found = pages[0]?.texts.find((one) => one.text.includes(text));
    if (!found) throw new Error(`${text} is not in the PDF.`);
    return found;
  };
  // Under its day, and later periods lower down.
  const middle = (text: string) => find(text).x + find(text).width / 2;
  expect(middle("Maths")).toBeCloseTo(middle("Monday"), 0);
  expect(middle("कला")).toBeCloseTo(middle("Tuesday"), 0);
  expect(find("कला").y).toBeGreaterThan(find("Maths").y + 10);
  expect(errors).toEqual([]);
  expect(await violations()).toEqual([]);
});

test("makes a timetable for each teacher out of the classes'", async ({ page }) => {
  await openTool(page, PATH);
  await make(page);
  await at(page, "print").selectOption("teacher");
  const pages = await pdfPlaces((await save(page, "Download PDF")).bytes);
  expect(pages).toHaveLength(2);
  const words = pages.map((one) => one.texts.map((text) => text.text).join(" "));
  expect(words.filter((text) => text.includes("Maths"))).toHaveLength(1);
  expect(words.find((text) => text.includes("Maths"))).toContain("6A");
  expect((await save(page, "Download Excel")).name).toMatch(/\.xlsx$/);
});

test("the keyboard goes through the week", async ({ page }) => {
  await openTool(page, PATH);
  await make(page);
  await place(page, "Monday, period 1").focus();
  await page.keyboard.press("ArrowRight");
  await expect(place(page, "Tuesday, period 1")).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(place(page, "Tuesday, period 2")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(at(page, "form")).toContainText("Tuesday, period 2");
});

test("the timetables are kept until they are deleted, and travel in a file", async ({ page }) => {
  await expectKeptWork(
    page,
    ID,
    () => make(page),
    () => expect(place(page, "Monday, period 1")).toHaveAccessibleName(/Maths/),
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
