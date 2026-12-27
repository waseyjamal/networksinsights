import { describe, expect, it } from "vitest";
import { openListFile } from "./list-file";
import { checkListFile, LIST_LIMITS, LIST_MESSAGES } from "./lists";
import type { InflateClass } from "./office";
import { type WriteSheet, workbookFiles } from "./xlsx-write";
import { crc32 } from "./zip";

/** The workbooks below are stored, not packed, so nothing is ever inflated. */
const inflate: InflateClass = class {
  push() {
    throw new Error("nothing here is packed");
  }
};

/** A ZIP of stored files. */
function stored(files: Record<string, string>): Uint8Array {
  const out: number[] = [];
  const index: number[] = [];
  const put = (to: number[], bytes: number, ...values: number[]) => {
    for (const value of values)
      for (let at = 0; at < bytes; at++) to.push(Math.floor(value / 256 ** at) & 255);
  };
  const all = Object.entries(files);
  for (const [name, text] of all) {
    const letters = [...new TextEncoder().encode(name)];
    const data = new TextEncoder().encode(text);
    const at = out.length;
    put(out, 4, 0x04034b50);
    put(out, 2, 20, 0, 0, 0, 0);
    put(out, 4, crc32(data), data.length, data.length);
    put(out, 2, letters.length, 0);
    out.push(...letters, ...data);
    put(index, 4, 0x02014b50);
    put(index, 2, 20, 20, 0, 0, 0, 0);
    put(index, 4, crc32(data), data.length, data.length);
    put(index, 2, letters.length, 0, 0, 0, 0);
    put(index, 4, 0, at);
    index.push(...letters);
  }
  const start = out.length;
  out.push(...index);
  put(out, 4, 0x06054b50);
  put(out, 2, 0, 0, all.length, all.length);
  put(out, 4, index.length, start);
  put(out, 2, 0);
  return new Uint8Array(out);
}

const sheet = (name: string, rows: (string | number)[][]): WriteSheet => ({
  name,
  columns: Math.max(0, ...rows.map((row) => row.length)),
  rows: rows.map((row) => ({
    cells: row.map((value) =>
      typeof value === "number"
        ? {
            text: String(value),
            number: { value, decimals: Number.isInteger(value) ? 0 : 1, grouped: false },
          }
        : { text: value },
    ),
  })),
});

const workbook = (...sheets: WriteSheet[]) => stored(workbookFiles(sheets));

describe("openListFile", () => {
  it("writes a long number out in full and trims what is around the list", () => {
    const bytes = workbook(
      sheet("Codes", [
        ["Name", "EAN"],
        [" Tea ", 8901234567894],
        ["Oil", 2.5],
      ]),
      sheet("Empty", []),
    );
    expect(openListFile("codes.xlsx", bytes, inflate, "in")).toEqual([
      {
        name: "Codes",
        rows: [
          ["Name", "EAN"],
          ["Tea", "8901234567894"],
          ["Oil", "2.5"],
        ],
      },
    ]);
  });

  it("reads a CSV or text file by its name", () => {
    const bytes = new TextEncoder().encode("name,city\nआशा,पुणे\n");
    expect(openListFile("people.CSV", bytes, inflate, "in")[0]?.rows).toEqual([
      ["name", "city"],
      ["आशा", "पुणे"],
    ]);
  });

  it("says what is wrong with a file it cannot use", () => {
    const open = (name: string, bytes: Uint8Array) => () =>
      openListFile(name, bytes, inflate, "in");
    expect(open("a.txt", new TextEncoder().encode(" \n\n"))).toThrow(LIST_MESSAGES.empty);
    expect(open("a.xlsx", new TextEncoder().encode("not a zip"))).toThrow(LIST_MESSAGES.notAList);
    const ole = new Uint8Array(600);
    ole.set([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
    expect(open("a.xlsx", ole)).toThrow(LIST_MESSAGES.oldExcel);
  });
});

describe("checkListFile", () => {
  it("goes by the name and the size", () => {
    expect(checkListFile({ name: "a.xlsx", size: 10 })).toBeNull();
    expect(checkListFile({ name: "a.tsv", size: 10 })).toBeNull();
    expect(checkListFile({ name: "a.xls", size: 10 })).toBe(LIST_MESSAGES.oldExcel);
    expect(checkListFile({ name: "a.pdf", size: 10 })).toBe(LIST_MESSAGES.notAList);
    expect(checkListFile({ name: "a.csv", size: LIST_LIMITS.maxInputBytes + 1 })).toBe(
      LIST_MESSAGES.tooLarge,
    );
  });
});
