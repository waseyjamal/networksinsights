import { openWorkbook, readSheet } from "@networksinsights/tool-sdk/xlsx";
import { type WriteSheet, workbookFiles } from "@networksinsights/tool-sdk/xlsx-write";
import { describe, expect, it } from "vitest";
import {
  type CompareOptions,
  changesOf,
  checkFile,
  compareTables,
  csvTable,
  decodeCsv,
  findDelimiter,
  isIdentical,
  LIMITS,
  MESSAGES,
  outputName,
  pairSheets,
  reportFiles,
  type SheetDiff,
  sharedColumns,
  sheetTable,
  summarise,
  type Table,
  textKey,
} from "./logic";

const OPTIONS: CompareOptions = {
  match: { by: "auto" },
  ignoreCase: false,
  ignoreSpaces: true,
};

function table(csv: string, name = "Sheet"): Table {
  const result = csvTable(name, csv);
  if (result === "tooManyCells") throw new Error(result);
  return result;
}

const diff = (before: string, after: string, options: Partial<CompareOptions> = {}): SheetDiff =>
  compareTables(table(before), table(after), { ...OPTIONS, ...options });

const list = (sheet: SheetDiff) =>
  [...changesOf(sheet)].map((change) => [
    change.kind,
    change.row,
    change.label,
    change.column,
    change.before,
    change.after,
  ]);

describe("files", () => {
  it("takes .xlsx, .xlsm and CSV up to 25 MB, and says what to do with old formats", () => {
    expect(checkFile({ name: "a.XLSX", size: 1 })).toBeNull();
    expect(checkFile({ name: "a.csv", size: LIMITS.maxInputBytes })).toBeNull();
    expect(checkFile({ name: "a.csv", size: LIMITS.maxInputBytes + 1 })).toMatch("25 MB");
    expect(checkFile({ name: "a.xls", size: 1 })).toBe(MESSAGES.oldExcel);
    expect(checkFile({ name: "a.xlsb", size: 1 })).toBe(MESSAGES.binary);
    expect(checkFile({ name: "a.pdf", size: 1 })).toBe(MESSAGES.notASheet);
    expect(outputName("new list.xlsx")).toBe("new list-changes.xlsx");
  });

  it("reads quoted fields, line breaks in them, and other delimiters and encodings", () => {
    const rows = table('Name;Note\r\n"Smith; Ann";"said ""hi""\nthen left"\r\n\r\nBo;\r\n').rows;
    expect(rows.map(({ row, cells }) => [row, ...cells.map((cell) => cell?.text)])).toEqual([
      [1, "Name", "Note"],
      [2, "Smith; Ann", 'said "hi"\nthen left'],
      [4, "Bo"],
    ]);
    expect(["a,b\n1,2", "a\tb\n1\t2", "a|b", "one\ntwo"].map(findDelimiter)).toEqual([
      ",",
      "\t",
      "|",
      ",",
    ]);
    expect(decodeCsv(Uint8Array.from([0xff, 0xfe, 0x41, 0x00]))).toBe("A");
    expect(decodeCsv(Uint8Array.from([0x63, 0x61, 0x66, 0xe9]))).toBe("café");
  });

  it("knows a header row from a title and from data", () => {
    expect(table("Price list,,\nSKU,Item,Price\nA1,Pen,2").header).toBe(1);
    expect(table("1,2\n3,4").header).toBe(-1);
    expect(table("A1,Pen,2\nA2,Cup,3").header).toBe(-1);
  });
});

