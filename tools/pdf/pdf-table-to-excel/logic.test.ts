import { strToU8, unzipSync, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import {
  buildTables,
  type Cell,
  checkFile,
  columnAlign,
  columnName,
  csvField,
  emptyPages,
  findColumns,
  hasNoText,
  LIMITS,
  MESSAGES,
  outputName,
  type PageWords,
  pageLines,
  parseNumber,
  parsePages,
  sheetName,
  sheetXml,
  toCsv,
  type Word,
  xlsxFiles,
  xmlText,
} from "./logic";

// A word as PDF.js gives it after the worker has put it on the page: x and the baseline y from the
// top left, a width of half the text size per character, and the text size as its height.
const word = (text: string, x: number, y: number, size = 10): Word => ({
  text,
  x,
  y,
  width: text.length * size * 0.5,
  height: size,
});
/** A word that ends at `right`, as figures in a right-aligned column do. */
const right = (text: string, end: number, y: number, size = 10) =>
  word(text, end - text.length * size * 0.5, y, size);

const header = (y: number) => [
  word("Date", 50, y),
  word("Description", 120, y),
  word("Debit", 390, y),
  word("Credit", 460, y),
  word("Balance", 525, y),
];

/** A bank statement: a title, a header, rows with right-aligned amounts, a wrapped description. */
const statement: PageWords[] = [
  {
    page: 1,
    width: 600,
    words: [
      word("ACME BANK STATEMENT", 50, 40, 14),
      ...header(100),
      word("01/02/2026", 50, 115),
      word("Opening balance", 120, 115),
      right("1,000.00", 570, 115),
      word("02/02/2026", 50, 130),
      // Separate words with a normal space between them join into one cell.
      word("Card", 120, 130),
      word("payment", 142.5, 130),
      word("to", 180, 130),
      word("Corner", 192.5, 130),
      right("45.50", 420, 130),
      right("954.50", 570, 130),
      word("Shop London", 120, 142),
      word("03/02/2026", 50, 157),
      word("Salary", 120, 157),
      right("2,500.00", 490, 157),
      right("3,454.50", 570, 157),
    ],
  },
  {
    page: 2,
    width: 600,
    words: [
      ...header(60),
      word("04/02/2026", 50, 75),
      word("Rent", 120, 75),
      right("(1,200.00)", 420, 75),
      right("2,254.50", 570, 75),
    ],
  },
];

const texts = (cells: readonly Cell[]) => cells.map((c) => c.text);

describe("files and pages", () => {
  it("takes a PDF up to 50 MB and refuses anything else", () => {
    expect(checkFile({ name: "a.pdf", type: "application/pdf", size: 10 })).toBeNull();
    expect(checkFile({ name: "a.pdf", type: "", size: 10 })).toBeNull();
    expect(checkFile({ name: "a.png", type: "image/png", size: 10 })).toBe(MESSAGES.notAPdf);
    expect(
      checkFile({ name: "a.pdf", type: "application/pdf", size: LIMITS.maxInputBytes + 1 }),
    ).toBe(MESSAGES.tooLarge("50 MB"));
  });

  it("reads page lists and refuses wrong ones", () => {
    expect(parsePages("3, 1-2, 2", 5)).toEqual({ ok: true, pages: [1, 2, 3] });
    expect(parsePages("4-", 5)).toEqual({ ok: true, pages: [4, 5] });
    expect(parsePages("", 5)).toEqual({ ok: false, error: MESSAGES.emptyPages });
    expect(parsePages("6", 5)).toEqual({ ok: false, error: MESSAGES.outside(6, 5) });
    expect(parsePages("3-1", 5)).toEqual({ ok: false, error: MESSAGES.backwards("3-1") });
    expect(parsePages("x", 5)).toEqual({ ok: false, error: MESSAGES.badPart("x") });
  });
});

describe("numbers", () => {
  it("reads the ways statements and invoices write amounts", () => {
    expect(parseNumber("1234.5")).toEqual({ value: 1234.5, decimals: 1, grouped: false });
    expect(parseNumber("1,234.56")).toEqual({ value: 1234.56, decimals: 2, grouped: true });
    expect(parseNumber("1,23,456.78")).toEqual({ value: 123456.78, decimals: 2, grouped: true });
    expect(parseNumber("-12.00")?.value).toBe(-12);
    expect(parseNumber("\u221212.00")?.value).toBe(-12);
    expect(parseNumber("12.00-")?.value).toBe(-12);
    expect(parseNumber("(1,200.00)")?.value).toBe(-1200);
    expect(parseNumber("$ 9.99")?.value).toBe(9.99);
    expect(parseNumber("-€5")?.value).toBe(-5);
    expect(parseNumber("₹1,00,000")?.value).toBe(100000);
    expect(parseNumber("Rs. 250.00")?.value).toBe(250);
    expect(parseNumber("0")?.value).toBe(0);
    expect(parseNumber("-0.00")).toEqual({ value: 0, decimals: 2, grouped: false });
  });

  it("leaves dates, codes and anything unclear as text", () => {
    for (const text of [
      "01/02/2026",
      "2026-02-01",
      "12.05.2026",
      "10:30",
      "007",
      "12.5%",
      "1,234.00 Cr",
      "1.234,56",
      "12,34",
      "1234567890123456",
      "abc",
      "",
    ]) {
      expect(parseNumber(text), text).toBeNull();
    }
  });
});

describe("lines and columns", () => {
  it("puts words on one baseline in one line, and words close together in one cell", () => {
    const lines = pageLines({
      page: 1,
      width: 300,
      words: [
        word("World", 81, 50.3),
        word("Hello", 50, 50),
        word("Gr", 50, 80),
        word("een", 60, 80),
        word("42", 200, 50),
      ],
    });
    expect(lines.map((line) => line.phrases.map((p) => p.text))).toEqual([
      ["Hello World", "42"],
      ["Green"],
    ]);
  });

  it("makes one column of right-aligned figures of any width", () => {
    const lines = pageLines(statement[0] as PageWords);
    const columns = findColumns(lines);
    expect(columns).toHaveLength(5);
    expect(columns[4]?.x0).toBeLessThanOrEqual(530);
  });

  it("does not join two columns because one line crosses the gap between them", () => {
    const words: Word[] = [];
    for (let i = 0; i < 12; i++)
      words.push(word("Name", 50, 20 * i + 20), word("99", 200, 20 * i + 20));
    // One line whose first cell runs into the gap.
    words.push(word("A very long name indeed", 50, 300), word("99", 200, 300));
    const columns = findColumns(pageLines({ page: 1, width: 300, words }));
    expect(columns).toHaveLength(2);
  });

  it("makes a single column when no line has two cells", () => {
    expect(findColumns(pageLines({ page: 1, width: 300, words: [word("Only", 10, 10)] }))).toEqual([
      { x0: 0, x1: Number.POSITIVE_INFINITY },
    ]);
  });
});

describe("tables", () => {
  it("builds one table of every page: header once, wrapped lines joined, amounts as numbers", () => {
    const [table] = buildTables(statement, { joinPages: true, joinWrapped: true });
    expect(table?.name).toBe("Table");
    expect(table?.columns).toBe(5);
    const rows = table?.rows.map((row) => texts(row.cells)) ?? [];
    expect(rows).toEqual([
      ["", "ACME BANK STATEMENT", "", "", ""],
      ["Date", "Description", "Debit", "Credit", "Balance"],
      ["01/02/2026", "Opening balance", "", "", "1,000.00"],
      ["02/02/2026", "Card payment to Corner Shop London", "45.50", "", "954.50"],
      ["03/02/2026", "Salary", "", "2,500.00", "3,454.50"],
      ["04/02/2026", "Rent", "(1,200.00)", "", "2,254.50"],
    ]);
    expect(table?.rows[5]?.cells[2]?.number?.value).toBe(-1200);
    expect(table?.rows[3]?.cells[4]?.number).toEqual({ value: 954.5, decimals: 2, grouped: false });
  });

  it("keeps a wrapped line as its own row when asked to", () => {
    const [table] = buildTables(statement, { joinPages: true, joinWrapped: false });
    const rows = table?.rows.map((row) => texts(row.cells)) ?? [];
    expect(rows).toContainEqual(["", "Shop London", "", "", ""]);
    expect(rows).toContainEqual(["02/02/2026", "Card payment to Corner", "45.50", "", "954.50"]);
  });

  it("makes one table a page, each with its own header, when asked to", () => {
    const tables = buildTables(statement, { joinPages: false, joinWrapped: true });
    expect(tables.map((table) => table.name)).toEqual(["Page 1", "Page 2"]);
    expect(texts(tables[1]?.rows[0]?.cells ?? [])).toEqual([
      "Date",
      "Description",
      "Debit",
      "Credit",
      "Balance",
    ]);
  });

  it("finds no table on pages with no text, and says which pages they are", () => {
    const pages: PageWords[] = [
      { page: 1, width: 100, words: [word(" ", 0, 0)] },
      { page: 2, width: 100, words: [] },
    ];
    expect(hasNoText(pages)).toBe(true);
    expect(buildTables(pages, { joinPages: true, joinWrapped: true })).toEqual([]);
    expect(emptyPages([...pages, { page: 3, width: 100, words: [word("x", 0, 0)] }])).toEqual([
      1, 2,
    ]);
  });

  it("lines up text columns left and figure columns right in the preview", () => {
    const [table] = buildTables(statement, { joinPages: true, joinWrapped: true });
    expect(table && columnAlign(table)).toEqual(["start", "start", "end", "end", "end"]);
  });
});

describe("CSV", () => {
  it("quotes what needs quoting and never lets text run as a formula", () => {
    expect(csvField({ text: "plain" })).toBe("plain");
    expect(csvField({ text: 'say "hi", twice' })).toBe('"say ""hi"", twice"');
    expect(csvField({ text: "two\nlines" })).toBe('"two\nlines"');
    expect(csvField({ text: " padded " })).toBe('" padded "');
    expect(csvField({ text: "=1+1" })).toBe("'=1+1");
    expect(csvField({ text: "+44 20" })).toBe("'+44 20");
    expect(csvField({ text: "-abc" })).toBe("'-abc");
    expect(csvField({ text: "@cmd" })).toBe("'@cmd");
    expect(csvField({ text: "=a,b" })).toBe(`"'=a,b"`);
    const amount = parseNumber("(1,200.50)");
    expect(amount && csvField({ text: "(1,200.50)", number: amount })).toBe("-1200.50");
  });

  it("writes every table, UTF-8 with a byte order mark and CRLF line ends", () => {
    const csv = toCsv(buildTables(statement, { joinPages: true, joinWrapped: true }));
    expect(
      csv.startsWith("\uFEFF,ACME BANK STATEMENT,,,\r\nDate,Description,Debit,Credit,Balance\r\n"),
    ).toBe(true);
    expect(csv).toContain("\r\n04/02/2026,Rent,-1200.00,,2254.50\r\n");
    expect(csv.endsWith("\r\n")).toBe(true);
    expect(toCsv([])).toBe("");
  });
});

describe("Excel", () => {
  it("names columns as spreadsheets do", () => {
    expect([0, 25, 26, 51, 701, 702].map(columnName)).toEqual(["A", "Z", "AA", "AZ", "ZZ", "AAA"]);
  });

  it("makes text safe for XML and sheet names Excel accepts", () => {
    expect(xmlText(`a & b < c > "d"`)).toBe("a &amp; b &lt; c &gt; &quot;d&quot;");
    expect(xmlText(`ok${String.fromCharCode(0, 7, 0xffff, 0xd800)}\tend`)).toBe("ok\tend");
    expect(xmlText("emoji 😀 stays")).toBe("emoji 😀 stays");
    expect(sheetName("Page 1", new Set())).toBe("Page 1");
    expect(sheetName("a/b:c*d?[e]", new Set())).toBe("a b c d  e");
    expect(sheetName("x".repeat(40), new Set())).toHaveLength(31);
    expect(sheetName("Table", new Set(["table"]))).toBe("Table (2)");
  });

  it("writes numbers as numbers, keeping two decimals and grouping, and text as text", () => {
    const [table] = buildTables(statement, { joinPages: true, joinWrapped: true });
    if (!table) throw new Error("no table");
    const xml = sheetXml(table);
    expect(xml).toContain('<c r="E3" s="1"><v>1000.00</v></c>');
    expect(xml).toContain('<c r="C6" s="1"><v>-1200.00</v></c>');
    expect(xml).toContain(
      '<c r="B4" t="inlineStr"><is><t xml:space="preserve">Card payment to Corner Shop London</t></is></c>',
    );
    expect(xml).toContain(
      '<c r="A3" t="inlineStr"><is><t xml:space="preserve">01/02/2026</t></is></c>',
    );
    expect(xml.match(/<row /g)).toHaveLength(6);
    expect(xml).toContain('<col min="2" max="2" width="36" customWidth="1"/>');
  });

  it("writes every part of the package, one sheet per table, and zips into a real archive", () => {
    const tables = buildTables(statement, { joinPages: false, joinWrapped: true });
    const files = xlsxFiles(tables);
    expect(Object.keys(files).sort()).toEqual([
      "[Content_Types].xml",
      "_rels/.rels",
      "xl/_rels/workbook.xml.rels",
      "xl/styles.xml",
      "xl/workbook.xml",
      "xl/worksheets/sheet1.xml",
      "xl/worksheets/sheet2.xml",
    ]);
    expect(files["xl/workbook.xml"]).toContain('<sheet name="Page 1" sheetId="1" r:id="rId1"/>');
    expect(files["xl/workbook.xml"]).toContain('<sheet name="Page 2" sheetId="2" r:id="rId2"/>');
    expect(files["xl/_rels/workbook.xml.rels"]).toContain('Id="rId3"');
    expect(files["[Content_Types].xml"]).toContain('PartName="/xl/worksheets/sheet2.xml"');
    const zipped = zipSync(
      Object.fromEntries(Object.entries(files).map(([k, v]) => [k, strToU8(v)])),
    );
    expect(Object.keys(unzipSync(zipped)).sort()).toEqual(Object.keys(files).sort());
  });

  it("names the downloads after the PDF", () => {
    expect(outputName("statement.pdf", "xlsx")).toBe("statement.xlsx");
    expect(outputName("Statement.PDF", "csv")).toBe("Statement.csv");
    expect(outputName(".pdf", "csv")).toBe("tables.csv");
  });
});
