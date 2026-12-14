import { describe, expect, it } from "vitest";
import { joinParts, matches, splitPoints, toHex, totalBytes } from "./model-files";

describe("the model-file checks", () => {
  it("writes a digest as lowercase hex, two digits a byte", () => {
    expect(toHex(new Uint8Array([0, 15, 16, 255]).buffer)).toBe("000f10ff");
    expect(toHex(new ArrayBuffer(0))).toBe("");
  });

  it("accepts a file only with the stated size and hash, in any case", () => {
    const file = { sha256: "ab".repeat(32), bytes: 3 };
    expect(matches(file, 3, "AB".repeat(32))).toBe(true);
    expect(matches(file, 4, "ab".repeat(32))).toBe(false);
    expect(matches(file, 3, "ac".repeat(32))).toBe(false);
  });

  it("cuts a file into parts that join back byte for byte", () => {
    expect(splitPoints(28_079_181, 2)).toEqual([14_039_591]);
    expect(splitPoints(10, 3)).toEqual([4, 7]);
    const bytes = Uint8Array.from({ length: 11 }, (_, i) => i * 7);
    const [cut] = splitPoints(bytes.length, 2);
    expect(joinParts([bytes.subarray(0, cut), bytes.subarray(cut)])).toEqual(bytes);
    expect(joinParts([])).toEqual(new Uint8Array(0));
  });

  it("adds the sizes of the files a download fetches", () => {
    expect(totalBytes([{ bytes: 2 }, { bytes: 5 }])).toBe(7);
    expect(totalBytes([])).toBe(0);
  });
});