describe("what makes two cells the same", () => {
  it("compares numbers by value, and codes and text by their characters", () => {
    expect(textKey("5")).toBe(textKey("5.00"));
    expect(textKey("007")).not.toBe(textKey("7"));
    expect(textKey(" ")).toBe("");
    expect(textKey("12345678901234567890")).toBe("t:12345678901234567890");
  });

  it("reads a workbook's dates and formats, so it can be compared with a CSV", () => {
    const sheet: WriteSheet = {
      name: "Data",
      columns: 3,
      rows: [
        { cells: [{ text: "Day" }, { text: "Item" }, { text: "Cost" }] },
        {
          cells: [
            { text: "", date: 46058 },
            { text: "Pen" },
            { text: "", number: { value: 1200, decimals: 2, grouped: true } },
          ],
        },
      ],
    };
    const files = workbookFiles([sheet]);
    const book = openWorkbook((path) => files[path] ?? null);
    const read = sheetTable(book, 0, { region: "us", date1904: false });
    expect(read.rows[1]?.cells.map((cell) => cell?.text)).toEqual([
      "2026-02-05",
      "Pen",
      "1,200.00",
    ]);
    const result = compareTables(read, table("Day,Item,Cost\n2026-02-05,Pen,1200"), OPTIONS);
    expect(result.counts).toEqual({ same: 2, added: 0, removed: 0, changed: 0 });
  });
});

describe("matching by an ID column", () => {
  const before = "SKU,Item,Price\nA-101,Pen,2\nA-102,Cup,19.5\nA-103,Bag,30\n";
  const after = "SKU,Item,Price\nA-103,Bag,30\nA-101,Pen,2\nA-102,Cup,21\nA-140,Hat,12\n";

  it("finds a row again after sorting, and lists only real changes", () => {
    const result = diff(before, after);
    expect(result.idColumn).toBe("SKU");
    expect(list(result)).toEqual([
      ["changed", "3 → 4", "A-102", "Price", "19.5", "21"],
      ["added", "5", "A-140", "Whole row", "", "A-140 | Hat | 12"],
    ]);
    expect(result.counts).toEqual({ same: 3, added: 1, removed: 0, changed: 1 });
  });

  it("follows the column that is chosen, and says when an ID repeats", () => {
    const result = diff(
      "Order,Line,Qty\n7,a,1\n7,b,2\n8,a,3",
      "Order,Line,Qty\n7,b,2\n7,a,5\n8,a,3",
      { match: { by: "column", name: "order" } },
    );
    expect(result.idColumn).toBe("Order");
    expect(result.repeatedIds).toBe(1);
    expect(result.counts.same).toBe(3);
  });

  it("does not take a column of values for an ID", () => {
    const result = diff("Name,Score\nAnn,1\nAnn,2\nBo,3", "Name,Score\nAnn,4\nAnn,5\nBo,6");
    expect(result.idColumn).toBeNull();
    expect(result.counts.changed).toBe(3);
  });
});

describe("matching by order", () => {
  it("tells an inserted, a removed and a changed row apart", () => {
    const before = "red,1,x\ngreen,2,y\nblue,3,z\nblack,4,w\n";
    const after = "red,1,x\nnew,9,n\ngreen,2,y\nblue,3,q\n";
    expect(list(diff(before, after))).toEqual([
      ["added", "2", "new", "Whole row", "", "new | 9 | n"],
      ["changed", "3 → 4", "blue", "Column C", "z", "q"],
      ["removed", "4", "black", "Whole row", "black | 4 | w", ""],
    ]);
  });

  it("compares a single column row by row", () => {
    expect(list(diff("a\nb\nc", "a\nx\nc"))).toEqual([["changed", "2", "x", "a", "b", "x"]]);
  });

  it("ignores spaces and capital letters only when told to", () => {
    const [before, after] = ["Red  car,1\nb,2", "red car ,1\nb,2"];
    expect(diff(before, after).counts.changed).toBe(1);
    expect(diff(before, after, { ignoreCase: true }).counts.changed).toBe(0);
    expect(diff(before, after, { ignoreCase: true, ignoreSpaces: false }).counts.changed).toBe(1);
  });

  it("keeps the order right on random tables: every row once, equal pairs equal", () => {
    let state = 7;
    const random = (n: number) => {
      state = (state * 1_103_515_245 + 12_345) % 2_147_483_648;
      return Math.floor((state / 2_147_483_648) * n);
    };
    const make = (rows: number) =>
      Array.from({ length: rows }, () => `${random(4)},${random(3)},${random(3)}`).join("\n");
    for (let round = 0; round < 40; round++) {
      const [before, after] = [make(1 + random(25)), make(1 + random(25))];
      const { rows, counts } = diff(before, after, { match: { by: "order" } });
      const numbers = (side: "before" | "after") => rows.flatMap((row) => row[side] ?? []);
      const count = (text: string) => text.split("\n").length;
      expect(numbers("after")).toEqual(Array.from({ length: count(after) }, (_, i) => i + 1));
      expect(numbers("before")).toEqual(Array.from({ length: count(before) }, (_, i) => i + 1));
      expect(counts.same + counts.changed + counts.added).toBe(count(after));
      for (const row of rows)
        if (row.kind === "same")
          expect(row.cells.every((cell) => cell.before === cell.after)).toBe(true);
    }
  });
});

