import { readFileSync } from "node:fs";
import { inflateSync } from "node:zlib";
import { expect, type Page, test } from "@playwright/test";
import manifest from "../../../tools/generators/invoice-generator/tool.config";
import { edgeURL } from "./edge";
import { collectErrors } from "./helpers";
import { pdfPages } from "./support/test-pdf";
import {
  expectNoAxeViolations,
  expectQuickFacts,
  expectStructuredData,
  openTool,
  useTheme,
  watchViolations,
} from "./tool-page";

// Invoice Generator against `wrangler dev` (real CSP and headers): the example of its page gives the
// totals the page quotes, on screen and in the A4 PDF; 0.1 plus 0.2 is exactly 0.30; the line-item,
// quantity, price and percent limits at and over the edge; undrawable characters are named.

test.use({ baseURL: edgeURL });
test.setTimeout(120_000);

const PATH = "/invoice-generator/";
const totals = (page: Page) => page.locator("#invoice-totals");
const result = (page: Page) => page.getByRole("list", { name: "Your invoice" }).locator("li");
const make = (page: Page) => page.getByRole("button", { name: "Make PDF" });

async function download(page: Page, name: string) {
  const [saved] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: `Download ${name}` }).click(),
  ]);
  expect(saved.suggestedFilename()).toBe(name);
  return readFileSync((await saved.path()) ?? "");
}

/** The text drawn in a pdf-lib PDF: content streams inflated, hex strings decoded (WinAnsi). */
function pdfText(pdf: Buffer): string[] {
  const out: string[] = [];
  const raw = pdf.toString("latin1");
  const streams = /stream\r?\n([\s\S]*?)\r?\nendstream/g;
  for (let match = streams.exec(raw); match; match = streams.exec(raw)) {
    let body: string;
    try {
      body = inflateSync(Buffer.from(match[1] ?? "", "latin1")).toString("latin1");
    } catch {
      body = match[1] ?? "";
    }
    for (const hex of body.matchAll(/<([0-9A-Fa-f]+)> Tj/g)) {
      out.push(Buffer.from(hex[1] ?? "", "hex").toString("latin1"));
    }
  }
  return out;
}

test("the example of its page gives the quoted totals, on screen and in the PDF", async ({
  page,
}) => {
  const errors = collectErrors(page);
  const violations = await watchViolations(page);
  await openTool(page, PATH);
  await expect(totals(page).locator("dd")).toHaveText(["£609.97", "-£61.00", "£109.79", "£658.76"]);
  await expect(page.locator("#invoice-item-2-amount")).toHaveText("£59.97");
  await make(page).click();
  await expect(result(page)).toContainText("1 page", { timeout: 30_000 });
  const pdf = await download(page, "invoice-INV-001.pdf");
  expect((await pdfPages(pdf)).map((p) => [Math.round(p.width), Math.round(p.height)])).toEqual([
    [595, 842],
  ]);
  const text = pdfText(pdf);
  expect(text[0]).toBe("INVOICE");
  // The pound sign is 0xA3 in WinAnsi, the same byte as in Latin-1.
  for (const line of [
    "Subtotal",
    "£609.97",
    "Discount (10%)",
    "-£61.00",
    "Tax (20%)",
    "£109.79",
    "Total",
    "£658.76",
    "2.5",
  ]) {
    expect(text).toContain(line);
  }
  expect(errors).toEqual([]);
  expect(await violations()).toEqual([]);
});

test("starts with today's date and 30 days to pay, and keeps a date that was typed", async ({
  page,
}) => {
  await page.clock.setFixedTime(new Date(2026, 11, 29, 10, 0));
  await openTool(page, PATH);
  const issued = page.locator("#invoice-issued");
  const due = page.locator("#invoice-due");
  await expect(issued).toHaveValue("2026-12-29");
  await expect(due).toHaveValue("2027-01-28");
  await issued.fill("2026-12-01");
  await due.fill("2026-12-15");
  await page.locator("#invoice-number").fill("INV-002");
  await expect(issued).toHaveValue("2026-12-01");
  await expect(due).toHaveValue("2026-12-15");
});

