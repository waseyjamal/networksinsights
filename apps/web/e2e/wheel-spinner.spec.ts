import { expect, type Page, test } from "@playwright/test";
import { parseEntries, sliceAt, slicesOf } from "../../../tools/generators/wheel-spinner/logic";
import manifest from "../../../tools/generators/wheel-spinner/tool.config";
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

// Wheel Spinner against `wrangler dev` (real CSP and headers): a spin lands on the slice it names,
// winners can leave the wheel, a wheel travels in its link, and weights and limits are explained.
// Most tests ask for reduced motion, which makes a spin finish at once.

test.use({ baseURL: edgeURL });

const PATH = "/wheel-spinner/";
const wheel = (page: Page) => page.locator("#wheel-spinner-wheel");
const winner = (page: Page) => page.locator("#wheel-spinner-winner");
const entries = (page: Page) => page.locator("#wheel-spinner-entries");

/** The label under the pointer, worked out from the wheel's rotation and its entries. */
async function underPointer(page: Page): Promise<string | undefined> {
  const rotation = Number(await wheel(page).getAttribute("data-rotation"));
  const { entries: list } = parseEntries(await entries(page).inputValue());
  return sliceAt(slicesOf(list), rotation)?.label;
}

test("a spin lands on the slice it names", async ({ page }) => {
  const errors = collectErrors(page);
  const violations = await watchViolations(page);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await openTool(page, PATH);
  await expect(wheel(page)).toHaveAccessibleName("A wheel of 6 entries");
  for (let spin = 1; spin <= 5; spin += 1) {
    await page.getByRole("button", { name: "Spin the wheel" }).click();
    await expect(winner(page)).toHaveText(/!$/);
    const label = (await winner(page).textContent())?.replace(/!$/, "");
    expect(await underPointer(page)).toBe(label);
    await expect(page.locator("#wheel-spinner-history li")).toHaveCount(spin);
  }
  expect(errors).toEqual([]);
  expect(await violations()).toEqual([]);
});

test("the wheel turns, then names the winner", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await openTool(page, PATH);
  await page.getByRole("button", { name: "Spin the wheel" }).click();
  await expect(wheel(page)).toHaveAttribute("data-spinning", "true");
  await expect(page.getByRole("button", { name: "Spinning…" })).toBeDisabled();
  await expect(entries(page)).toBeDisabled();
  // The spin lasts 5.2 seconds by design (SPIN_MS).
  await expect(wheel(page)).toHaveAttribute("data-spinning", "false", { timeout: 10_000 });
  const label = (await winner(page).textContent())?.replace(/!$/, "");
  expect(label).toBeTruthy();
  expect(await underPointer(page)).toBe(label);
});

test("a winner can leave the wheel, by hand or each time", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await openTool(page, PATH);
  await entries(page).fill("Red\nGreen\nBlue");
  await page.getByRole("button", { name: "Spin the wheel" }).click();
  const first = (await winner(page).textContent())?.replace(/!$/, "") ?? "";
  await page.getByRole("button", { name: `Remove ${first} from the wheel` }).click();
  await expect(entries(page)).not.toHaveValue(new RegExp(`^${first}$`, "m"));
  await expect(page.locator("#wheel-spinner-count")).toHaveText("2 entries");

  await page.getByLabel("Remove each winner from the wheel").check();
  await page.getByRole("button", { name: "Spin the wheel" }).click();
  await expect(page.locator("#wheel-spinner-count")).toHaveText("1 entry");
});

test("weights, limits and an empty wheel are explained", async ({ page }) => {
  await openTool(page, PATH);
  await entries(page).fill("Pizza ×3\nTacos");
  await expect(page.locator("#wheel-spinner-count")).toHaveText("2 entries");
  await expect(wheel(page).locator("path[d^='M 0 0']")).toHaveCount(2);
  await page.getByRole("button", { name: "Clear" }).click();
  await expect(wheel(page)).toHaveAccessibleName("An empty wheel");
  await expect(page.getByRole("button", { name: "Spin the wheel" })).toBeDisabled();
  await entries(page).fill(Array.from({ length: 150 }, (_, i) => `Name ${i + 1}`).join("\n"));
  await expect(page.locator("#wheel-spinner-count")).toContainText("150 entries — more than 100");
});

test("sort and shuffle keep every entry", async ({ page }) => {
  await openTool(page, PATH);
  await entries(page).fill("Cherry\napple\nBanana");
  await page.getByRole("button", { name: "Sort A to Z" }).click();
  await expect(entries(page)).toHaveValue("apple\nBanana\nCherry");
  await page.getByRole("button", { name: "Shuffle" }).click();
  const shuffled = (await entries(page).inputValue()).split("\n").sort();
  expect(shuffled).toEqual(["Banana", "Cherry", "apple"]);
});

test("a wheel travels in its link", async ({ page, browserName }) => {
  test.skip(browserName !== "chromium", "Only Chromium lets a test grant clipboard access");
  // The site's Permissions-Policy denies clipboard reads, so the link is read from the address bar,
  // which the tool sets to the same link.
  await page.context().grantPermissions(["clipboard-write"]);
  await openTool(page, PATH);
  await entries(page).fill("Ana\nBo ×2\nCy");
  await page.getByRole("button", { name: "Copy link to this wheel" }).click();
  await expect(page.getByText("Link copied.")).toBeVisible();
  const link = new URL(page.url());
  expect(link.hash).toMatch(/^#entries=/);
  await page.goto("about:blank");
  await openTool(page, link.pathname + link.hash);
  await expect(entries(page)).toHaveValue("Ana\nBo ×2\nCy");
});

for (const theme of ["light", "dark"] as const) {
  test(`axe finds no violations, ${theme} theme`, async ({ page }) => {
    await useTheme(page, theme);
    await openTool(page, PATH);
    await page.getByRole("button", { name: "Spin the wheel" }).click();
    await expect(winner(page)).toHaveText(/!$/);
    await expectNoAxeViolations(page);
  });
}

test("structured data and Quick facts match the page and the manifest", async ({ page }) => {
  await openTool(page, PATH);
  await expectStructuredData(page, manifest, PATH);
  await expectQuickFacts(page, manifest);
});
