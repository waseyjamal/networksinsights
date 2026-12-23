import type { FontKey, Measurer } from "@networksinsights/tool-sdk/pdf-fonts";
import { openWorkbook, readSheet } from "@networksinsights/tool-sdk/xlsx";
import { describe, expect, it } from "vitest";
import { cut, headerParts } from "./layout";
import {
  checkFile,
  drawPage,
  fontsNeeded,
  type LayoutOptions,
  type Leftover,
  LIMITS,
  type Mark,
  MESSAGES,
  notesFor,
  officeMessage,
  outputName,
  type PdfPage,
  placeGrid,
  planPages,
  regionOf,
  usedRange,
} from "./logic";

const MAIN = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";

/** Every letter half as wide as its size; Latin and Devanagari only, by their own fonts. */
const MEASURER: Measurer = {
  width: (text, _font, size) => [...text].length * size * 0.5,
  has: (code, font: FontKey) =>
    font.startsWith("deva") ? code >= 0x900 : code < 0x250 || code === 0x20b9,
  metrics: () => ({ ascent: 0.8, descent: 0.2 }),
};

const OPTIONS: LayoutOptions = {
  fit: "width",
  paper: "a4",
  orientation: "auto",
  gridLines: false,
  region: "us",
  fileName: "book.xlsx",
  date: "2/5/2026",
  time: "10:00",
};

const STYLES = `<fonts><font><sz val="10"/><name val="Arial"/></font><font><b/><sz val="10"/><name val="Arial"/></font></fonts><fills><fill/><fill><patternFill patternType="solid"><fgColor rgb="FFFFF2CC"/></patternFill></fill></fills><borders><border/><border><left style="thin"/><right style="thin"/><top style="thin"/><bottom style="thin"/></border></borders><cellXfs><xf fontId="0"/><xf fontId="1" fillId="1" borderId="1"/><xf fontId="0"><alignment wrapText="1" vertical="top"/></xf><xf fontId="0"><alignment horizontal="center" textRotation="90"/></xf><xf fontId="0"><alignment horizontal="right"/></xf></cellXfs>`;

const text = (ref: string, value: string, style = 0) =>
  `<c r="${ref}" s="${style}" t="inlineStr"><is><t xml:space="preserve">${value}</t></is></c>`;
const number = (ref: string, value: number, style = 0) =>
  `<c r="${ref}" s="${style}"><v>${value}</v></c>`;