test("0.1 plus 0.2 is exactly 0.30, and the sign follows the choice", async ({ page }) => {
  await openTool(page, PATH);
  await page.locator("#invoice-item-1-price").fill("0.1");
  await page.locator("#invoice-item-2-quantity").fill("1");
  await page.locator("#invoice-item-2-price").fill("0.2");
  await page.getByRole("button", { name: "Remove item 3" }).click();
  await page.locator("#invoice-discount").fill("");
  await page.locator("#invoice-tax").fill("");
  await page.locator("#invoice-currency").selectOption("usd");
  await expect(totals(page).locator("dd").last()).toHaveText("$0.30");
  await page.locator("#invoice-currency").selectOption("inr");
  await expect(totals(page).locator("dd").last()).toHaveText("Rs 0.30");
  await page.locator("#invoice-discount-type").selectOption("amount");
  await page.locator("#invoice-discount").fill("5");
  await expect(totals(page).locator("dd").last()).toHaveText("Rs 0.00");
});

test("refuses values over each limit and takes the limit itself", async ({ page }) => {
  await openTool(page, PATH);
  await page.locator("#invoice-item-1-quantity").fill("1000000.001");
  await expect(page.locator("#invoice-item-1-quantity-error")).toHaveText("At most 1,000,000.");
  await page.locator("#invoice-item-1-quantity").fill("1000000");
  await page.locator("#invoice-item-1-price").fill("1000000000.01");
  await expect(page.locator("#invoice-item-1-price-error")).toHaveText("At most 1,000,000,000.");
  await page.locator("#invoice-item-1-price").fill("1.234");
  await expect(page.locator("#invoice-item-1-price-error")).toHaveText(
    "An amount with up to 2 decimals, such as 49.50.",
  );
  await page.locator("#invoice-item-1-price").fill("1000000000");
  await page.locator("#invoice-tax").fill("100.01");
  await expect(page.locator("#invoice-tax-error")).toHaveText(
    "A percent from 0 to 100, with up to 2 decimals.",
  );
  await expect(make(page)).toBeDisabled();
  await page.locator("#invoice-tax").fill("100");
  await expect(make(page)).toBeEnabled();
  await page.locator("#invoice-notes").fill("a".repeat(501));
  await expect(page.locator("#invoice-notes-error")).toHaveText("Keep this under 500 characters.");
  await page.locator("#invoice-notes").fill("a".repeat(500));
  await expect(page.locator("#invoice-notes-error")).toHaveCount(0);
});

/**
 * WebKit only, test only: draws the workspace card flat (no shadow or glow, a solid border instead
 * of the gradient border). WebKit repaints the whole card each time it grows, and with the card's
 * shadow, glow and gradient border one Add item took 1 to 2 seconds to reach the next frame in
 * local WebKit, against about 0.2 seconds flat (Chromium: about 0.04 seconds either way). The look
 * of the card is kept for visitors; only these long add-rows tests flatten it, so they fit the
 * normal timeout. The rule goes in through the CSSOM: page.addStyleTag adds an inline <style>,
 * which the site's CSP blocks.
 */
async function flattenCardInWebkit(page: Page, browserName: string) {
  if (browserName !== "webkit") return;
  await page.evaluate(() => {
    const sheet = [...document.styleSheets].find((candidate) => {
      try {
        return candidate.cssRules.length >= 0;
      } catch {
        return false;
      }
    });
    sheet?.insertRule(
      ".ni-workspace{box-shadow:none!important;background:var(--surface)!important;border-color:var(--border)!important}",
      sheet.cssRules.length,
    );
  });
}

/**
 * Adds line items `from` to `to` (1-based, inclusive) with Add item and fills each. With `checked`,
 * every round also checks that the new description has the focus and that Add item is in view.
 * Reduced motion switches off the button's hover transition, which otherwise keeps it moving
 * under the pointer after each scroll in WebKit.
 */
async function addItems(page: Page, from: number, to: number, checked: boolean) {
  const add = page.getByRole("button", { name: "Add item" });
  for (let n = from; n <= to; n++) {
    await add.click();
    const description = page.locator(`#invoice-item-${n}-description`);
    if (checked) {
      await expect(description).toBeFocused();
      await expect(add).toBeInViewport();
    }
    await description.fill(`Item ${n}`);
    await page.locator(`#invoice-item-${n}-price`).fill("1");
  }
}

/**
 * Adds filler line items `from` to `to` fast: Add item is clicked through the DOM and each new
 * line's description and price are set with the native value setter and an input event, all in one
 * page.evaluate, so Playwright waits for nothing per line. React handles the click and the input
 * events as it does a visitor's. The checks a visitor would notice (focus, Add item in view) run
 * with real clicks in addItems; this only builds the list in between.
 */
