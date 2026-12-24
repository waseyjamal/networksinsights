import { describe, expect, it } from "vitest";
import { findGutter, groupLines, readingOrder, type TextPiece } from "./pdf-lines";

// Lines and columns (ADR 0093). Paragraphs and headings are tested with PDF to Word, whose code this
// was.

const FONT = { name: "Test", bold: false, italic: false, serif: false, mono: false };
const piece = (text: string, x: number, y: number, size = 10): TextPiece => ({
  text,
  x,
  y,
  width: text.length * size * 0.5,
  size,
  font: FONT,
});
const textOf = (pieces: readonly TextPiece[]) => pieces.map((one) => one.text).join("");

describe("the lines of a page", () => {
  it("joins pieces on one baseline, left to right", () => {
    const lines = groupLines([
      piece("world", 80, 100.5),
      piece("hello ", 40, 100),
      piece("x", 40, 130),
    ]);
    expect(lines.map((line) => textOf(line.pieces))).toEqual(["hello world", "x"]);
  });

  const rows = [100, 115, 130, 145];
  const left = rows.map((y, index) => piece(`left column text line ${index}`, 40, y));
  const right = rows.map((y, index) => piece(`right column text line ${index}`, 320, y));

  it("reads a two-column page left column first, with a title where it stands", () => {
    const title = piece(
      "A title that runs across the whole width of the page, over both",
      40,
      70,
      16,
    );
    const page = { width: 595, pieces: [title, ...left, ...right] };
    expect(findGutter(groupLines(page.pieces), page.width)).not.toBeNull();
    const order = readingOrder(page).map((line) => textOf(line.pieces));
    expect(order[0]).toContain("A title");
    expect(order.slice(1)).toEqual([...left, ...right].map((one) => one.text));
  });

  it("leaves a one-column page alone", () => {
    const pieces = rows.map((y) =>
      piece("one line of text that fills the page from side to side here", 40, y),
    );
    expect(readingOrder({ width: 400, pieces })).toHaveLength(4);
    expect(findGutter(groupLines(pieces), 400)).toBeNull();
  });
});
