import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { strFromU8, unzipSync } from "fflate";
import { MESSAGES, SEVEN_ASSETS } from "../../../tools/converters/rar-7z-extractor/logic";
import manifest from "../../../tools/converters/rar-7z-extractor/tool.config";
import { edgeURL } from "./edge";
import { collectErrors } from "./helpers";
import { save } from "./support/charts";
import {
  expectNoAxeViolations,
  expectQuickFacts,
  expectStructuredData,
  openTool,
  useTheme,
  watchViolations,
} from "./tool-page";

// RAR and 7Z Extractor against `wrangler dev` (real CSP and headers): 7-Zip's WebAssembly, fetched from
// /vendor/7z-wasm/, opens real archives (e2e/fixtures/README.md) in the tool's worker, and every file it
// saves is read back.

test.use({ baseURL: edgeURL });
test.setTimeout(120_000);

const PATH = "/rar-7z-extractor/";
const at = (page: Page, part: string) => page.locator(`#rar-7z-extractor-${part}`);
const fixture = (name: string) => join(import.meta.dirname, "fixtures", "archives", name);
const open = (page: Page, ...names: string[]) => at(page, "file").setInputFiles(names.map(fixture));
const ready = { timeout: 60_000 };

test("opens a RAR, saves one file and everything as a ZIP", async ({ page }) => {
  const errors = collectErrors(page);
  const violations = await watchViolations(page);
  const requests: string[] = [];
  page.on("request", (request) => requests.push(request.url()));
  await openTool(page, PATH);
  expect(requests.filter((url) => url.includes("/vendor/"))).toEqual([]);
  await open(page, "rar5-files.rar");
  await expect(at(page, "summary")).toHaveText("rar5-files.rar: 4 files, 16 KB unpacked", ready);
  expect(
    requests.filter((url) => url.includes("/vendor/")).map((url) => new URL(url).pathname),
  ).toEqual([`${SEVEN_ASSETS}7zz.wasm`]);
  const one = await save(page, "Save test1.bin");
  expect(one.name).toBe("test1.bin");
  expect(one.bytes).toHaveLength(4096);
  const all = await save(page, "Save all as a ZIP");
  expect(all.name).toBe("rar5-files.zip");
  const files = unzipSync(all.bytes);
  expect(Object.keys(files)).toEqual(["test1.bin", "test2.bin", "test3.bin", "test4.bin"]);
  expect(Buffer.from(files["test1.bin"] ?? []).equals(one.bytes)).toBe(true);
  await expect(at(page, "status")).toHaveText("4 files are saved in rar5-files.zip.");
  expect(errors).toEqual([]);
  expect(await violations()).toEqual([]);
});

test("puts a split archive together, and asks for the parts that are missing", async ({ page }) => {
  await openTool(page, PATH);
  await open(page, "split.part2.rar");
  await expect(at(page, "error")).toHaveText(MESSAGES.noFirst);
  await open(page, "split.part1.rar", "split.part3.rar");
  await expect(at(page, "error")).toHaveText(MESSAGES.missingPart);
  await open(page, "split.part3.rar", "split.part1.rar", "split.part4.rar", "split.part2.rar");
  await expect(at(page, "summary")).toContainText("split.part1.rar: ", ready);
  const all = await save(page, "Save all as a ZIP");
  expect(all.name).toBe("split.zip");
  expect(Object.values(unzipSync(all.bytes)).some((bytes) => bytes.length > 60_000)).toBe(true);
});

