import { describe, expect, it } from "vitest";
import type { FontKey } from "./pdf-fonts";
import {
  clusters,
  cutPieces,
  drawPieces,
  fontsForText,
  lookOf,
  type Mark,
  type TextEnv,
  widthOf,
  wrapPieces,
} from "./pdf-marks";

/** Every letter is half its size wide; the fonts hold what the real ones do, roughly. */
const measurer: TextEnv["measurer"] = {
  has: (code: number, key: FontKey) =>
    key.startsWith("deva") ? code >= 0x900 && code < 0x980 : code < 0x250,
  width: (text: string, _key: FontKey, size: number) => ([...text].length * size) / 2,
};
const env = (): TextEnv => ({ measurer, tally: { missing: {} } });

describe("cutPieces", () => {
  it("changes to the Devanagari font for Hindi, and back", () => {
    const pieces = cutPieces("Asha आशा R", lookOf("serif", 10, "000000"), env());
    expect(pieces.map((piece) => [piece.text.trim(), piece.key, piece.shaped])).toEqual([
      ["Asha", "serif", false],
      ["आशा", "deva", true],
      ["R", "serif", false],
    ]);
    expect(widthOf(pieces)).toBe(50);
  });

  it("counts letters no font has, by script", () => {
    const at = env();
    cutPieces("名", lookOf("sans", 10, "000000"), at);
    expect(Object.values(at.tally.missing)).toEqual([1]);
  });
});

describe("fontsForText", () => {
  it("names the fonts a text calls for", () => {
    expect(fontsForText("Asha", "script")).toEqual(["script"]);
    expect(fontsForText("आशा", "sans-bold", true)).toEqual(["sans-bold", "deva-bold"]);
  });
});

describe("wrapPieces", () => {
  const lines = (text: string, width: number) => {
    const at = env();
    return wrapPieces(cutPieces(text, lookOf("sans", 10, "000000"), at), width, at).map((line) =>
      line.map((piece) => piece.text).join(""),
    );
  };

  it("breaks at spaces, and inside a word only when it is longer than a line", () => {
    expect(lines("12 Long Road", 40)).toEqual(["12 Long", "Road"]);
    expect(lines("abcdefghij", 20)).toEqual(["abcd", "efgh", "ij"]);
    expect(lines("", 20)).toEqual([""]);
  });

  it("never parts a letter from its marks", () => {
    expect(clusters("कि")).toEqual(["कि"]);
    expect(clusters("क्षa")).toEqual(["क्ष", "a"]);
  });
});

describe("drawPieces", () => {
  it("puts the pieces one after the other, along the angle", () => {
    const marks: Mark[] = [];
    drawPieces(cutPieces("ab आ", lookOf("sans", 10, "112233"), env()), 100, 50, 1, 90, marks);
    expect(marks).toHaveLength(2);
    expect(marks[0]).toMatchObject({ kind: "text", x: 100, y: 50, color: "112233", angle: 90 });
    const second = marks[1];
    if (second?.kind !== "text") throw new Error("no text");
    // Straight up the page: the same x, and 15 points higher.
    expect(second.x).toBeCloseTo(100);
    expect(second.y).toBeCloseTo(35);
  });
});
