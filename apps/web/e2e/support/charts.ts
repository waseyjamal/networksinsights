import { readFileSync } from "node:fs";
import { expect, type Page } from "@playwright/test";
import { openTool } from "../tool-page";
import { numberCell, testWorkbook, textCell } from "./test-workbook";

// What the specs of the charts and planners share (ADR 0096): their downloads, an Excel list, and the
// life of the work they keep.

export async function save(page: Page, name: string) {
  const [saved] = await Promise.all([
    page.waitForEvent("download", { timeout: 60_000 }),
    page.getByRole("button", { name, exact: true }).click(),
  ]);
  return { name: saved.suggestedFilename(), bytes: readFileSync((await saved.path()) ?? "") };
}

/** An Excel file with one sheet of these rows. */
export const listFile = (rows: readonly (readonly (string | number)[])[]) => ({
  name: "list.xlsx",
  mimeType: "application/octet-stream",
  buffer: testWorkbook([
    {
      name: "List",
      xml: `<sheetData>${rows
        .map(
          (row, r) =>
            `<row r="${r + 1}">${row
              .map((value, c) => {
                const ref = `${String.fromCharCode(65 + c)}${r + 1}`;
                return typeof value === "number" ? numberCell(ref, value) : textCell(ref, value);
              })
              .join("")}</row>`,
        )
        .join("")}</sheetData>`,
    },
  ]),
});

/**
 * Work is kept only once there is some, comes back after a reload, goes into a file and comes back from
 * it, and leaves nothing behind when it is deleted. A file of something else is refused.
 */
export async function expectKeptWork(
  page: Page,
  id: string,
  make: () => Promise<void>,
  isBack: () => Promise<void>,
) {
  const path = `/${id}/`;
  const status = page.locator(`#${id}-work-status`);
  const kept = () => page.evaluate((key) => window.localStorage.getItem(key), `ni-tool-${id}`);
  await openTool(page, path);
  await expect(status).toHaveAttribute("data-status", "new");
  expect(await kept()).toBeNull();
  await make();
  await expect(status).toHaveAttribute("data-status", "kept");
  await openTool(page, path);
  await isBack();

  const file = await save(page, "Save to a file");
  expect(file.name).toMatch(/\.json$/);
  await page.locator(`#${id}-work-delete`).click();
  await page.locator(`#${id}-work-delete`).click();
  await expect(status).toHaveAttribute("data-status", "deleted");
  expect(await kept()).toBeNull();
  await openTool(page, path);
  await expect(status).toHaveAttribute("data-status", "new");

  const open = page.locator(`#${id}-work-open`);
  const json = (text: string | Buffer) => ({
    name: "work.json",
    mimeType: "application/json",
    buffer: Buffer.from(text),
  });
  await open.setInputFiles(json('{"format":"something else"}'));
  await expect(page.getByText(/^work\.json: /)).toBeVisible();
  expect(await kept()).toBeNull();
  await open.setInputFiles(json(file.bytes));
  await expect(page.getByText("Opened work.json.")).toBeVisible();
  await isBack();
}
