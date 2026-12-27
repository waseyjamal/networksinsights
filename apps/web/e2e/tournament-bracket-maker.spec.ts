import { expect, type Page, test } from "@playwright/test";
import manifest from "../../../tools/generators/tournament-bracket-maker/tool.config";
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

// Tournament Bracket Maker against `wrangler dev` (real CSP and headers): scores move the winners on,
// a corrected score takes back what followed from it, and the PDF shows the finished bracket.

test.use({ baseURL: edgeURL });

const ID = "tournament-bracket-maker";
const PATH = `/${ID}/`;
const at = (page: Page, part: string) => page.locator(`#${ID}-${part}`);

const chart = (page: Page) => at(page, "chart");

async function make(page: Page) {
  await at(page, "teams").fill("Lions\nTigers\nBears\nकोलकाता");
  await expect(chart(page).getByRole("button")).toHaveCount(3, { timeout: 60_000 });
}

async function score(page: Page, match: string, a: string, b: string) {
  await at(page, "match").selectOption(match);
  await at(page, "score-a").fill(a);
  await at(page, "score-b").fill(b);
}

test("plays a knockout to its winner, and the PDF shows it", async ({ page }) => {
  const errors = collectErrors(page);
  const violations = await watchViolations(page);
  await openTool(page, PATH);
  await make(page);
  // The first two seeds are kept apart until the final.
  await expect(
    chart(page).getByRole("button", { name: "Match 1, Semi-finals: Lions against कोलकाता" }),
  ).toBeVisible();
  await at(page, "match").selectOption("W2-1");
  await expect(at(page, "wait")).toBeVisible();
  await score(page, "W1-1", "2", "1");
  await score(page, "W1-2", "0", "0");
  await page.getByRole("button", { name: "Bears won" }).click();
  await score(page, "W2-1", "1", "3");
  await expect(at(page, "winner")).toHaveText("Bears has won.");

  await at(page, "heading").fill("Summer Cup");
  const { name, bytes } = await save(page, "Download PDF");
  // WebKit on Linux writes spaces in file names as underscores.
  expect(name).toMatch(/^Summer[ _]Cup\.pdf$/);
  const [sheet] = await pdfPlaces(bytes);
  const bears = sheet?.texts.filter((one) => one.text === "Bears") ?? [];
  // In the semi-final, the final and as the winner, each further to the right.
  expect(bears).toHaveLength(3);
  expect(bears.map((one) => one.x)).toEqual(bears.map((one) => one.x).sort((a, b) => a - b));

  // Another winner in the first match takes back the final.
  await score(page, "W1-2", "4", "0");
  await expect(at(page, "winner")).toHaveCount(0);
  await expect(
    chart(page).getByRole("button", { name: "Match 3, Final: Lions against Tigers" }),
  ).toBeVisible();
  expect(errors).toEqual([]);
  expect(await violations()).toEqual([]);
});

test("double elimination and a round robin with its table", async ({ page }) => {
  await openTool(page, PATH);
  await make(page);
  await at(page, "kind").selectOption("double");
  await expect(chart(page).getByRole("button")).toHaveCount(7);
  await expect(chart(page).getByRole("button", { name: /Losers' round 1/ })).toHaveCount(1);
  await at(page, "kind").selectOption("league");
  await expect(chart(page).getByRole("button")).toHaveCount(6);
  await score(page, "R1-1", "3", "3");
  await expect(page.getByText("A draw.")).toBeVisible();
  const [sheet] = await pdfPlaces((await save(page, "Download PDF")).bytes);
  const words = sheet?.texts.map((one) => one.text) ?? [];
  for (const word of ["Played", "Points", "Round 3", "3–3"]) expect(words).toContain(word);
});

test("a draw at random keeps everyone, and the keyboard goes through the matches", async ({
  page,
}) => {
  await openTool(page, PATH);
  await make(page);
  await page.getByRole("button", { name: "Draw the order at random" }).click();
  const drawn = (await at(page, "teams").inputValue()).split("\n");
  expect([...drawn].sort()).toEqual(["Bears", "Lions", "Tigers", "कोलकाता"]);
  await chart(page).getByRole("button").first().focus();
  await page.keyboard.press("ArrowRight");
  await expect(at(page, "match")).toHaveValue("W2-1");
});

test("the tournament is kept until it is deleted, and travels in a file", async ({ page }) => {
  await expectKeptWork(
    page,
    ID,
    async () => {
      await make(page);
      await score(page, "W1-1", "2", "1");
    },
    async () => {
      await expect(at(page, "teams")).toHaveValue("Lions\nTigers\nBears\nकोलकाता");
      await expect(
        chart(page).getByRole("button", { name: /Lions against .*, 2 to 1$/ }),
      ).toBeVisible({ timeout: 60_000 });
    },
  );
});

for (const theme of ["light", "dark"] as const) {
  test(`axe finds no violations while someone works, ${theme} theme`, async ({ page }) => {
    await useTheme(page, theme);
    await openTool(page, PATH);
    await make(page);
    await score(page, "W1-1", "1", "1");
    await expect(at(page, "form")).toBeVisible();
    await expectNoAxeViolations(page);
  });
}

test("structured data and Quick facts are the manifest's", async ({ page }) => {
  await openTool(page, PATH);
  await expectStructuredData(page, manifest, PATH);
  await expectQuickFacts(page, manifest);
});
