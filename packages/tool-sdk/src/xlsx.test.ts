import { describe, expect, it } from "vitest";
import {
  openWorkbook,
  type PartReader,
  parseRange,
  parseRef,
  readSheet,
  type Sheet,
  showValue,
  tinted,
  XlsxError,
} from "./xlsx";
import { columnName, sheetName, type WriteSheet, workbookFiles } from "./xlsx-write";

const reader =
  (files: Record<string, string>): PartReader =>
  (path) =>
    files[path] ?? null;

const MAIN = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const RELS = "http://schemas.openxmlformats.org/package/2006/relationships";

/** A workbook of one sheet, from the XML inside its <worksheet>, <styleSheet> and <sst>. */
function book(sheet: string, more: Record<string, string> = {}, styles = "", strings = "") {
  return reader({
    "_rels/.rels": `<Relationships xmlns="${RELS}"><Relationship Id="a" Type="${REL}/officeDocument" Target="/xl/workbook.xml"/></Relationships>`,
    "xl/workbook.xml": `<workbook xmlns="${MAIN}" xmlns:r="${REL}"><sheets><sheet name="One" sheetId="1" r:id="r1"/></sheets><definedNames><definedName name="_xlnm.Print_Area" localSheetId="0">'One'!$A$1:$C$9</definedName><definedName name="_xlnm.Print_Titles" localSheetId="0">One!$1:$2</definedName></definedNames></workbook>`,
    "xl/_rels/workbook.xml.rels": `<Relationships xmlns="${RELS}"><Relationship Id="r1" Type="${REL}/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="r2" Type="${REL}/styles" Target="styles.xml"/><Relationship Id="r3" Type="${REL}/sharedStrings" Target="sharedStrings.xml"/></Relationships>`,
    "xl/worksheets/sheet1.xml": `<worksheet xmlns="${MAIN}" xmlns:r="${REL}">${sheet}</worksheet>`,
    "xl/styles.xml": `<styleSheet xmlns="${MAIN}">${styles}</styleSheet>`,
    "xl/sharedStrings.xml": `<sst xmlns="${MAIN}">${strings}</sst>`,
    ...more,
  });
}

const values = (sheet: Sheet) => sheet.rows.map((row) => row.cells.map((cell) => cell.value));

describe("references", () => {
  it("reads cells and blocks, and names columns", () => {
    expect(parseRef("$C$5")).toEqual({ row: 4, col: 2 });
    expect(parseRef("AA10")).toEqual({ row: 9, col: 26 });
    expect(parseRef("A0")).toBeNull();
    expect(parseRef("A1048577")).toBeNull();
    expect(parseRange("C5:A1")).toEqual({ top: 0, left: 0, bottom: 4, right: 2 });
    expect([0, 25, 26, 701, 702].map(columnName)).toEqual(["A", "Z", "AA", "ZZ", "AAA"]);
  });
});

describe("reading what the writer writes", () => {
  const sheets: WriteSheet[] = [
    {
      name: "Money: in/out",
      columns: 3,
      frozenRows: 1,
      rows: [
        {
          cells: [
            { text: "Date", tone: "header" },
            { text: "Text", tone: "header" },
            { text: "Amount", tone: "header" },
          ],
        },
        {
          cells: [
            { text: "2026-02-05", date: 46058 },
            { text: "=1+1 & <b>" },
            {
              text: "1,234.50",
              number: { value: 1234.5, decimals: 2, grouped: true },
              tone: "added",
            },
          ],
        },
      ],
    },
    { name: "Money: in/out", columns: 0, rows: [] },
  ];

  it("gives back names, dates, numbers and text, and never a formula", () => {
    const files = workbookFiles(sheets);
    expect(Object.values(files).join("")).not.toContain("<f>");
    const opened = openWorkbook(reader(files));
    expect(opened.sheets.map((sheet) => sheet.name)).toEqual([
      "Money  in out",
      "Money  in out (2)",
    ]);
    const sheet = readSheet(opened, 0);
    expect(values(sheet)).toEqual([
      ["Date", "Text", "Amount"],
      [46058, "=1+1 & <b>", 1234.5],
    ]);
    const shown = sheet.rows[1]?.cells.map(
      (cell) =>
        showValue(cell.value, opened.styles[cell.style]?.format ?? "", {
          region: "us",
          date1904: false,
        }).text,
    );
    expect(shown).toEqual(["2026-02-05", "=1+1 & <b>", "1,234.50"]);
    expect(opened.styles[sheet.rows[0]?.cells[0]?.style ?? 0]?.font.bold).toBe(true);
    expect(opened.styles[sheet.rows[1]?.cells[2]?.style ?? 0]?.fill).toBe("D1FAE5");
  });

  it("keeps sheet names within Excel's rules", () => {
    expect(sheetName("a".repeat(40), new Set())).toHaveLength(31);
    expect(sheetName("Data", new Set(["data"]))).toBe("Data (2)");
  });
});

