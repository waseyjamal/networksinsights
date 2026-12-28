import { expect, type Page, test } from "@playwright/test";
import { strToU8, zipSync } from "fflate";
import { edgeURL } from "./edge";
import { expectNoAxeViolations, openTool } from "./tool-page";

// Pages on a phone 360 pixels wide (ADR 0103). Every test here is something a real phone showed: a
// page that slid sideways, or a table whose answers were off the screen.

test.use({ baseURL: edgeURL, viewport: { width: 360, height: 740 } });

const LONG = "holiday-photograph-with-a-very-long-name-from-the-camera-2026-12-29-at-18-42-07";

/** The page itself never slides sideways. */
async function expectNoSlide(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
}

/** How many answers a table has, and how many of them are cut off by its box or the screen. */
const answers = (page: Page, id: string) =>
  page.locator(`#${id}`).evaluate((table) => {
    const box = table.closest(".ni-table")?.getBoundingClientRect();
    const cells = [...table.querySelectorAll("tbody td")].filter((cell) => cell.textContent);
    const cut = cells.filter((cell) => {
      const range = document.createRange();
      range.selectNodeContents(cell);
      const text = range.getBoundingClientRect();
      return !box || text.left < box.left || text.right > Math.min(box.right, innerWidth);
    });
    return { count: cells.length, cut: cut.map((cell) => cell.textContent) };
  });

for (const [path, id, prepare] of [
  ["/chmod-calculator/", "chmod-calculator-result", undefined],
  [
    "/cidr-range-converter/",
    "cidr-range-converter-result",
    ["#cidr-range-converter-input", "2001:db8:aaaa::1:2/64"],
  ],
  ["/subnet-calculator/", "subnet-calculator-result", undefined],
  ["/ipv6-expander-compressor/", "ipv6-expander-compressor-result", undefined],
  ["/income-tax-calculator-india/", "income-tax-table", undefined],
  ["/uk-stamp-duty-calculator/", "sdlt-bands", undefined],
  ["/us-federal-income-tax-calculator/", "us-tax-brackets", undefined],
] as const) {
  test(`every answer of ${path} is in view, and the table is still a table`, async ({ page }) => {
    await openTool(page, path);
    if (prepare) await page.locator(prepare[0]).fill(prepare[1]);
    const seen = await answers(page, id);
    expect(seen.count).toBeGreaterThan(3);
    expect(seen.cut).toEqual([]);
    await expect(page.locator(`#${id}`).getByRole("rowheader").first()).toBeVisible();
    expect(await page.locator(`#${id}`).getByRole("columnheader").count()).toBeGreaterThan(1);
    expect(await page.locator(`#${id}`).getByRole("cell").count()).toBeGreaterThan(3);
    await expectNoSlide(page);
    await expectNoAxeViolations(page);
  });
}

test("a stacked table is a plain table again on a wide screen", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openTool(page, "/uk-stamp-duty-calculator/");
  const row = page.locator("#sdlt-bands tbody tr").first();
  expect(await row.evaluate((element) => getComputedStyle(element).display)).toBe("table-row");
  expect(
    await row
      .locator("td")
      .first()
      .evaluate((cell) => getComputedStyle(cell, "::before").content),
  ).toBe("none");
});

test("a long name in the text of a page breaks", async ({ page }) => {
  await openTool(page, "/case-converter/");
  await expectNoSlide(page);
});

test("a long file name shortens in a result", async ({ page }) => {
  await openTool(page, "/file-encrypt-decrypt/");
  await page.locator("#crypt-file").setInputFiles({
    name: `${LONG}.txt`,
    mimeType: "text/plain",
    buffer: Buffer.from("hello"),
  });
  await page.locator("#crypt-password").fill("correct horse battery staple 42");
  await page.locator("#crypt-confirm").fill("correct horse battery staple 42");
  await page.getByRole("button", { name: "Encrypt", exact: true }).click();
  const name = page.locator(".ni-fileresult__name");
  await expect(name).toContainText(LONG);
  expect(await name.evaluate((element) => element.scrollWidth > element.clientWidth)).toBe(true);
  await expectNoSlide(page);
});

test("a ZIP with a long file name fits", async ({ page }) => {
  await openTool(page, "/zip-create-extract/");
  await page.locator("#zip-extract-file").setInputFiles({
    name: "photos.zip",
    mimeType: "application/zip",
    buffer: Buffer.from(zipSync({ [`${LONG}.jpg`]: strToU8("a photo") })),
  });
  const button = page.getByRole("button", { name: `Download ${LONG}.jpg` });
  await expect(button).toBeVisible();
  // The label wraps inside the button instead of leaving it.
  expect(await button.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
  await expectNoSlide(page);
});

test("a long time zone and long working lines fit", async ({ page }) => {
  await openTool(page, "/time-zone-converter/");
  const zone = "America/Argentina/ComodRivadavia";
  const offered = await page.locator("#tz-add option").evaluateAll((list) =>
    list
      .map((option) => (option as HTMLOptionElement).value)
      .sort((a, b) => b.length - a.length)
      .slice(0, 1),
  );
  await page.locator("#tz-add").selectOption(offered[0] ?? zone);
  await page.getByRole("button", { name: "Add zone" }).click();
  await expect(page.locator("#tz-targets")).toContainText(offered[0] ?? zone);
  await expectNoSlide(page);

  await openTool(page, "/fraction-calculator/");
  await page.getByLabel("First number").fill("1234567890123/9876543210987");
  await page.getByLabel("Second number").fill("9876543210983/1234567890121");
  await expect(page.locator("#fraction-steps")).toBeVisible();
  await expectNoSlide(page);
});

test("opening a wide table in a details keeps the page still", async ({ page }) => {
  await openTool(page, "/day-of-the-year/");
  await page.locator("summary", { hasText: "Every day number of" }).click();
  await expectNoSlide(page);
});

test("the tabs scroll sideways only", async ({ page }) => {
  await openTool(page, "/zip-create-extract/");
  const list = page.locator(".ni-tabs__list").first();
  expect(await list.evaluate((element) => element.scrollHeight - element.clientHeight)).toBe(0);
});
