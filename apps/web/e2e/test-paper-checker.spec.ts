import { readFileSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import { type Fill, photograph } from "../../../tools/generators/test-paper-checker/fake-camera";
import { layoutOf, type Spec } from "../../../tools/generators/test-paper-checker/sheet";
import manifest from "../../../tools/generators/test-paper-checker/tool.config";
import { failDevice, grantedPolicy } from "./device-capture";
import { edgeURL } from "./edge";
import { collectErrors } from "./helpers";
import { grayPng } from "./support/png";
import { pdfPages, pdfTexts } from "./support/test-pdf";
import {
  expectNoAxeViolations,
  expectQuickFacts,
  expectStructuredData,
  openTool,
  useTheme,
  waitForHydration,
  watchViolations,
} from "./tool-page";

// Test Paper Checker against `wrangler dev` (real CSP and headers): sheets are printed, photos of filled
// ones are marked, doubtful marks are asked, a number read twice is asked, and nothing but the scores
// is kept. The photos are drawn from the sheet's own places (fake-camera.ts), tilted and shadowed.

test.use({ baseURL: edgeURL });

const PATH = "/test-paper-checker/";
const KEY = "ni-tool-test-paper-checker";
const SPEC: Spec = { questions: 20, choices: 4, digits: 3, sets: false };
const at = (page: Page, part: string) => page.locator(`#test-paper-checker-${part}`);
const press = (page: Page, name: string | RegExp) =>
  page.getByRole("button", { name, exact: true }).first().click();
const step = (page: Page, name: "sheet" | "key" | "scan" | "results") =>
  at(page, `step-${name}`).click();

const RIGHT = "ABCDABCDABCDABCDABCD";

/** A photo of a sheet with these answers ("." for none, "+" after a letter for one more beside it). */
function photo(answers: string, roll: string, seed = 1, spec = SPEC) {
  const layout = layoutOf(spec);
  const stroke = { gray: 60, size: 0.9, dx: 0.4, dy: -0.4 };
  const fills: Fill[] = [];
  const fill = (spot: Fill["spot"] | undefined) => {
    if (spot) fills.push({ spot, stroke });
  };
  [...answers.matchAll(/([A-D.])(\+?)/g)].forEach(([, letter = "", more], question) => {
    const choice = "ABCD".indexOf(letter);
    fill(layout.answers[question]?.[choice]);
    if (more) fill(layout.answers[question]?.[(choice + 1) % 4]);
  });
  [...roll].forEach((digit, index) => {
    fill(layout.roll[index]?.[Number(digit)]);
  });
  return grayPng(photograph(spec, fills, { width: 720, height: 1000, seed, noise: 1 }));
}
const stored = (page: Page) => page.evaluate((key) => window.localStorage.getItem(key), KEY);
const file = (name: string, buffer: Buffer) => ({ name, mimeType: "image/png", buffer });

async function withKey(page: Page) {
  await openTool(page, PATH);
  await step(page, "key");
  await at(page, "key").fill(RIGHT);
  await expect(at(page, "key-state")).toHaveText("Every question has its answer.");
}

async function save(page: Page, name: string) {
  const [download] = await Promise.all([page.waitForEvent("download"), press(page, name)]);
  return { name: download.suggestedFilename(), bytes: readFileSync(await download.path()) };
}

// Printing, marking and numbers read twice are tested in short tests: WebKit in CI paints slowly, and
// as three tests they took 23 to 30 of the 30 seconds that a test may take.
test("prints the blank sheet", async ({ page }) => {
  const errors = collectErrors(page);
  const violations = await watchViolations(page);
  await openTool(page, PATH);
  await at(page, "name").fill("Science विज्ञान");
  const blank = await save(page, "Save the answer sheet");
  // WebKit on Linux writes spaces in file names as underscores.
  expect(blank.name).toMatch(/^Science[ _]विज्ञान[ _]answer[ _]sheet\.pdf$/);
  expect(await pdfPages(blank.bytes)).toEqual([{ width: 595, height: 842, rotation: 0 }]);
  expect(errors).toEqual([]);
  expect(await violations()).toEqual([]);
});

test("prints a sheet for each student of a class list", async ({ page }) => {
  const errors = collectErrors(page);
  const violations = await watchViolations(page);
  await openTool(page, PATH);
  await at(page, "name").fill("Science विज्ञान");
  await at(page, "class").locator("summary").click();
  await at(page, "list").fill("Roll\tName\n7\tAsha Rao\n12\tLee Wong\n12\tMina\nX1\tTom");
  await at(page, "list-use").click();
  await expect(at(page, "list-said")).toContainText("The class has 2 students.");
  await expect(at(page, "list-said")).toContainText("X1");
  await at(page, "paper").selectOption("letter");
  const named = await save(page, "Save 2 sheets with names");
  expect((await pdfPages(named.bytes)).map((one) => one.height)).toEqual([792, 792]);
  const texts = await pdfTexts(named.bytes);
  expect(texts[0]).toContain("Asha Rao");
  expect(texts[1]).toContain("Lee Wong");
  expect(errors).toEqual([]);
  expect(await violations()).toEqual([]);
});

test("marks photos, and asks about doubtful marks", async ({ page }) => {
  await withKey(page);
  await step(page, "scan");
  await at(page, "capture-photos").setInputFiles([
    // Two wrong, one empty; then question 3 with two marks; then no sheet at all.
    file("one.png", photo("BCCDABCDABCDABCDABC.", "007", 1)),
    file("two.png", photo("ABC+DABCDABCDABCDABCD", "012", 2)),
    file("wall.png", grayPng({ width: 300, height: 400, data: new Uint8Array(120_000).fill(190) })),
  ]);
  await expect(at(page, "count")).toHaveText("2 sheets read");
  await expect(at(page, "capture-failed")).toContainText("wall.png: no whole answer sheet");
  await expect(at(page, "check")).toContainText("Roll 012. Question 3 has more than one mark.");
  await expect(at(page, "check").getByRole("img")).toBeVisible();
  await step(page, "results");
  await expect(at(page, "results")).toContainText("to check");
  await at(page, "check").getByRole("button", { name: "C", exact: true }).click();
  await expect(at(page, "check")).toHaveCount(0);
  await expect(at(page, "results")).toContainText("17 of 20 (85%)");
  await expect(at(page, "results")).toContainText("20 of 20 (100%)");
});

test("counts the results, and saves them as CSV and Excel", async ({ page }) => {
  await withKey(page);
  await step(page, "scan");
  await at(page, "capture-photos").setInputFiles([
    file("one.png", photo("BCCDABCDABCDABCDABC.", "007", 1)),
    file("two.png", photo(RIGHT, "012", 2)),
  ]);
  await expect(at(page, "count")).toHaveText("2 sheets read");
  await step(page, "results");
  await expect(page.locator('[data-stat="average"]')).toContainText("18.5");
  await expect(at(page, "hard")).toContainText("1 of 2");
  const list = await save(page, "Save as CSV");
  expect(list.bytes.toString("utf8")).toContain("007,,17,2,1,17,20,85\r\n");
  const book = await save(page, "Save as Excel");
  expect(book.name).toMatch(/^Test[ _]1[ _]results\.xlsx$/);
  expect(book.bytes.subarray(0, 2).toString()).toBe("PK");
});

test("counts a sheet once, though it is read twice", async ({ page }) => {
  await withKey(page);
  await step(page, "scan");
  const photos = at(page, "capture-photos");
  await photos.setInputFiles(file("a.png", photo(RIGHT, "005", 3)));
  await expect(at(page, "capture-said")).toHaveText("Roll 005: 20 of 20");
  await photos.setInputFiles(file("b.png", photo(RIGHT, "005", 4)));
  await expect(at(page, "capture-said")).toHaveText("Roll 005 is counted already.");
  await expect(at(page, "count")).toHaveText("1 sheet read");
});

test("asks when two sheets have one number", async ({ page }) => {
  await openTool(page, PATH);
  await step(page, "scan");
  const photos = at(page, "capture-photos");
  await photos.setInputFiles(file("a.png", photo(RIGHT, "005", 3)));
  await expect(at(page, "count")).toHaveText("1 sheet read");
  await photos.setInputFiles(file("c.png", photo(`DDDD${RIGHT.slice(4)}`, "005", 5)));
  await expect(at(page, "clash")).toContainText("Roll number 005 is already there");
  await press(page, "Another student");
  await expect(at(page, "check")).toContainText("The roll number is not clear.");
  await at(page, "check-roll").fill("50");
  await press(page, "Use this number");
  await expect(at(page, "count")).toHaveText("2 sheets read");
  await expect.poll(() => stored(page)).toContain('"roll":"050"');
});

test("keeps the scores of a sheet, but no picture of it", async ({ page }) => {
  await withKey(page);
  await step(page, "scan");
  await at(page, "capture-photos").setInputFiles(
    file("c.png", photo(`DDDD${RIGHT.slice(4)}`, "005", 5)),
  );
  await expect(at(page, "count")).toHaveText("1 sheet read");
  await expect.poll(() => stored(page)).toContain('"roll":"005"');
  expect(await stored(page)).not.toMatch(/data:|blob:|base64/);
  await page.reload();
  await waitForHydration(page);
  await step(page, "results");
  await expect(at(page, "results")).toContainText("17 of 20 (85%)");
  await expect(at(page, "one")).toContainText("pictures are never kept");
});

test("deletes everything that was kept", async ({ page }) => {
  await openTool(page, PATH);
  await step(page, "scan");
  await at(page, "capture-photos").setInputFiles(file("a.png", photo(RIGHT, "005", 3)));
  await expect(at(page, "count")).toHaveText("1 sheet read");
  await step(page, "results");
  await expect(at(page, "results")).toContainText("005");
  await expect.poll(() => stored(page)).toContain('"roll":"005"');
  await at(page, "work-delete").click();
  await at(page, "work-delete").click();
  await expect(at(page, "results")).toHaveCount(0);
  expect(await stored(page)).toBeNull();
});

test("reads the key from a filled sheet, and refuses a sheet of another test", async ({ page }) => {
  await openTool(page, PATH);
  await step(page, "key");
  await at(page, "key-scan").locator("summary").click();
  const photos = at(page, "key-capture-photos");
  await photos.setInputFiles(
    file("other.png", photo("A", "", 6, { ...SPEC, choices: 5, digits: 0 })),
  );
  await expect(at(page, "key-capture-said")).toContainText("This sheet belongs to another test.");
  await photos.setInputFiles(file("key.png", photo("ABC+D", "000", 7)));
  await expect(at(page, "key-capture-said")).toHaveText("The key was read.");
  await expect(at(page, "key")).toHaveValue("AB(CD)D");
  await expect(at(page, "key-state")).toContainText("not counted: 5, 6, 7");
});

test("reads sheets by itself from the camera", async ({ page, browserName }) => {
  test.skip(
    browserName === "webkit",
    "Playwright's WebKit has no camera and no captureStream to stand in for one",
  );
  await page.addInitScript(() => {
    Object.defineProperty(MediaDevices.prototype, "getUserMedia", {
      configurable: true,
      value: async () => {
        const canvas = document.createElement("canvas");
        canvas.width = 720;
        canvas.height = 1000;
        const context = canvas.getContext("2d");
        window.setInterval(() => {
          const sheet = (window as unknown as { __sheet?: ImageBitmap }).__sheet;
          if (!context) return;
          context.fillStyle = "#555";
          context.fillRect(0, 0, 720, 1000);
          if (sheet) context.drawImage(sheet, 0, 0);
        }, 50);
        return canvas.captureStream(20);
      },
    });
  });
  await withKey(page);
  await step(page, "scan");
  const hold = (png: Buffer) =>
    page.evaluate(async (base64) => {
      const bytes = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
      const blob = new Blob([bytes], { type: "image/png" });
      (window as unknown as { __sheet: ImageBitmap }).__sheet = await createImageBitmap(blob);
    }, png.toString("base64"));
  await press(page, "Start camera");
  await expect(page.getByText("Hold the phone above the sheet")).toBeVisible();
  await hold(photo(RIGHT, "021", 8));
  await expect(at(page, "capture-said")).toHaveText("Roll 021: 20 of 20");
  await expect(page.locator("[data-found]")).toHaveCount(1);
  // The next sheet counts too, and the first one, still held there, had counted once.
  await hold(photo(`${RIGHT.slice(0, 19)}A`, "022", 9));
  await expect(at(page, "capture-said")).toHaveText("Roll 022: 19 of 20");
  await expect(at(page, "count")).toHaveText("2 sheets read");
  await press(page, "Stop camera");
  await expect(page.locator("video")).toBeHidden();
});

test("says why the camera did not start", async ({ page }) => {
  await page.addInitScript(failDevice, { method: "getUserMedia", error: "NotAllowedError" });
  await openTool(page, PATH);
  await step(page, "scan");
  await press(page, "Start camera");
  await expect(page.getByText("The camera was not allowed.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Start camera" })).toBeVisible();
});

test("may use the camera and keep the screen on, on this page only", async ({ request }) => {
  const policy = (await request.get(PATH)).headers()["permissions-policy"];
  expect(policy).toBe(grantedPolicy("camera", "screen-wake-lock"));
});

for (const theme of ["light", "dark"] as const) {
  test(`axe finds no violations in any step, ${theme} theme`, async ({ page }) => {
    await useTheme(page, theme);
    await withKey(page);
    await expectNoAxeViolations(page);
    await step(page, "scan");
    await at(page, "capture-photos").setInputFiles(file("one.png", photo("A+BCD", "100", 10)));
    await expect(at(page, "check")).toBeVisible();
    await expectNoAxeViolations(page);
    await step(page, "results");
    await expectNoAxeViolations(page);
  });
}

test("structured data and Quick facts are the manifest's", async ({ page }) => {
  await openTool(page, PATH);
  await expectStructuredData(page, manifest, PATH);
  await expectQuickFacts(page, manifest);
});
