import { readFileSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import manifest from "../../../tools/generators/citation-generator/tool.config";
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

// Citation Generator against `wrangler dev` (real CSP and headers). Crossref and Open Library are
// pretended here, with answers in the shape and with the CORS header the real ones send, so a spec
// never depends on the live internet; every request is logged, to check that only the number leaves.

test.use({ baseURL: edgeURL });

const PATH = "/citation-generator/";
const field = (page: Page, name: string) => page.locator(`#citation-generator-${name}`);
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

const ARTICLE = {
  message: {
    type: "journal-article",
    title: ["Nanometre-scale thermometry in a living cell"],
    "container-title": ["Nature"],
    publisher: "Springer Science and Business Media LLC",
    page: "54-58",
    volume: "500",
    issue: "7460",
    issued: { "date-parts": [[2013, 7, 31]] },
    author: [
      { given: "G.", family: "Kucsko" },
      { given: "P. C.", family: "Maurer" },
    ],
  },
};
const BOOK = {
  "ISBN:9780140328721": {
    title: "Fantastic Mr. Fox",
    authors: [{ name: "Roald Dahl" }],
    publishers: [{ name: "Puffin" }],
    publish_date: "October 1, 1988",
  },
};

async function pretendServices(page: Page) {
  const asked: Array<{ url: string; referer: string | undefined; cookie: string | undefined }> = [];
  for (const origin of ["https://api.crossref.org", "https://openlibrary.org"])
    await page.route(`${origin}/**`, async (route) => {
      const url = route.request().url();
      const headers = route.request().headers();
      asked.push({ url, referer: headers.referer, cookie: headers.cookie });
      const cors = { "access-control-allow-origin": "*" };
      if (url.includes("missing"))
        await route.fulfill({ status: 404, headers: cors, body: "Resource not found." });
      else if (url.includes("broken")) await route.abort("connectionrefused");
      else
        await route.fulfill({ headers: cors, json: origin.includes("crossref") ? ARTICLE : BOOK });
    });
  return asked;
}

test("fills in an article by DOI and a book by ISBN, and sends only the number", async ({
  page,
}) => {
  const errors = collectErrors(page);
  const violations = await watchViolations(page);
  const asked = await pretendServices(page);
  await openTool(page, PATH);
  await field(page, "source-title").fill("A private note");

  await field(page, "query").fill("https://doi.org/10.1038/nature12373");
  await button(page, "Look up").click();
  await expect(field(page, "found")).toContainText("Filled in from Crossref");
  await expect(field(page, "reference")).toHaveText(
    "Kucsko, G., & Maurer, P. C. (2013). Nanometre-scale thermometry in a living cell. Nature, 500(7460), 54–58. https://doi.org/10.1038/nature12373",
  );
  await expect(field(page, "reference").locator("i")).toHaveText(["Nature", "500"]);
  await button(page, "Add to list").click();

  await field(page, "query").fill("978-0-14-032872-1");
  await button(page, "Look up").click();
  await expect(field(page, "reference")).toHaveText("Dahl, R. (1988). Fantastic Mr. Fox. Puffin.");
  await button(page, "Add to list").click();
  await expect(field(page, "list").locator("li")).toHaveCount(2);

  expect(asked).toEqual([
    {
      url: "https://api.crossref.org/works/10.1038%2Fnature12373",
      referer: undefined,
      cookie: undefined,
    },
    {
      url: "https://openlibrary.org/api/books?bibkeys=ISBN:9780140328721&format=json&jscmd=data",
      referer: undefined,
      cookie: undefined,
    },
  ]);
  expect(errors).toEqual([]);
  expect(await violations()).toEqual([]);
});

test("says what to do when a number is wrong, unknown or gets no answer", async ({ page }) => {
  const asked = await pretendServices(page);
  await openTool(page, PATH);
  const error = page.locator("#citation-generator-query-error");
  const tryIt = async (text: string, says: string) => {
    await field(page, "query").fill(text);
    await button(page, "Look up").click();
    await expect(error).toContainText(says);
  };
  await tryIt("9780140328722", "neither a DOI");
  expect(asked).toEqual([]);
  await tryIt("10.1000/missing", "Crossref has no record of this DOI");
  await tryIt("10.1000/broken", "Crossref did not answer");
});

// The list is tested in three short tests: WebKit in CI paints slowly, and as one test they took 20 to
// 30 seconds there, up to the limit.
async function add(page: Page, authors: string, year: string, title: string, publisher = "") {
  await field(page, "authors").fill(authors);
  await field(page, "year").fill(year);
  await field(page, "source-title").fill(title);
  if (publisher) await field(page, "publisher").fill(publisher);
  await button(page, "Add to list").click();
}
const listed = (page: Page) => field(page, "list").locator("li > p:first-child");

test("sorts the list, letters the same year and changes style", async ({ page }) => {
  await openTool(page, PATH);
  await add(page, "Smith, John", "2020", "Zebras");
  await add(page, "Smith, John", "2020", "Ants");
  await add(page, "Adams, Eva\nLee, Kim", "2019", "Lakes and rivers");
  const items = listed(page);
  await expect(items).toHaveText([
    "Adams, E., & Lee, K. (2019). Lakes and rivers.",
    "Smith, J. (2020a). Ants.",
    "Smith, J. (2020b). Zebras.",
  ]);

  await field(page, "style").selectOption("mla");
  await expect(page.getByRole("heading", { name: "Works Cited (3)" })).toBeVisible();
  await expect(items).toHaveText([
    "Adams, Eva, and Kim Lee. Lakes and Rivers. 2019.",
    "Smith, John. Ants. 2020.",
    "---. Zebras. 2020.",
  ]);
});

test("puts a source back in the fields to edit it", async ({ page }) => {
  await openTool(page, PATH);
  await field(page, "style").selectOption("mla");
  await add(page, "Smith, John", "2020", "Zebras");
  await add(page, "Smith, John", "2020", "Ants");
  await page.getByRole("button", { name: "Edit Zebras" }).click();
  await expect(field(page, "source-title")).toHaveValue("Zebras");
  await expect(field(page, "source-title")).toBeFocused();
  await field(page, "publisher").fill("Oxford University Press");
  await button(page, "Save changes").click();
  await expect(listed(page)).toHaveText([
    "Smith, John. Ants. 2020.",
    "---. Zebras. Oxford UP, 2020.",
  ]);
});

test("removes a source and downloads the rest for Word", async ({ page }) => {
  await openTool(page, PATH);
  await field(page, "style").selectOption("mla");
  await add(page, "Smith, John", "2020", "Zebras", "Oxford University Press");
  await add(page, "Smith, John", "2020", "Ants");
  await page.getByRole("button", { name: "Remove Ants" }).click();
  await expect(listed(page)).toHaveText(["Smith, John. Zebras. Oxford UP, 2020."]);

  const [saved] = await Promise.all([
    page.waitForEvent("download"),
    button(page, "Download for Word").click(),
  ]);
  expect(saved.suggestedFilename()).toBe("works-cited.rtf");
  const rtf = readFileSync((await saved.path()) ?? "", "latin1");
  expect(rtf.startsWith("{\\rtf1")).toBe(true);
  expect(rtf).toContain("Smith, John. {\\i Zebras}. Oxford UP, 2020.\\par");
});

test("shows only the fields a kind of source has, and Harvard's place only when asked", async ({
  page,
}) => {
  await openTool(page, PATH);
  await expect(field(page, "volume")).toHaveCount(0);
  await field(page, "type").selectOption("article");
  await expect(field(page, "volume")).toBeVisible();
  await field(page, "type").selectOption("book");
  await field(page, "source-title").fill("The Long Road Home");
  await field(page, "authors").fill("John Smith");
  await expect(field(page, "comma")).toContainText("John Smith");
  await field(page, "authors").fill("Smith, John");
  await field(page, "publisher").fill("Good Press");
  await field(page, "style").selectOption("harvard");
  await button(page, "Use small letters in the title").click();
  await page.getByLabel("My university still uses the 12th edition").check();
  await field(page, "place").fill("Delhi");
  await expect(field(page, "reference")).toHaveText(
    "Smith, J. (no date) The long road home. Delhi: Good Press.",
  );
  await page.getByLabel("My university still uses the 12th edition").uncheck();
  await expect(field(page, "reference")).toHaveText(
    "Smith, J. (no date) The long road home. Good Press.",
  );
});

for (const theme of ["light", "dark"] as const) {
  test(`has no axe violations with a list in ${theme}`, async ({ page }) => {
    await useTheme(page, theme);
    await openTool(page, PATH);
    await field(page, "source-title").fill("Lakes");
    await button(page, "Add to list").click();
    await field(page, "query").fill("nothing");
    await button(page, "Look up").click();
    await field(page, "source-title").fill("The Rivers");
    await expect(page.locator("#citation-generator-query-error")).toBeVisible();
    await expectNoAxeViolations(page);
  });
}

test("says the same in its structured data and Quick facts, and names both services", async ({
  page,
}) => {
  await openTool(page, PATH);
  await expectStructuredData(page, manifest, PATH);
  await expectQuickFacts(page, manifest);
  await expect(page.locator("main")).toContainText("are sent to Crossref or Open Library");
});