function draw(xml: string, options: Partial<LayoutOptions> = {}, names = "") {
  const files: Record<string, string> = {
    "_rels/.rels": `<Relationships><Relationship Id="a" Type="${REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    "xl/workbook.xml": `<workbook xmlns="${MAIN}" xmlns:r="${REL}"><sheets><sheet name="One" sheetId="1" r:id="r1"/></sheets><definedNames>${names}</definedNames></workbook>`,
    "xl/_rels/workbook.xml.rels": `<Relationships><Relationship Id="r1" Type="${REL}/worksheet" Target="s.xml"/><Relationship Id="r2" Type="${REL}/styles" Target="styles.xml"/></Relationships>`,
    "xl/styles.xml": `<styleSheet xmlns="${MAIN}">${STYLES}</styleSheet>`,
    "xl/s.xml": `<worksheet xmlns="${MAIN}" xmlns:r="${REL}">${xml}</worksheet>`,
  };
  const book = openWorkbook((path) => files[path] ?? null);
  const sheet = readSheet(book, 0);
  const env = { measurer: MEASURER, tally: { missing: {} as Record<string, number>, unsaved: 0 } };
  const all = { ...OPTIONS, ...options };
  const range = sheet.printArea[0] ?? usedRange(sheet, book);
  const plans = range ? planPages(placeGrid(sheet, book, range, env, all.region), all) : [];
  const pages = plans.map((plan, i) => drawPage(plan, i + 1, plans.length, all, env));
  return { book, sheet, plans, pages, tally: env.tally };
}

type TextMark = Extract<Mark, { kind: "text" }>;
const texts = (page: PdfPage | undefined) =>
  (page?.marks ?? []).filter((mark): mark is TextMark => mark.kind === "text");
const words = (page: PdfPage | undefined) => texts(page).map((mark) => mark.text);
const of = <Kind extends Mark["kind"]>(page: PdfPage | undefined, kind: Kind) =>
  (page?.marks ?? []).filter((mark): mark is Extract<Mark, { kind: Kind }> => mark.kind === kind);

describe("files and words", () => {
  it("takes .xlsx and .xlsm up to 25 MB, and explains the others", () => {
    expect(checkFile({ name: "a.xlsx", size: LIMITS.maxInputBytes })).toBeNull();
    expect(checkFile({ name: "a.XLSM", size: 1 })).toBeNull();
    expect(checkFile({ name: "a.xlsx", size: LIMITS.maxInputBytes + 1 })).toMatch("25 MB");
    expect(checkFile({ name: "a.xls", size: 1 })).toBe(MESSAGES.oldExcel);
    expect(checkFile({ name: "a.xlsb", size: 1 })).toBe(MESSAGES.binary);
    expect(checkFile({ name: "a.docx", size: 1 })).toBe(MESSAGES.notExcel);
    expect(officeMessage("protected")).toBe(MESSAGES.oldExcel);
    expect(officeMessage("bomb")).toBe(MESSAGES.bomb);
    expect(outputName("Budget 2026.xlsx")).toBe("Budget 2026.pdf");
  });

  it("knows the region from the browser's language", () => {
    expect(["en-US", "en-IN", "hi", "en-GB", "de"].map(regionOf)).toEqual([
      "us",
      "in",
      "in",
      "other",
      "other",
    ]);
  });

  it("names everything that was left out, and is silent when nothing was", () => {
    const none: Leftover = {
      missing: {},
      unsaved: 0,
      charts: 0,
      shapes: 0,
      conditional: [],
      empty: [],
      pictures: 0,
      cut: false,
      scale: 1,
    };
    expect(notesFor(none)).toEqual([]);
    const all = notesFor({
      missing: { Tamil: 2 },
      unsaved: 1,
      charts: 2,
      shapes: 1,
      conditional: ["Data"],
      empty: ["Notes"],
      pictures: 1,
      cut: true,
      scale: 0.31,
    });
    expect(all).toHaveLength(9);
    expect(all.join(" ")).toMatch(
      /2 charts were.*1 shape.*Data.*1 formula has.*Tamil \(2 characters\).*Notes.*31%.*1,000 pages/s,
    );
  });
});

describe("cells", () => {
  it("puts text left, numbers right and true or false in the middle", () => {
    const { pages, sheet } = draw(
      `<cols><col min="1" max="3" width="20"/></cols><sheetData><row r="1">${text("A1", "ab")}${number("B1", 12)}<c r="C1" t="b"><v>1</v></c></row></sheetData>`,
    );
    const { left } = sheet.setup.margins;
    const [a, b, c] = texts(pages[0]);
    const wide = Math.round(20 * 7) * 0.75;
    expect(a).toMatchObject({ text: "ab", x: left + 2 });
    expect((b?.x ?? 0) + (b?.size ?? 0)).toBeCloseTo(left + 2 * wide - 2, 3);
    expect((c?.x ?? 0) + (c?.size ?? 0)).toBeCloseTo(left + 2.5 * wide, 3);
  });

  it("runs long text on over empty cells, and stops it at a filled one", () => {
    const long = "a text that is much longer than its cell";
    const free = draw(
      `<sheetData><row r="1">${text("A1", long)}${text("H1", "x")}</row></sheetData>`,
    );
    const shut = draw(
      `<sheetData><row r="1">${text("A1", long)}${text("B1", "x")}</row></sheetData>`,
    );
    // One clip for the page's block; a second one only where the text is cut.
    expect(of(free.pages[0], "clip")).toHaveLength(1);
    const clips = of(shut.pages[0], "clip");
    expect(clips).toHaveLength(2);
    expect(clips[1]?.width).toBeCloseTo(48, 0);
    expect(of(shut.pages[0], "unclip")).toHaveLength(2);
  });

  it("makes a number too long for its cell smaller, never ####", () => {
    const { pages } = draw(
      `<cols><col min="1" max="1" width="4"/></cols><sheetData><row r="1">${number("A1", 1234567890)}</row></sheetData>`,
    );
    const [mark] = texts(pages[0]);
    expect(mark?.text).toBe("1234567890");
    expect(mark?.size).toBeLessThan(5);
  });

  it("wraps text at spaces and makes its row tall enough", () => {
    const { pages, plans } = draw(
      `<cols><col min="1" max="1" width="10"/></cols><sheetData><row r="1" ht="12">${text("A1", "one two three four five", 2)}</row><row r="2">${text("A2", "next")}</row></sheetData>`,
    );
    expect(words(pages[0])).toEqual(["one two", "three four", "five", "next"]);
    expect(plans[0]?.grid.y[1]).toBeGreaterThan(3 * 12);
  });

  it("breaks a word longer than the cell between letters, never inside a Hindi syllable", () => {
    const { pages } = draw(
      `<cols><col min="1" max="1" width="3"/></cols><sheetData><row r="1">${text("A1", "किताबकिताब", 2)}</row></sheetData>`,
    );
    const lines = words(pages[0]);
    expect(lines.join("")).toBe("किताबकिताब");
    expect(lines.length).toBeGreaterThan(1);
    expect(lines.every((line) => !/^\p{M}/u.test(line))).toBe(true);
    expect(texts(pages[0]).every((mark) => mark.font === "deva" && mark.actualText)).toBe(true);
  });

  it("draws a merged block once, with no lines inside it", () => {
    const { pages } = draw(
      `<sheetData><row r="1">${text("A1", "Title", 1)}<c r="B1" s="1"/></row><row r="2"><c r="A2" s="1"/><c r="B2" s="1"/></row></sheetData><mergeCells><mergeCell ref="A1:B2"/></mergeCells>`,
    );
    const rects = of(pages[0], "rect");
    expect(rects).toHaveLength(1);
    expect(rects[0]).toMatchObject({ width: 96, height: 30, color: "FFF2CC" });
    // Each side of the block in two parts, one a cell.
    expect(of(pages[0], "line")).toHaveLength(8);
  });

  it("joins neighbours of one colour, draws a shared border once, and turns text", () => {
    const { pages } = draw(
      `<sheetData><row r="1">${text("A1", "a", 1)}${text("B1", "b", 1)}${text("C1", "up", 3)}</row></sheetData>`,
    );
    expect(of(pages[0], "rect")).toHaveLength(1);
    expect(of(pages[0], "line")).toHaveLength(7);
    expect(texts(pages[0]).map((mark) => mark.angle)).toEqual([0, 0, 90]);
  });

  it("counts characters with no font and formulas with no saved value, once each", () => {
    const { tally, pages } = draw(
      `<sheetData><row r="1">${text("A1", "வண", 2)}<c r="B1"><f>1+1</f></c></row></sheetData>`,
    );
    expect(tally).toEqual({ missing: { Tamil: 2 }, unsaved: 1 });
    expect(words(pages[0])).toHaveLength(1);
  });
});

describe("pages", () => {
  const wide = (columns: number, rows = 1) =>
    `<sheetData>${Array.from(
      { length: rows },
      (_, r) =>
        `<row r="${r + 1}">${Array.from({ length: columns }, (_, c) => number(`${String.fromCharCode(65 + c)}${r + 1}`, c)).join("")}</row>`,
    ).join("")}</sheetData>`;

  it("fits all columns on one page, turning a wide sheet and shrinking it", () => {
    const { plans } = draw(wide(20));
    expect(plans).toHaveLength(1);
    expect(plans[0]?.width).toBeGreaterThan(plans[0]?.height ?? 0);
    expect(plans[0]?.scale).toBeCloseTo((841.89 - 100.8) / 960, 3);
    expect(draw(wide(5)).plans[0]).toMatchObject({ scale: 1, width: 595.28 });
  });

  it("prints at actual size on as many pages as it takes: down, then across", () => {
    const { plans } = draw(wide(20, 60), { fit: "actual" });
    expect(plans.map((plan) => plan.cols[0])).toEqual([0, 0, 10, 10]);
    expect(plans.map((plan) => plan.rows[0])).toEqual([0, 48, 0, 48]);
  });

  it("repeats the title rows on every page after their own", () => {
    const names = `<definedName name="_xlnm.Print_Titles" localSheetId="0">One!$1:$1</definedName>`;
    const { pages, plans } = draw(wide(2, 100), {}, names);
    expect(plans.map((plan) => plan.titles)).toEqual([null, [0, 1], [0, 1]]);
    // The second page starts with row 1 again, then goes on where the first one stopped.
    expect(plans[1]?.rows[0]).toBe(plans[0]?.rows[1]);
    expect(of(pages[1], "clip")).toHaveLength(2);
  });

  it("follows the print area, the page breaks and the paper of the workbook", () => {
    const names = `<definedName name="_xlnm.Print_Area" localSheetId="0">One!$B$2:$C$9</definedName>`;
    const setup = `<pageSetup paperSize="5" orientation="landscape"/><rowBreaks><brk id="4"/></rowBreaks>`;
    const { plans } = draw(wide(6, 20) + setup, { fit: "file", paper: "auto" }, names);
    expect(plans).toHaveLength(2);
    expect(plans[0]).toMatchObject({ width: 1008, height: 612, rows: [0, 3], cols: [0, 2] });
  });

  it("cuts anywhere without losing or repeating a row, whatever the sizes", () => {
    const starts = Float64Array.from([0, 10, 500, 500, 510, 2000, 2010]);
    expect(cut(starts, 100)).toEqual([
      [0, 1],
      [1, 2],
      [2, 4],
      [4, 5],
      [5, 6],
    ]);
    expect(cut(starts, 5000, new Set([1]))).toEqual([
      [0, 1],
      [1, 6],
    ]);
  });

  it("fills in headers and footers", () => {
    const values = { page: 2, pages: 5, sheet: "One", file: "b.xlsx", date: "D", time: "T" };
    expect(headerParts('&L&"Arial,Bold"&12&F&C&KFF0000Page &P of &N&R&A && more', values)).toEqual([
      "b.xlsx",
      "Page 2 of 5",
      "One & more",
    ]);
    const { pages } = draw(
      `${wide(1)}<headerFooter><oddFooter>&amp;P/&amp;N</oddFooter></headerFooter>`,
    );
    expect(words(pages[0]).at(-1)).toBe("1/1");
  });

  it("does not stretch over coloured rows that run to the end of the sheet", () => {
    const far = `<sheetData><row r="1">${text("A1", "a")}<c r="XFD1" s="1"/></row></sheetData>`;
    const fills = far.replace('s="1"', 's="9"');
    expect(draw(fills).plans[0]?.cols).toEqual([0, 1]);
    expect(draw("<sheetData/>").pages).toEqual([]);
  });
});

it("asks only for the fonts the sheets use", () => {
  const { book, sheet } = draw(
    `<sheetData><row r="1">${text("A1", "हिंदी")}${text("B1", "bold", 1)}</row></sheetData>`,
  );
  expect(fontsNeeded(book, [sheet]).sort()).toEqual(["deva", "sans", "sans-bold"]);
});
