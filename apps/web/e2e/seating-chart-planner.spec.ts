import { expect, type Page, test } from "@playwright/test";
import manifest from "../../../tools/generators/seating-chart-planner/tool.config";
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

// Seating Chart Planner against `wrangler dev` (real CSP and headers): everyone gets a seat, rules are
// kept or named, tables move with the mouse and the keys, and the PDF lists every guest.

test.use({ baseURL: edgeURL });

const ID = "seating-chart-planner";
const PATH = `/${ID}/`;
const at = (page: Page, part: string) => page.locator(`#${ID}-${part}`);

const room = (page: Page) => at(page, "room");
const GUESTS = [
  ["Name", "Group", "Meal"],
  ["Asha Rao", "Family", "Vegetarian"],
  ["Imran Khan", "Family", ""],
  ["कमला देवी", "Family", ""],
  ["Mei Lin", "Work", ""],
  ["Tom Hill", "Work", ""],
  ["Zoe Diaz", "Work", ""],
];

async function make(page: Page) {
  await at(page, "count").fill("2");
  await at(page, "seats").fill("4");
  await page.getByRole("button", { name: "Set up the room" }).click();
  await at(page, "list").fill(GUESTS.map((row) => row.join("\t")).join("\n"));
  await page.getByRole("button", { name: "Add these guests" }).click();
  await expect(at(page, "note")).toHaveText("6 guests added.");
  await expect(room(page).getByRole("button")).toHaveCount(2, { timeout: 60_000 });
}
const seatAll = async (page: Page) => {
  await page.getByRole("button", { name: "Seat the guests for me" }).click();
  await expect(at(page, "count-line")).toContainText("6 of 6 guests have a seat.");
};

test("seats a list by its groups, and the PDF has the room and both lists", async ({ page }) => {
  const errors = collectErrors(page);
  const violations = await watchViolations(page);
  await openTool(page, PATH);
  await make(page);
  await seatAll(page);
  await expect(room(page).getByRole("button", { name: /3 of 4 seats taken/ })).toHaveCount(2);
  await at(page, "heading").fill("Dinner");
  const { name, bytes } = await save(page, "Download PDF");
  expect(name).toBe("Dinner.pdf");
  const pages = await pdfPlaces(bytes);
  expect(pages).toHaveLength(3);
  const [plan, tables, names] = pages.map((one) => one.texts.map((text) => text.text).join(" "));
  for (const guest of ["Asha", "Imran", "कमला", "Mei", "Tom", "Zoe"])
    for (const text of [plan, tables, names]) expect(text).toContain(guest);
  expect(tables).toContain("Vegetarian");
  expect(errors).toEqual([]);
  expect(await violations()).toEqual([]);
});

test("rules come first, and one that is broken by hand is named", async ({ page }) => {
  await openTool(page, PATH);
  await make(page);
  await page.locator("summary", { hasText: "Who sits together" }).click();
  const rule = async (a: number, kind: string, b: number) => {
    await at(page, "rule-a").selectOption({ index: a });
    await at(page, "rule-kind").selectOption(kind);
    await at(page, "rule-b").selectOption({ index: b });
    await page.getByRole("button", { name: "Add this rule" }).click();
  };
  await rule(1, "apart", 2);
  await rule(1, "together", 4);
  await seatAll(page);
  await expect(at(page, "broken")).toHaveCount(0);
  const table = async (index: number) => {
    await at(page, "guest").selectOption({ index });
    return at(page, "guest-table").inputValue();
  };
  const asha = await table(1);
  expect(await table(4)).toBe(asha);
  expect(await table(2)).not.toBe(asha);
  // A table that is full takes nobody, so it gets another seat first.
  await at(page, "table").selectOption(asha);
  await at(page, "table-seats").selectOption("5");
  await at(page, "guest-table").selectOption(asha);
  await expect(at(page, "broken")).toHaveText("Asha Rao and Imran Khan should sit apart.");
});

test("a table moves with the arrow keys and with the mouse", async ({ page }) => {
  await openTool(page, PATH);
  await make(page);
  const table = room(page).getByRole("button").first();
  /** Where the table is on the screen, and how far down the room, however the page is scrolled. */
  const box = async () => {
    const [found, walls] = [await table.boundingBox(), await room(page).boundingBox()];
    if (!found || !walls) throw new Error("The table is not there.");
    return { ...found, down: found.y - walls.y };
  };
  await table.focus();
  const start = await box();
  await page.keyboard.press("ArrowDown");
  await expect.poll(async () => (await box()).down).toBeGreaterThan(start.down);
  await expect(at(page, "table")).toHaveValue("1");

  await table.scrollIntoViewIfNeeded();
  const from = await box();
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2 + 25, { steps: 5 });
  await page.mouse.up();
  await expect.poll(async () => (await box()).down).toBeGreaterThan(from.down + 10);
  await page.getByRole("button", { name: "Undo" }).click();
  await page.getByRole("button", { name: "Undo" }).click();
  await expect.poll(async () => Math.abs((await box()).down - start.down)).toBeLessThan(1);
});

test("the plan is kept until it is deleted, and travels in a file", async ({ page }) => {
  await expectKeptWork(
    page,
    ID,
    async () => {
      await make(page);
      await seatAll(page);
    },
    () => expect(at(page, "count-line")).toContainText("6 of 6 guests have a seat."),
  );
});

for (const theme of ["light", "dark"] as const) {
  test(`axe finds no violations while someone works, ${theme} theme`, async ({ page }) => {
    await useTheme(page, theme);
    await openTool(page, PATH);
    await make(page);
    await seatAll(page);
    await at(page, "table").selectOption("1");
    await at(page, "guest").selectOption({ index: 1 });
    await expectNoAxeViolations(page);
  });
}

test("structured data and Quick facts are the manifest's", async ({ page }) => {
  await openTool(page, PATH);
  await expectStructuredData(page, manifest, PATH);
  await expectQuickFacts(page, manifest);
});