describe("columns", () => {
  it("matches moved columns by name, and reports new and removed ones without marking every row", () => {
    const result = diff(
      "Stock,,\nID,Colour,Size\n1,red,S\n2,blue,M",
      "Stock,,\nSize,ID,Weight\nS,1,5\nL,2,6",
    );
    expect(result.columns).toEqual([
      { name: "Size", kind: "same" },
      { name: "ID", kind: "same" },
      { name: "Colour", kind: "removed" },
      { name: "Weight", kind: "added" },
    ]);
    expect(list(result)).toEqual([["changed", "4", "2", "Size", "M", "L"]]);
  });
});

describe("sheets", () => {
  it("pairs them by name, then the one left in each, and a CSV with the first", () => {
    expect(pairSheets(["A", "B", "C"], ["c", "A", "D"])).toEqual({
      pairs: [
        [2, 0],
        [0, 1],
        [1, 2],
      ],
      onlyLeft: [],
      onlyRight: [],
    });
    expect(pairSheets(["A", "B"], ["A", "X", "Y"])).toEqual({
      pairs: [[0, 0]],
      onlyLeft: [1],
      onlyRight: [1, 2],
    });
    expect(pairSheets(["export"], ["Jan", "Feb"]).pairs).toEqual([[0, 0]]);
    const info = (name: string, headers: string[]) => ({ name, rows: 1, headers });
    expect(
      sharedColumns([info("A", ["ID", "Old"])], [info("A", ["New", "id"])], { by: "name" }),
    ).toEqual(["ID"]);
  });

  it("knows when nothing differs", () => {
    const same = summarise([diff("a,b\n1,2", "a,b\n1,2")], [], []);
    expect(isIdentical(same)).toBe(true);
    expect(isIdentical({ ...same, onlyRight: ["New"] })).toBe(false);
  });
});

it("writes a report with a summary, every change and the coloured sheet", () => {
  const sheet = diff("SKU,Price\nA1,2\nA2,3\nA3,=1", "SKU,Price\nA1,2\nA2,4\nA4,5");
  const files = reportFiles([sheet], ["Gone"], [], { left: "old.csv", right: "new.csv" });
  const book = openWorkbook((path) => files[path] ?? null);
  expect(book.sheets.map(({ name }) => name)).toEqual(["Summary", "Changes", "Sheet"]);
  const copy = readSheet(book, 2);
  const fills = copy.rows.map((row) =>
    row.cells.map((cell) => [cell.value, book.styles[cell.style]?.fill ?? null]),
  );
  expect(fills[1]?.[3]).toEqual(["SKU", null]);
  expect(fills[2]).toEqual([
    ["Same", null],
    [2, null],
    [2, null],
    ["A1", null],
    [2, null],
  ]);
  expect(fills[3]?.slice(3)).toEqual([
    ["A2", null],
    ["3 → 4", "FEF3C7"],
  ]);
  expect(fills[4]?.slice(0, 1)).toEqual([["Removed", "FEE2E2"]]);
  expect(fills[5]?.slice(0, 1)).toEqual([["Added", "D1FAE5"]]);
  expect(Object.values(files).join("")).not.toContain("<f>");
});
