import { readFileSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import { strToU8, zipSync } from "fflate";
import { PDFDocument, StandardFonts } from "../../../tools/node_modules/pdf-lib/cjs/index.js";
import manifest from "../../../tools/text/ats-resume-checker/tool.config";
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

// ATS Resume Checker against `wrangler dev` (real CSP and headers): resumes made here, a PDF in two
// columns and a Word file with its contact details in the header, become plain text and findings; a
// job advert's words are compared with them; pages without text and files it cannot read are named.

test.use({ baseURL: edgeURL });
test.setTimeout(120_000);

const PATH = "/ats-resume-checker/";
const at = (page: Page, name: string) => page.locator(`#ats-resume-checker-${name}`);
const DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

/** A PDF whose pages hold these texts: [text, left, top], in points. */
async function pdf(name: string, pages: Array<Array<[string, number, number]>>) {
  const document = await PDFDocument.create();
  const font = await document.embedFont(StandardFonts.Helvetica);
  for (const texts of pages) {
    const page = document.addPage([595, 842]);
    for (const [text, x, y] of texts) page.drawText(text, { x, y: 842 - y, size: 11, font });
  }
  return { name, mimeType: "application/pdf", buffer: Buffer.from(await document.save()) };
}

const LEFT = [
  "Skills",
  "Python for all the reports",
  "SQL for all of the data",
  "Excel for each budget",
];
const RIGHT = [
  "Work Experience",
  "Senior analyst at Acme Limited",
  "Managed a team of twelve people",
  "Cut the costs by one tenth",
];
const twoColumns = () =>
  pdf("resume.pdf", [
    [
      ["Asha Verma", 60, 60],
      ["asha.verma@example.com, +91 98765 43210", 60, 80],
      ...LEFT.map((text, row): [string, number, number] => [text, 60, 130 + row * 20]),
      ...RIGHT.map((text, row): [string, number, number] => [text, 320, 130 + row * 20]),
    ],
  ]);

function docx(name: string) {
  const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
  const R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
  const PKG = "http://schemas.openxmlformats.org/package/2006/relationships";
  const p = (text: string) => `<w:p><w:r><w:t>${text}</w:t></w:r></w:p>`;
  const files = {
    "_rels/.rels": `<Relationships xmlns="${PKG}"><Relationship Id="r1" Type="${R}/officeDocument" Target="word/document.xml"/></Relationships>`,
    "word/_rels/document.xml.rels": `<Relationships xmlns="${PKG}"><Relationship Id="h" Type="${R}/header" Target="header1.xml"/></Relationships>`,
    "word/header1.xml": `<w:hdr ${W}>${p("asha@example.com")}${p("+91 98765 43210")}</w:hdr>`,
    "word/document.xml": `<w:document ${W} xmlns:r="${R}"><w:body>${p("Asha Verma")}${p("Work Experience")}<w:tbl><w:tr><w:tc>${p("2019")}</w:tc><w:tc>${p("Analyst")}</w:tc></w:tr></w:tbl>${p("Education")}${p("Skills")}<w:sectPr><w:headerReference w:type="default" r:id="h"/></w:sectPr></w:body></w:document>`,
  };
  const zipped = zipSync(
    Object.fromEntries(Object.entries(files).map(([path, text]) => [path, strToU8(text)])),
  );
  return { name, mimeType: DOCX, buffer: Buffer.from(zipped) };
}

test("reads a PDF in two columns both ways and saves the text", async ({ page }) => {
  const errors = collectErrors(page);
  const violations = await watchViolations(page);
  await openTool(page, PATH);
  await at(page, "file").setInputFiles(await twoColumns());
  const text = at(page, "text");
  await expect(text).toHaveValue(
    ["Asha Verma", "asha.verma@example.com, +91 98765 43210", ...LEFT, ...RIGHT].join("\n"),
  );
  const findings = at(page, "findings");
  await expect(findings).toContainText("Columns on page 1");
  await expect(findings).toContainText("asha.verma@example.com, +91 98765 43210");
  await expect(findings).toContainText("No usual heading for education");
  await expect(page.locator("main")).toContainText("There is no score here");

  await at(page, "order").selectOption("across");
  await expect(text).toHaveValue(/Python for all the reports Senior analyst at Acme Limited/);
  const [saved] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Download .txt" }).click(),
  ]);
  expect(saved.suggestedFilename()).toBe("resume-text.txt");
  expect(readFileSync((await saved.path()) ?? "", "utf8")).toContain("Skills Work Experience");
  expect(errors).toEqual([]);
  expect(await violations()).toEqual([]);
});

