import { expect, type Page, test } from "@playwright/test";
import { NO_PICTURE } from "../../../packages/tool-sdk/src/chart-worker";
import { NO_WORDS } from "../../../tools/generators/word-search-crossword-maker/logic";
import manifest from "../../../tools/generators/word-search-crossword-maker/tool.config";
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

// Word Search and Crossword Maker against `wrangler dev` (real CSP and headers): the PDF really holds
// the puzzle and its answers, a word without a place is named, and the puzzle is kept.

test.use({ baseURL: edgeURL });

const ID = "word-search-crossword-maker";
const PATH = `/${ID}/`;
const at = (page: Page, part: string) => page.locator(`#${ID}-${part}`);
const CLUES =
  "planet: It goes around a star\nmoon: It goes around a planet\ncomet: It has a tail\nstar: It shines";

/**
 * Waits for the picture, and says whether there is one. Playwright's WebKit on Windows cannot draw in a
 * worker: only there may the page say so instead. The PDF is made all the same.
 */
async function drawn(page: Page) {
  const picture = at(page, "chart").locator("img");
  const without = page.getByText("This browser cannot show the picture here");
  const webkit = page.context().browser()?.browserType().name() === "webkit";
  await expect(webkit ? picture.or(without) : picture).toBeVisible({ timeout: 60_000 });
  return picture.isVisible();
}

async function make(page: Page) {
  await at(page, "words").fill(CLUES);
  await drawn(page);
}

test("a word search with its answers on the second page", async ({ page }) => {
  const errors = collectErrors(page);
  const violations = await watchViolations(page);
  await openTool(page, PATH);
  await at(page, "words").fill("planet");
  await expect(at(page, "problem")).toHaveText(NO_WORDS);
  await make(page);
  await expect(page.getByText("Word search with 4 words")).toBeVisible();
  await at(page, "heading").fill("Space");
  await at(page, "size").selectOption("12");
  const { name, bytes } = await save(page, "Download PDF");
  expect(name).toBe("Space.pdf");
  const pages = await pdfPlaces(bytes);
  expect(pages).toHaveLength(2);
  const texts = pages.map((one) => one.texts.map((text) => text.text));
  for (const sheet of texts) {
    // Twelve by twelve squares with a letter each, and the list of words.
    expect(sheet.filter((text) => /^[A-Z]$/.test(text))).toHaveLength(144);
    for (const word of ["Space", "planet", "moon", "comet", "star"]) expect(sheet).toContain(word);
  }
  expect(texts[0]).not.toContain("Answers");
  expect(texts[1]).toContain("Answers");
  expect(errors).toEqual([]);
  expect(await violations()).toEqual([]);
});

test("a crossword with its clues, and a word that crosses nothing is named", async ({ page }) => {
  await openTool(page, PATH);
  await make(page);
  await at(page, "kind").selectOption("crossword");
  await expect(page.getByText("Crossword with 4 words")).toBeVisible();
  await at(page, "words").fill(`${CLUES}\nfizz: Bubbles`);
  await expect(page.getByText(/^Left out, because they share no letter.*: fizz\./)).toBeVisible();
  const [puzzle, answers] = await pdfPlaces((await save(page, "Download PDF")).bytes);
  const words = puzzle?.texts.map((one) => one.text) ?? [];
  for (const text of ["Across", "Down", "It has a tail (5)"]) expect(words).toContain(text);
  expect(words.filter((text) => /^[A-Z]$/.test(text))).toEqual([]);
  const letters = answers?.texts.filter((one) => /^[A-Z]$/.test(one.text)) ?? [];
  // 6 + 4 + 5 + 4 letters, less one for each crossing, and four words need three.
  expect(letters.length).toBeLessThanOrEqual(16);
  expect(letters.length).toBeGreaterThan(10);
});

test("Hindi words, pictures of the puzzle and its answers, and another arrangement", async ({
  page,
}) => {
  await openTool(page, PATH);
  await at(page, "words").fill("सूरज\nचंद्रमा\nपृथ्वी\nमंगल");
  if (!(await drawn(page))) {
    await page.getByRole("button", { name: "Puzzle as PNG" }).click();
    await expect(page.getByText(NO_PICTURE)).toBeVisible();
    return;
  }
  const puzzle = await save(page, "Puzzle as PNG");
  const answers = await save(page, "Answers as PNG");
  expect([puzzle.name, answers.name]).toEqual(["word-search.png", "word-search-answers.png"]);
  for (const { bytes } of [puzzle, answers])
    expect([...bytes.subarray(1, 4)]).toEqual([0x50, 0x4e, 0x47]);
  expect(puzzle.bytes.equals(answers.bytes)).toBe(false);
  // The same choices give the same puzzle; the button gives another one.
  expect((await save(page, "Puzzle as PNG")).bytes.equals(puzzle.bytes)).toBe(true);
  await page.getByRole("button", { name: "Another puzzle" }).click();
  expect((await save(page, "Puzzle as PNG")).bytes.equals(puzzle.bytes)).toBe(false);
});

test("the puzzle is kept until it is deleted, and travels in a file", async ({ page }) => {
  await expectKeptWork(
    page,
    ID,
    () => make(page),
    () => expect(at(page, "words")).toHaveValue(CLUES),
  );
});

for (const theme of ["light", "dark"] as const) {
  test(`axe finds no violations with a puzzle, ${theme} theme`, async ({ page }) => {
    await useTheme(page, theme);
    await openTool(page, PATH);
    await make(page);
    await expectNoAxeViolations(page);
  });
}

test("structured data and Quick facts are the manifest's", async ({ page }) => {
  await openTool(page, PATH);
  await expectStructuredData(page, manifest, PATH);
  await expectQuickFacts(page, manifest);
});
