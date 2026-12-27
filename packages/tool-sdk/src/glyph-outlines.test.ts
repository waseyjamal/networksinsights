import { describe, expect, it } from "vitest";
import {
  flattenOutline,
  type GlyphCommand,
  outlineText,
  pathData,
  type ShapingFont,
  textWidth,
} from "./glyph-outlines";

const square: GlyphCommand[] = [
  { command: "moveTo", args: [0, 0] },
  { command: "lineTo", args: [500, 0] },
  { command: "lineTo", args: [500, 700] },
  { command: "closePath", args: [] },
];
/** Every letter is the same shape, 600 wide in a font of 1,000 units; the second is raised by 100. */
const font: ShapingFont = {
  unitsPerEm: 1000,
  hasGlyphForCodePoint: () => true,
  layout: (text) => ({
    advanceWidth: text.length * 600,
    glyphs: [...text].map((_, id) => ({ id, path: { commands: square } })),
    positions: [...text].map((_, index) => ({
      xAdvance: 600,
      yAdvance: 0,
      xOffset: 0,
      yOffset: index * 100,
    })),
  }),
};

describe("outlineText", () => {
  it("sets the letters one after the other, with y going down", () => {
    expect(textWidth(font, "ab", 10)).toBeCloseTo(12);
    expect(pathData(outlineText(font, "ab", 10, 5, 20))).toBe(
      "M5 20L10 20L10 13ZM11 19L16 19L16 12Z",
    );
  });
});

describe("flattenOutline", () => {
  it("turns curves into short lines that end where the curves end", () => {
    const [line] = flattenOutline(
      [
        { command: "moveTo", args: [0, 0] },
        { command: "quadraticCurveTo", args: [10, 0, 10, 10] },
        { command: "bezierCurveTo", args: [10, 20, 0, 20, 0, 10] },
        { command: "closePath", args: [] },
      ],
      2,
    );
    if (!line) throw new Error("no line");
    expect(line.length).toBeGreaterThan(20);
    expect(line.slice(-2)).toEqual([0, 10]);
    // Halfway along the first curve: (7.5, 2.5).
    const near = line.some(
      (x, i) => i % 2 === 0 && Math.hypot(x - 7.5, (line[i + 1] ?? 0) - 2.5) < 1.1,
    );
    expect(near).toBe(true);
  });

  it("leaves out an outline with no inside", () => {
    expect(flattenOutline([{ command: "moveTo", args: [1, 1] }], 1)).toEqual([]);
  });
});
