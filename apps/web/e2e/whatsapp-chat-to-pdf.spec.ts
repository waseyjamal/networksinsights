import { readFileSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import { strToU8, zipSync } from "fflate";
import manifest from "../../../tools/pdf/whatsapp-chat-to-pdf/tool.config";
import { edgeURL } from "./edge";
import { collectErrors } from "./helpers";
import { makeTestPng } from "./support/test-image";
import { pdfImageCounts, pdfPages, pdfTexts } from "./support/test-pdf";
import {
  expectNoAxeViolations,
  expectQuickFacts,
  expectStructuredData,
  openTool,
  useTheme,
  watchViolations,
} from "./tool-page";

// WhatsApp Chat to PDF against `wrangler dev` (real CSP and headers): exports made here, in the forms
// of Android and iPhone, become PDFs whose text, photos and pages are read back with PDF.js and pdf-lib.

test.use({ baseURL: edgeURL });
test.setTimeout(180_000);

const PATH = "/whatsapp-chat-to-pdf/";
const at = (page: Page, name: string) => page.locator(`#whatsapp-chat-to-pdf-${name}`);
const PHOTO = "IMG-20260305-WA0001.png";

const CHAT = [
  "04/03/2026, 20:00 - Messages and calls are end-to-end encrypted. Tap to learn more.",
  "04/03/2026, 20:01 - Asha: Good evening 🙂",
  "05/03/2026, 21:05 - Ravi: नमस्ते दुनिया",
  `05/03/2026, 21:06 - Asha: ${PHOTO} (file attached)`,
  "The beach",
  "14/03/2026, 09:00 - Ravi: Last one",
].join("\n");

const txt = (name: string, text: string) => ({
  name,
  mimeType: "text/plain",
  buffer: Buffer.from(text, "utf8"),
});
const zip = (name: string, files: Record<string, Uint8Array>) => ({
  name,
  mimeType: "application/zip",
  buffer: Buffer.from(zipSync(files)),
});

async function download(page: Page) {
  const [saved] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Download PDF" }).click(),
  ]);
  return { name: saved.suggestedFilename(), bytes: readFileSync((await saved.path()) ?? "") };
}

test("turns a ZIP with a photo into a PDF with names, days, Hindi and the photo", async ({
  page,
}) => {
  const errors = collectErrors(page);
  const violations = await watchViolations(page);
  await openTool(page, PATH);
  const photo = await makeTestPng(page, PHOTO, { width: 60, height: 40 });
  await at(page, "file").setInputFiles(
    zip("WhatsApp Chat with Ravi.zip", {
      "WhatsApp Chat with Ravi.txt": strToU8(CHAT),
      [PHOTO]: new Uint8Array(photo.buffer),
    }),
  );
  await expect(at(page, "facts")).toContainText(
    "4 messages from 2 people, 4 March 2026 to 14 March 2026. 1 photo",
  );
  await expect(at(page, "heading")).toHaveValue("WhatsApp chat with Ravi");
  await expect(at(page, "preview")).toBeVisible({ timeout: 60_000 });
  await expect(at(page, "missing")).toHaveCount(0);

  const { name, bytes } = await download(page);
  // WebKit on Linux (CI) writes the spaces of a download name as underscores.
  expect(name).toMatch(/^WhatsApp[ _]chat[ _]with[ _]Ravi\.pdf$/);
  const [text = ""] = await pdfTexts(bytes);
  for (const words of [
    "5 March 2026",
    "Asha",
    "Good evening",
    "The beach",
    "Last one",
    "Page 1 of 1",
  ])
    expect(text).toContain(words);
  // The photo and the one emoji.
  expect(await pdfImageCounts(bytes)).toEqual([2]);
  await expect(at(page, "message")).toContainText("4 messages and 1 photo on 1 page");
  expect(errors).toEqual([]);
  expect(await violations()).toEqual([]);
});

test("keeps to the days chosen, without photos, on Letter paper", async ({ page }) => {
  await openTool(page, PATH);
  await at(page, "file").setInputFiles(txt("WhatsApp Chat with Ravi.txt", CHAT));
  await expect(at(page, "facts")).toContainText("No photos in this file");
  await at(page, "to").fill("2026-03-04");
  await at(page, "paper").selectOption("letter");
  await at(page, "me").selectOption("Asha");
  const { bytes } = await download(page);
  const [text = ""] = await pdfTexts(bytes);
  expect(text).toContain("1 message, 4 March 2026");
  expect(text).not.toContain("Last one");
  expect((await pdfPages(bytes))[0]).toMatchObject({ width: 612, height: 792 });
  await at(page, "from").fill("2026-03-10");
  await expect(page.locator("main")).toContainText("This day is before the first one.");
  await expect(page.getByRole("button", { name: "Download PDF" })).toBeDisabled();
});

test("reads an iPhone export, asks about unclear dates and names a script it cannot draw", async ({
  page,
}) => {
  await openTool(page, PATH);
  const iphone = [
    "[05/03/26, 9:05:33\u202fPM] Asha: வணக்கம்",
    "[05/03/26, 9:06:00\u202fPM] Ravi: Hello",
  ].join("\n");
  await at(page, "file").setInputFiles(
    zip("WhatsApp Chat - Goa Trip.zip", { "_chat.txt": strToU8(iphone) }),
  );
  await expect(at(page, "heading")).toHaveValue("WhatsApp chat with Goa Trip");
  await expect(at(page, "missing")).toContainText("Tamil", { timeout: 60_000 });
  await expect(page.locator("main")).toContainText("These dates can be read both ways");
  await expect(at(page, "facts")).toContainText("5 March 2026");
  await at(page, "order").selectOption("mdy");
  await expect(at(page, "facts")).toContainText("3 May 2026");
});

test("refuses files that are not an exported chat", async ({ page }) => {
  await openTool(page, PATH);
  const alert = page.locator("main .ni-alert");
  const refuse = async (
    file: Parameters<ReturnType<typeof at>["setInputFiles"]>[0],
    says: string,
  ) => {
    await at(page, "file").setInputFiles(file);
    await expect(alert).toContainText(says);
    await expect(at(page, "facts")).toHaveCount(0);
  };
  await refuse(txt("notes.txt", "Milk\nBread"), "No messages were found");
  await refuse(zip("photos.zip", { "a.png": new Uint8Array(4) }), "there is no .txt file in it");
  await refuse(
    { name: "bad.zip", mimeType: "application/zip", buffer: Buffer.from("not a zip") },
    "not an exported chat",
  );
  await refuse(
    { name: "chat.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF") },
    "not an exported chat",
  );
});

for (const theme of ["light", "dark"] as const) {
  test(`has no axe violations with a chat open in ${theme}`, async ({ page }) => {
    await useTheme(page, theme);
    await openTool(page, PATH);
    await at(page, "file").setInputFiles(txt("WhatsApp Chat with Ravi.txt", CHAT));
    await expect(at(page, "preview")).toBeVisible({ timeout: 60_000 });
    await expectNoAxeViolations(page);
  });
}

test("says the same in its structured data and Quick facts", async ({ page }) => {
  await openTool(page, PATH);
  await expectStructuredData(page, manifest, PATH);
  await expectQuickFacts(page, manifest);
});
