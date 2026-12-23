import { expect, type Page, test } from "@playwright/test";
import manifest from "../../../tools/generators/coin-flip/tool.config";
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

// Coin Flip against `wrangler dev` (real CSP and headers): flips land on a side, many coins add up,
// a match ends when it is won, renamed sides reach the page and the file, and the odds are exact.

test.use({ baseURL: edgeURL });

const PATH = "/coin-flip/";
const flipButton = (page: Page) => page.locator("#coin-flip-flip");
const stat = (page: Page, id: string) => page.locator(`[data-stat="${id}"] dd`);
const odds = (page: Page, id: string) => page.locator(`[data-odds="${id}"] dd`);

/** Flips once and waits until round `n` has landed. */
async function flipOnce(page: Page, n: number) {
  await flipButton(page).click();
  await expect(page.locator("#coin-flip-result")).toHaveAttribute("data-round", String(n));
}

test("single flips land on a side and are counted", async ({ page }) => {
  const errors = collectErrors(page);
  const violations = await watchViolations(page);
  await openTool(page, PATH);
  let heads = 0;
  for (let i = 1; i <= 4; i += 1) {
    await flipOnce(page, i);
    const side = await page.locator("#coin-flip-result").textContent();
    expect(["Heads", "Tails"]).toContain(side);
    if (side === "Heads") heads += 1;
  }
  await expect(stat(page, "flips")).toHaveText("4");
  await expect(stat(page, "heads")).toHaveText(String(heads));
  await expect(stat(page, "tails")).toHaveText(String(4 - heads));
  expect(errors).toEqual([]);
  expect(await violations()).toEqual([]);
});

test("the coin shows the side that landed", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await openTool(page, PATH);
  for (let i = 1; i <= 6; i += 1) {
    await flipOnce(page, i);
    const side = await page.locator("#coin-flip-result").textContent();
    const angle = await page
      .locator('[style*="rotateY"]')
      .evaluate((node) =>
        Number(/rotateY\((\d+)deg\)/.exec((node as HTMLElement).style.transform)?.[1]),
      );
    expect(angle % 360).toBe(side === "Heads" ? 0 : 180);
  }
});

test("many coins add up, with renamed sides in the page and the file", async ({ page }) => {
  await openTool(page, PATH);
  await page.locator("summary", { hasText: "Name the two sides" }).click();
  await page.getByLabel("First side").fill("Pizza");
  await page.getByLabel("Second side").fill("Curry, hot");
  await page.getByLabel("Coins to flip").fill("50");
  await flipOnce(page, 1);
  const text = (await page.locator("#coin-flip-result").textContent()) ?? "";
  const match = /^(\d+) Pizza, (\d+) Curry, hot$/.exec(text);
  expect(Number(match?.[1]) + Number(match?.[2])).toBe(50);
  await expect(page.getByRole("list", { name: "Each flip in order" }).locator("li")).toHaveCount(
    50,
  );
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Save as CSV" }).click();
  const stream = await (await download).createReadStream();
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(chunk as Buffer);
  const lines = Buffer.concat(chunks).toString("utf8").trimEnd().split("\r\n");
  expect(lines).toHaveLength(51);
  expect(lines.filter((line) => line.endsWith(",Pizza"))).toHaveLength(Number(match?.[1]));
  expect(lines.filter((line) => line.endsWith(',"Curry, hot"'))).toHaveLength(Number(match?.[2]));
});

test("a best of 3 ends when one side has two", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await openTool(page, PATH);
  await page.getByLabel("Play").selectOption("3");
  await expect(page.getByLabel("Coins to flip")).toHaveCount(0);
  await flipOnce(page, 1);
  await flipOnce(page, 2);
  if ((await flipButton(page).textContent()) === "Flip") await flipOnce(page, 3);
  await expect(page.locator("#coin-flip-match")).toHaveText(
    /^(Heads|Tails) wins the best of 3, 2 to [01]\.$/,
  );
  await flipButton(page).click();
  await expect(page.locator("#coin-flip-match")).toHaveText("Heads 0, Tails 0. First to 2 wins.");
});

test("gives the exact odds and refuses impossible ones", async ({ page }) => {
  await openTool(page, PATH);
  await expect(odds(page, "at-least")).toHaveText("17.19%");
  await expect(odds(page, "streak")).toHaveText("21.68%");
  await page.getByLabel("Number of flips").fill("100");
  await page.getByLabel("Streak of either side").fill("7");
  await expect(odds(page, "streak")).toHaveText("54.23%");
  await page.getByLabel("Number of flips").fill("5");
  await expect(page.locator(".ni-field__error")).toHaveText(["Enter 0 to 5.", "Enter 1 to 5."]);
  await page.getByLabel("Coins to flip").fill("1001");
  await expect(flipButton(page)).toBeDisabled();
});

for (const theme of ["light", "dark"] as const) {
  test(`axe finds no violations, ${theme} theme`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await useTheme(page, theme);
    await openTool(page, PATH);
    await page.locator("summary", { hasText: "Name the two sides" }).click();
    await page.getByLabel("Coins to flip").fill("20");
    await flipOnce(page, 1);
    await page.locator("summary", { hasText: "Rounds, latest first" }).click();
    await expect(page.locator("#coin-flip-history li")).toHaveCount(1);
    await expectNoAxeViolations(page);
  });
}

test("structured data and Quick facts match the page and the manifest", async ({ page }) => {
  await openTool(page, PATH);
  await expectStructuredData(page, manifest, PATH);
  await expectQuickFacts(page, manifest);
});
