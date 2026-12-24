import { describe, expect, it } from "vitest";
import {
  CUSTOM_SHEET,
  checkLayout,
  firstChoice,
  labelSheets,
  POINTS_PER_MM,
  perSheet,
  placeOf,
  resolveSheet,
  SHEET_PAPERS,
  sheetSize,
  sheetsFor,
  testPage,
} from "./label-sheets";

const find = (id: string) => {
  const sheet = labelSheets().find((one) => one.id === id);
  if (!sheet) throw new Error(`No sheet ${id}`);
  return sheet;
};

describe("the label sheets", () => {
  it.each(labelSheets().map((sheet) => [sheet.id, sheet] as const))(
    "%s fits its paper, and its name says its count",
    (_, sheet) => {
      expect(checkLayout(sheet)).toBeNull();
      expect(sheet.label.startsWith(`${perSheet(sheet)} labels`)).toBe(true);
      // Cut evenly: what is left over on the two sides is the same within 1.5 mm.
      const paper = SHEET_PAPERS[sheet.paper];
      const right = paper.width - sheet.left - (sheet.columns - 1) * sheet.pitchX - sheet.width;
      const bottom = paper.height - sheet.top - (sheet.rows - 1) * sheet.pitchY - sheet.height;
      expect(Math.abs(right - sheet.left)).toBeLessThan(1.5);
      expect(Math.abs(bottom - sheet.top)).toBeLessThan(1.5);
    },
  );

  it("have different ids and names", () => {
    const sheets = labelSheets();
    expect(new Set(sheets.map((sheet) => sheet.id)).size).toBe(sheets.length);
    expect(new Set(sheets.map((sheet) => sheet.label)).size).toBe(sheets.length);
  });
});

describe("placeOf", () => {
  const sheet = find("a4-21");

  it("fills rows from the top left, and goes on to the next sheet", () => {
    const first = placeOf(sheet, 0);
    expect(first.page).toBe(0);
    expect(first.x / POINTS_PER_MM).toBeCloseTo(7.25);
    expect(first.y / POINTS_PER_MM).toBeCloseTo(15.15);
    expect(placeOf(sheet, 4).x / POINTS_PER_MM).toBeCloseTo(7.25 + 66);
    expect(placeOf(sheet, 4).y / POINTS_PER_MM).toBeCloseTo(15.15 + 38.1);
    expect(placeOf(sheet, 21)).toEqual({ ...first, page: 1 });
  });

  it("starts at any label and moves by the nudge", () => {
    expect(placeOf(sheet, 0, 5)).toEqual(placeOf(sheet, 4));
    expect(placeOf(sheet, 1, 21).page).toBe(1);
    const moved = placeOf(sheet, 0, 1, { x: 1.5, y: -0.5 });
    expect(moved.x - placeOf(sheet, 0).x).toBeCloseTo(1.5 * POINTS_PER_MM);
    expect(moved.y - placeOf(sheet, 0).y).toBeCloseTo(-0.5 * POINTS_PER_MM);
  });

  it("counts the sheets", () => {
    expect(sheetsFor(sheet, 0)).toBe(0);
    expect(sheetsFor(sheet, 21)).toBe(1);
    expect(sheetsFor(sheet, 21, 2)).toBe(2);
    expect(sheetSize(sheet).width).toBeCloseTo(595.28, 1);
    expect(sheetSize(find("us-30")).height).toBeCloseTo(792, 5);
  });
});

describe("checkLayout", () => {
  const sheet = find("a4-21");
  it.each([
    [{ width: Number.NaN }, /number/],
    [{ columns: 2.5 }, /whole numbers/],
    [{ columns: 30 }, /at most 20/],
    [{ height: 2 }, /at least/],
    [{ left: -1 }, /margins/],
    [{ pitchX: 60 }, /column to column/],
    [{ pitchY: 30 }, /row to row/],
    [{ left: 20 }, /wider/],
    [{ rows: 8 }, /higher/],
  ] as const)("refuses %o", (change, message) => {
    expect(checkLayout({ ...sheet, ...change })).toMatch(message);
  });
});

describe("the form", () => {
  const choice = firstChoice();

  it("starts with a listed sheet that needs nothing typed", () => {
    expect(resolveSheet(choice)).toMatchObject({
      ok: true,
      start: 1,
      nudge: { x: 0, y: 0 },
      sheet: { id: "a4-21" },
    });
    expect(resolveSheet({ ...choice, id: CUSTOM_SHEET })).toMatchObject({ ok: true });
  });

  it("reads typed measurements, with a comma or a point", () => {
    const custom = { ...choice.custom, columns: "1", width: "100,5", left: "5.5", pitchX: "" };
    const resolved = resolveSheet({ ...choice, id: CUSTOM_SHEET, custom, nudgeX: "-1,5" });
    expect(resolved).toMatchObject({
      ok: true,
      sheet: { columns: 1, width: 100.5, left: 5.5 },
      nudge: { x: -1.5, y: 0 },
    });
  });

  it.each([
    [{ start: "22" }, /1 to 21/],
    [{ start: "" }, /1 to 21/],
    [{ nudgeY: "15" }, /-10 to 10/],
    [{ nudgeX: "a" }, /-10 to 10/],
    [{ id: "custom", custom: { ...firstChoice().custom, rows: "" } }, /every measurement/],
  ])("explains what is wrong with %o", (change, message) => {
    const resolved = resolveSheet({ ...firstChoice(), ...change });
    expect(resolved.ok ? "" : resolved.error).toMatch(message);
  });
});

describe("testPage", () => {
  it("draws the edge and the number of every label, moved by the nudge", () => {
    const measurer = {
      has: () => true,
      width: (text: string, _key: string, size: number) => text.length * size * 0.5,
    };
    const sheet = find("a4-21");
    const page = testPage(sheet, { x: 2, y: 0 }, { measurer, tally: { missing: {} } });
    const edges = page.marks.filter((mark) => mark.kind === "path");
    const words = page.marks.flatMap((mark) => (mark.kind === "text" ? [mark.text] : []));
    expect(edges).toHaveLength(21);
    expect(edges[0]).toMatchObject({ x: (7.25 + 2) * POINTS_PER_MM });
    expect(words.filter((text) => /^\d+$/.test(text))).toHaveLength(21);
    expect(words).toContain("Print at 100%");
  });
});