async function addFillerItems(page: Page, from: number, to: number) {
  await page.evaluate(
    async ({ first, last }) => {
      const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
      // React renders after the event, not inside it: wait for each change to be drawn before the
      // next one, so the next Add item sees the line before it.
      const drawn = async (ready: () => boolean) => {
        while (!ready()) await new Promise((resolve) => setTimeout(resolve, 0));
      };
      const input = (n: number, field: string) =>
        document.getElementById(`invoice-item-${n}-${field}`) as HTMLInputElement | null;
      for (let n = first; n <= last; n++) {
        document.getElementById("invoice-add-item")?.click();
        await drawn(() => input(n, "price") !== null);
        for (const [field, value] of [
          ["description", `Item ${n}`],
          ["price", "1"],
        ] as const) {
          const target = input(n, field);
          setValue?.call(target, value);
          target?.dispatchEvent(new Event("input", { bubbles: true }));
          await drawn(() => input(n, field)?.getAttribute("aria-invalid") !== "true");
        }
      }
    },
    { first: from, last: to },
  );
  await expect(descriptions(page)).toHaveCount(to);
}

const descriptions = (page: Page) => page.locator('input[id^="invoice-item-"][id$="-description"]');

/**
 * The totals of the example's three lines plus 47 lines at £1: subtotal £609.97 + £47 = £656.97,
 * 10% discount £65.70 (65.697 to the cent), tax 20% of £591.27 = £118.25, total £709.52.
 */
const FIFTY_TOTALS = ["£656.97", "-£65.70", "£118.25", "£709.52"];

// Line items 4 to 50 in three short tests. Lines 4 to 6, 25 and 48 to 50 are added with real
// clicks and checked (focus on the new line, Add item in view); the lines in between are filler,
// added fast (addFillerItems).
test("adds line items 4 to 25, each checked one focused with the Add button in view", async ({
  page,
  browserName,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await openTool(page, PATH);
  await flattenCardInWebkit(page, browserName);
  await addItems(page, 4, 6, true);
  await addFillerItems(page, 7, 24);
  await addItems(page, 25, 25, true);
  await expect(descriptions(page)).toHaveCount(25);
});

test("adds line items 48 to 50 with the Add button in view, and refuses a 51st", async ({
  page,
  browserName,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await openTool(page, PATH);
  await flattenCardInWebkit(page, browserName);
  await addFillerItems(page, 4, 47);
  await addItems(page, 48, 50, true);
  const add = page.getByRole("button", { name: "Add item" });
  await expect(add).toBeDisabled();
  await page.evaluate(() => document.getElementById("invoice-add-item")?.click());
  await expect(descriptions(page)).toHaveCount(50);
  await expect(totals(page).locator("dd")).toHaveText(FIFTY_TOTALS);
});

test("makes the PDF of an invoice with 50 line items", async ({ page, browserName }) => {
  await openTool(page, PATH);
  await flattenCardInWebkit(page, browserName);
  await addFillerItems(page, 4, 50);
  await expect(page.getByRole("button", { name: "Add item" })).toBeDisabled();
  await expect(totals(page).locator("dd")).toHaveText(FIFTY_TOTALS);
  await make(page).click();
  await expect(result(page)).toContainText("pages", { timeout: 30_000 });
  const text = pdfText(await download(page, "invoice-INV-001.pdf"));
  for (let n = 4; n <= 50; n++) expect(text).toContain(`Item ${n}`);
  for (const line of ["Logo design", "Subtotal", ...FIFTY_TOTALS]) expect(text).toContain(line);
});

test("names the characters the PDF fonts cannot draw", async ({ page }) => {
  await openTool(page, PATH);
  await page.locator("#invoice-buyer").fill("Łódź ₹");
  await expect(page.locator("#invoice-problems")).toHaveText(
    "The PDF fonts cannot draw these characters: Ł ź ₹. They cover English and most Western European letters only. Replace them.",
  );
  await expect(make(page)).toBeDisabled();
});

for (const theme of ["light", "dark"] as const) {
  test(`axe finds no violations with a result shown, ${theme} theme`, async ({ page }) => {
    await useTheme(page, theme);
    await openTool(page, PATH);
    await make(page).click();
    await expect(result(page)).toBeVisible({ timeout: 30_000 });
    await expectNoAxeViolations(page);
    await page.locator("#invoice-item-1-price").fill("x");
    await expect(page.locator("#invoice-item-1-price-error")).toBeVisible();
    await expectNoAxeViolations(page);
  });
}

test("structured data and Quick facts match the page and the manifest", async ({ page }) => {
  await openTool(page, PATH);
  await expectStructuredData(page, manifest, PATH);
  await expectQuickFacts(page, manifest);
});
