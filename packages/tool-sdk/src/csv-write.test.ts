import { describe, expect, it } from "vitest";
import { csvCell } from "./csv-write";

describe("csvCell", () => {
  it("quotes what a CSV needs quoted, and lets nothing run as a formula", () => {
    expect(csvCell("plain.jpg")).toBe("plain.jpg");
    expect(csvCell('a "b", c')).toBe('"a ""b"", c"');
    expect(["=1+1", "+1", "-1", "@a"].map(csvCell)).toEqual(["'=1+1", "'+1", "'-1", "'@a"]);
  });
});
