import { describe, expect, it } from "vitest";
import { csvCell, csvRows, decodeText, findDelimiter } from "./csv";

const rows = (text: string, delimiter = ",") => [...csvRows(text, delimiter)];

describe("csvRows", () => {
  it("reads quotes, line breaks inside quotes, and every kind of line end", () => {
    expect(rows('a,"b, c","say ""hi"""\r\n1,"two\nlines",3\n4,,6')).toEqual([
      ["a", "b, c", 'say "hi"'],
      ["1", "two\nlines", "3"],
      ["4", "", "6"],
    ]);
  });

  it("keeps blank rows and a last empty cell, and forgives an open quote", () => {
    expect(rows("a\n\nb,")).toEqual([["a"], [""], ["b", ""]]);
    expect(rows('"open')).toEqual([["open"]]);
    expect(rows("")).toEqual([]);
  });
});

describe("findDelimiter", () => {
  it("takes the character the lines hold evenly", () => {
    expect(findDelimiter("name;city\nAsha, R;Pune\nRavi;Agra")).toBe(";");
    expect(findDelimiter("a\tb\nc\td")).toBe("\t");
    expect(findDelimiter("one\ntwo")).toBe(",");
  });
});

describe("decodeText", () => {
  it("reads UTF-8, UTF-16 by its mark, and Windows Western", () => {
    expect(decodeText(new TextEncoder().encode("आशा"))).toBe("आशा");
    expect(decodeText(new Uint8Array([0xff, 0xfe, 0x41, 0, 0x05, 0x09]))).toContain("Aअ");
    expect(decodeText(new Uint8Array([0x43, 0x61, 0x66, 0xe9]))).toBe("Café");
  });
});

describe("csvCell", () => {
  it("quotes what a CSV needs quoted, and lets nothing run as a formula", () => {
    expect(csvCell("plain.jpg")).toBe("plain.jpg");
    expect(csvCell('a "b", c')).toBe('"a ""b"", c"');
    expect(["=1+1", "+1", "-1", "@a"].map(csvCell)).toEqual(["'=1+1", "'+1", "'-1", "'@a"]);
  });
});