test("reads a Word file and finds the contact details outside its body", async ({ page }) => {
  await openTool(page, PATH);
  await at(page, "file").setInputFiles(docx("resume.docx"));
  await expect(at(page, "text")).toHaveValue(
    "Asha Verma\nWork Experience\n2019\nAnalyst\nEducation\nSkills",
  );
  const findings = at(page, "findings").locator("li");
  await expect(findings.nth(0)).toContainText("The email address is outside the page's own text");
  await expect(findings.nth(1)).toContainText("The phone number is outside the page's own text");
  await expect(at(page, "findings")).toContainText("1 table in the document");
});

test("compares the resume with a job advert, whose words can be changed", async ({ page }) => {
  await openTool(page, PATH);
  await at(page, "advert").fill(
    "We are looking for an analyst with Python, Power BI and Tableau. Team management matters: management of budgets, too.",
  );
  await page.getByRole("button", { name: "Pick out its words" }).click();
  await expect(at(page, "words")).toHaveValue(/Power BI/);
  await expect(at(page, "need-file")).toBeVisible();
  await at(page, "file").setInputFiles(await twoColumns());
  await expect(at(page, "missing")).toContainText("Tableau");
  await expect(at(page, "found")).toContainText("Python");
  await expect(at(page, "form")).toContainText("(you wrote “managed”)");
  await at(page, "words").fill("SQL\nHaskell");
  await expect(at(page, "found")).toContainText("SQL");
  await expect(at(page, "missing").locator("li")).toHaveText(["Haskell"]);
  await expect(at(page, "form")).toHaveCount(0);
});

test("says so when there is no text, and refuses what it cannot read", async ({ page }) => {
  await openTool(page, PATH);
  const alert = page.locator("main .ni-alert");
  await at(page, "file").setInputFiles(await pdf("scan.pdf", [[]]));
  await expect(at(page, "findings").locator("li")).toHaveCount(1);
  await expect(at(page, "findings")).toContainText("There is no text to read");
  await expect(at(page, "text")).toHaveCount(0);
  const refuse = async (name: string, mimeType: string, buffer: Buffer, says: string) => {
    await at(page, "file").setInputFiles({ name, mimeType, buffer });
    await expect(alert).toContainText(says);
    await expect(at(page, "findings")).toHaveCount(0);
  };
  await refuse("old.doc", "application/msword", Buffer.from("x"), "older Word file");
  await refuse("bad.pdf", "application/pdf", Buffer.from("not a pdf"), "damaged");
  await refuse("bad.docx", DOCX, Buffer.from("not a zip"), "not a PDF or a Word document");
  const long = await pdf("long.pdf", Array(31).fill([["Page", 60, 60]]));
  await refuse("long.pdf", long.mimeType, long.buffer, "31 pages");
});

for (const theme of ["light", "dark"] as const) {
  test(`has no axe violations with findings and words in ${theme}`, async ({ page }) => {
    await useTheme(page, theme);
    await openTool(page, PATH);
    await at(page, "file").setInputFiles(await twoColumns());
    await at(page, "advert").fill("Python and Tableau");
    await page.getByRole("button", { name: "Pick out its words" }).click();
    await expect(at(page, "missing")).toBeVisible();
    await expect(at(page, "text")).toBeVisible();
    await expectNoAxeViolations(page);
  });
}

test("says the same in its structured data and Quick facts", async ({ page }) => {
  await openTool(page, PATH);
  await expectStructuredData(page, manifest, PATH);
  await expectQuickFacts(page, manifest);
});