describe("reading a workbook", () => {
  it("reads every kind of cell, cells with no reference, and formulas by their saved value", () => {
    const opened = openWorkbook(
      book(
        `<sheetData><row><c t="s"><v>0</v></c><c t="s"><v>1</v></c><c><v>1.5</v></c></row><row r="4"><c r="B4" t="b"><v>1</v></c><c r="C4" t="e"><v>#N/A</v></c><c r="D4" t="str"><f>A1</f><v>ok</v></c><c r="E4"><f>1+1</f></c><c r="F4" t="inlineStr"><is><t>in_x000D__x000A_line</t></is></c></row></sheetData>`,
        {},
        "",
        `<si><t xml:space="preserve"> plain </t></si><si><r><t>Bold</t></r><r><rPr><b/><color rgb="FFFF0000"/></rPr><t>Red</t></r><rPh><t>no</t></rPh></si>`,
      ),
    );
    const sheet = readSheet(opened, 0);
    expect(values(sheet)).toEqual([
      [" plain ", "BoldRed", 1.5],
      [true, { error: "#N/A" }, "ok", null, "in\nline"],
    ]);
    expect(sheet.rows[1]?.row).toBe(3);
    expect(sheet.rows[1]?.cells[3]).toMatchObject({ col: 4, unsaved: true });
    expect(sheet.rows[0]?.cells[1]?.runs?.[1]).toEqual({
      text: "Red",
      font: { bold: true, color: "FF0000" },
    });
  });

  it("reads styles: fonts, theme colours with a tint, fills, borders, alignment and formats", () => {
    const opened = openWorkbook(
      book(
        "<sheetData/>",
        {},
        `<numFmts><numFmt numFmtId="164" formatCode="0.0"/></numFmts><fonts><font><sz val="10"/><name val="Arial"/><i/></font></fonts><fills><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="solid"><fgColor theme="4" tint="0.8"/></patternFill></fill></fills><borders><border/><border><left style="thin"><color indexed="10"/></left><bottom style="double"/></border></borders><cellXfs><xf numFmtId="164" fontId="0" fillId="1" borderId="1"><alignment horizontal="center" vertical="top" wrapText="1" indent="2" textRotation="135"/></xf></cellXfs>`,
      ),
    );
    expect(opened.styles[0]).toEqual({
      font: {
        name: "Arial",
        size: 10,
        bold: false,
        italic: true,
        underline: false,
        strike: false,
        color: null,
      },
      fill: "DAE3F3",
      border: {
        left: { width: 0.6, dash: "solid", color: "FF0000" },
        bottom: { width: 0.6, dash: "double", color: "000000" },
      },
      horizontal: "center",
      vertical: "top",
      wrap: true,
      shrink: false,
      indent: 2,
      rotation: -45,
      format: "0.0",
    });
    expect(tinted("4472C4", -0.5)).toBe("203864");
  });

  it("reads the layout: columns, merges, print settings, headers and page breaks", () => {
    const opened = openWorkbook(
      book(
        `<sheetPr><pageSetUpPr fitToPage="1"/></sheetPr><sheetFormatPr defaultRowHeight="20"/><cols><col min="2" max="3" width="20" hidden="1"/></cols><sheetData><row r="1" ht="30"/><row r="2" hidden="1"/></sheetData><mergeCells><mergeCell ref="A1:C2"/></mergeCells><conditionalFormatting sqref="A1"/><printOptions gridLines="1"/><pageMargins left="1" right="0.5" top="1" bottom="1" header="0.3" footer="0.3"/><pageSetup paperSize="9" orientation="landscape" fitToHeight="0"/><headerFooter><oddFooter>&amp;CPage &amp;P</oddFooter></headerFooter><rowBreaks count="1"><brk id="5" max="16383" man="1"/></rowBreaks>`,
      ),
    );
    const sheet = readSheet(opened, 0);
    expect(sheet.rows).toEqual([
      { row: 0, height: 30, hidden: false, cells: [] },
      { row: 1, height: null, hidden: true, cells: [] },
    ]);
    expect(sheet.columns).toEqual([{ from: 1, to: 2, width: 20, hidden: true, style: 0 }]);
    expect(sheet.merges).toEqual([{ top: 0, left: 0, bottom: 1, right: 2 }]);
    expect(sheet.defaultHeight).toBe(20);
    expect(sheet.setup).toMatchObject({
      paper: 9,
      landscape: true,
      fit: { width: 1, height: 0 },
      gridLines: true,
      footer: "&CPage &P",
      rowBreaks: [5],
    });
    expect(sheet.setup.margins).toMatchObject({ left: 72, right: 36 });
    expect(sheet.printArea).toEqual([{ top: 0, left: 0, bottom: 8, right: 2 }]);
    expect(sheet.titleRows).toEqual({ from: 0, to: 1 });
    expect(sheet.skipped.conditional).toBe(true);
  });

  it("reads prefixed elements, as some programs write them", () => {
    const files = {
      "xl/worksheets/sheet1.xml": `<x:worksheet xmlns:x="${MAIN}"><x:sheetData><x:row r="1"><x:c r="A1"><x:v>7</x:v></x:c></x:row></x:sheetData></x:worksheet>`,
    };
    expect(values(readSheet(openWorkbook(book("", files)), 0))).toEqual([[7]]);
  });

  it("finds pictures, charts and tables", () => {
    const draw = "http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing";
    const a = "http://schemas.openxmlformats.org/drawingml/2006/main";
    const corner = (tag: string, col: number) =>
      `<d:${tag}><d:col>${col}</d:col><d:colOff>12700</d:colOff><d:row>1</d:row><d:rowOff>0</d:rowOff></d:${tag}>`;
    const files = {
      "xl/worksheets/_rels/sheet1.xml.rels": `<Relationships xmlns="${RELS}"><Relationship Id="d" Type="${REL}/drawing" Target="../drawings/drawing1.xml"/><Relationship Id="t" Type="${REL}/table" Target="../tables/table1.xml"/></Relationships>`,
      "xl/drawings/drawing1.xml": `<d:wsDr xmlns:d="${draw}" xmlns:a="${a}" xmlns:r="${REL}"><d:twoCellAnchor>${corner("from", 0)}${corner("to", 2)}<d:pic><d:blipFill><a:blip r:embed="p"/></d:blipFill><d:spPr><a:xfrm><a:ext cx="127000" cy="254000"/></a:xfrm></d:spPr></d:pic></d:twoCellAnchor><d:twoCellAnchor>${corner("from", 0)}<d:graphicFrame><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"/></a:graphic></d:graphicFrame></d:twoCellAnchor></d:wsDr>`,
      "xl/drawings/_rels/drawing1.xml.rels": `<Relationships xmlns="${RELS}"><Relationship Id="p" Type="${REL}/image" Target="../media/image1.png"/></Relationships>`,
      "xl/tables/table1.xml": `<table xmlns="${MAIN}" ref="A1:B3"><tableStyleInfo name="TableStyleMedium2" showRowStripes="1"/></table>`,
    };
    const sheet = readSheet(openWorkbook(book("<sheetData/>", files)), 0);
    expect(sheet.pictures).toEqual([
      {
        path: "xl/media/image1.png",
        from: { col: 0, colOffset: 1, row: 1, rowOffset: 0 },
        to: { col: 2, colOffset: 1, row: 1, rowOffset: 0 },
        width: 10,
        height: 20,
      },
    ]);
    expect(sheet.skipped.charts).toBe(1);
    expect(sheet.tables).toEqual([
      {
        range: { top: 0, left: 0, bottom: 2, right: 1 },
        style: "TableStyleMedium2",
        headerRow: true,
        totalsRow: false,
        stripes: true,
      },
    ]);
  });

  it("refuses a DOCTYPE anywhere, damage, and a package that is not a workbook", () => {
    const problem = (run: () => unknown) => {
      try {
        run();
      } catch (caught) {
        return caught instanceof XlsxError ? caught.problem : caught;
      }
      return "none";
    };
    const doctype = {
      "xl/worksheets/sheet1.xml": `<!DOCTYPE x [<!ENTITY a "b">]><worksheet xmlns="${MAIN}"><sheetData><row><c><v>1</v></c></row></sheetData></worksheet>`,
    };
    expect(problem(() => readSheet(openWorkbook(book("", doctype)), 0))).toBe("damaged");
    expect(
      problem(() =>
        openWorkbook(book("", { "xl/sharedStrings.xml": `<!DOCTYPE x><sst xmlns="${MAIN}"/>` })),
      ),
    ).toBe("damaged");
    expect(
      problem(() => readSheet(openWorkbook(book("<sheetData><row><c></row></sheetData>")), 0)),
    ).toBe("damaged");
    expect(problem(() => openWorkbook(() => null))).toBe("notExcel");
  });
});
