import { describe, expect, it } from "vitest";
import {
  columnNames,
  csvList,
  fillIn,
  looksLikeHeadings,
  MAX_CELL,
  pastedBlocks,
  pastedList,
  tidyRows,
  unknownNames,
} from "./lists";

describe("tidyRows", () => {
  it("trims, drops empty rows and empty columns at the end, and squares the rest", () => {
    expect(tidyRows([[" Asha ", "Pune", ""], ["", " "], ["Ravi"]])).toEqual([
      ["Asha", "Pune"],
      ["Ravi", ""],
    ]);
  });

  it("cuts a cell that is far too long", () => {
    expect(tidyRows([["x".repeat(MAX_CELL + 5)]])[0]?.[0]).toHaveLength(MAX_CELL);
  });
});

describe("pasted text", () => {
  it("is one cell a line, commas and all, unless it holds tabs", () => {
    expect(pastedList("Rao, Asha\r\n\r\nKhan, Imran")).toEqual([["Rao, Asha"], ["Khan, Imran"]]);
    expect(pastedList("Asha\tPune\nRavi\tAgra")).toEqual([
      ["Asha", "Pune"],
      ["Ravi", "Agra"],
    ]);
  });

  it("is cut into blocks at empty lines", () => {
    expect(pastedBlocks("Asha Rao\n12 MG Road\n\n  \nRavi\nAgra 282001\n")).toEqual([
      ["Asha Rao", "12 MG Road"],
      ["Ravi", "Agra 282001"],
    ]);
    expect(pastedBlocks("\n\n")).toEqual([]);
  });
});

describe("csvList", () => {
  it("finds the delimiter and drops the byte order mark", () => {
    expect(csvList(`${String.fromCharCode(0xfeff)}name;city\nAsha;Pune`)).toEqual([
      ["name", "city"],
      ["Asha", "Pune"],
    ]);
  });
});

describe("headings", () => {
  it("are told from the first line of a list", () => {
    expect(
      looksLikeHeadings([
        ["Name", "Address 1", "PIN code"],
        ["Asha", "MG Road", "411001"],
      ]),
    ).toBe(true);
    expect(
      looksLikeHeadings([
        ["नाम", "पता"],
        ["आशा", "पुणे"],
      ]),
    ).toBe(true);
    expect(
      looksLikeHeadings([
        ["Asha Rao", "Pune"],
        ["Ravi", "Agra"],
      ]),
    ).toBe(false);
    expect(looksLikeHeadings([["Name"]])).toBe(false);
    // A tool knows names of its own.
    const rows = [
      ["Task", "Owner"],
      ["Paint", "Tom"],
    ];
    expect(looksLikeHeadings(rows)).toBe(false);
    expect(looksLikeHeadings(rows, (cell) => cell === "Task")).toBe(true);
  });

  it("name every column once, without braces", () => {
    expect(columnNames([["Name", "", "name", "{City}"]], true)).toEqual([
      "Name",
      "Column B",
      "name 2",
      "City",
    ]);
    expect(columnNames([["Asha", "Pune"]], false)).toEqual(["Column A", "Column B"]);
  });
});

describe("fillIn", () => {
  const names = ["Name", "PIN code"];

  it("puts the cells in, whatever the case, and leaves an unknown name as it is", () => {
    expect(fillIn("{name}\nPIN {PIN code} {Other}", names, ["Asha $& Co", "411001"])).toBe(
      "Asha $& Co\nPIN 411001 {Other}",
    );
    expect(fillIn("{Name}|{PIN code}", names, ["Asha"])).toBe("Asha|");
  });

  it("lists the names no column has, each once", () => {
    expect(unknownNames("{Name} {City} { city } {City}", names)).toEqual(["City", "city"]);
  });
});