for (const [name, password] of [
  ["rar5-locked-names.rar", "password"],
  ["locked-names.7z", "12345678"],
] as const) {
  test(`asks for the password of ${name}, and says when it is wrong`, async ({ page }) => {
    await openTool(page, PATH);
    await open(page, name);
    await expect(page.getByText(MESSAGES.password)).toBeVisible(ready);
    await at(page, "password").fill("wrong");
    await page.getByRole("button", { name: "Open", exact: true }).click();
    await expect(at(page, "error")).toHaveText(MESSAGES.wrongPassword, ready);
    await at(page, "password").fill(password);
    await page.getByRole("button", { name: "Open", exact: true }).click();
    await expect(at(page, "summary")).toBeVisible(ready);
    const files = unzipSync((await save(page, "Save all as a ZIP")).bytes);
    expect(Object.values(files).every((bytes) => bytes.length > 0)).toBe(true);
    // The password is kept nowhere.
    expect(await page.evaluate(() => JSON.stringify({ ...window.localStorage }))).not.toContain(
      password,
    );
  });
}

test("names the file another password locks, and opens that one with its own", async ({ page }) => {
  await openTool(page, PATH);
  await open(page, "rar5-two-passwords.rar");
  await expect(at(page, "summary")).toBeVisible(ready);
  await expect(page.getByRole("button", { name: "Save all as a ZIP" })).toBeDisabled();
  await at(page, "password").fill("password");
  const files = unzipSync((await save(page, "Save all as a ZIP")).bytes);
  expect(Object.keys(files)).toEqual(["a.txt", "b.txt", "c.txt"]);
  await expect(at(page, "left")).toHaveText(`d.txt: ${MESSAGES.wrongForFile}`);
  await page.getByRole("button", { name: "Save d.txt" }).click();
  await expect(page.locator('[data-entry="d.txt"]')).toContainText(MESSAGES.wrongForFile);
  await at(page, "password").fill("password2");
  expect(strFromU8((await save(page, "Save d.txt")).bytes)).not.toBe("");
});

test("leaves links out, and says what it cannot open", async ({ page }) => {
  await openTool(page, PATH);
  await open(page, "rar5-link.rar");
  await expect(page.locator("[data-entry]").filter({ hasText: MESSAGES.link })).toHaveCount(
    2,
    ready,
  );
  expect(Object.keys(unzipSync((await save(page, "Save all as a ZIP")).bytes))).toEqual([
    "file.txt",
  ]);
  await expect(at(page, "status")).toContainText("2 links were left out.");
  await open(page, "zstandard.7z");
  await page.getByRole("button", { name: "Save all as a ZIP" }).click(ready);
  await expect(at(page, "error")).toHaveText(MESSAGES.unsupported, ready);
  await at(page, "file").setInputFiles({
    name: "photo.rar",
    mimeType: "application/octet-stream",
    buffer: Buffer.from("not an archive"),
  });
  await expect(at(page, "error")).toHaveText(MESSAGES.notArchive);
  await at(page, "file").setInputFiles({
    name: "cut.rar",
    mimeType: "application/octet-stream",
    buffer: readFileSync(fixture("rar5-files.rar")).subarray(0, 30),
  });
  await expect(at(page, "error")).toHaveText(MESSAGES.damaged, ready);
  await at(page, "file").setInputFiles({
    name: "half.rar",
    mimeType: "application/octet-stream",
    buffer: readFileSync(fixture("rar5-files.rar")).subarray(0, 1000),
  });
  await expect(at(page, "cut")).toHaveText(MESSAGES.cut, ready);
  expect(Object.keys(unzipSync((await save(page, "Save all as a ZIP")).bytes))).toEqual([
    "test1.bin",
    "test2.bin",
  ]);
  await expect(at(page, "left")).toHaveText(`test3.bin: ${MESSAGES.damagedFile}`);
  expect((await save(page, "Save test2.bin")).bytes).toHaveLength(4096);
});

for (const theme of ["light", "dark"] as const) {
  test(`axe finds no violations with an archive open, ${theme} theme`, async ({ page }) => {
    await useTheme(page, theme);
    await openTool(page, PATH);
    await open(page, "rar5-two-passwords.rar");
    await expect(at(page, "summary")).toBeVisible(ready);
    await expectNoAxeViolations(page);
  });
}

test("structured data and Quick facts are the manifest's", async ({ page }) => {
  await openTool(page, PATH);
  await expectStructuredData(page, manifest, PATH);
  await expectQuickFacts(page, manifest);
});
