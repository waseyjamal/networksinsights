import { describe, expect, it } from "vitest";
import {
  CHART_COLORS,
  chartLook,
  drawInside,
  drawLines,
  fitToPaper,
  framed,
  INK,
  missingWords,
  moveMarks,
  roundBox,
  rule,
  smallestText,
  textLines,
  treeLines,
} from "./chart";
import type { FontKey } from "./pdf-fonts";
import type { Mark, PdfPage, TextEnv } from "./pdf-marks";

/** Every letter is half its size wide. */
const env = (): TextEnv => ({
  measurer: {
    has: (code: number, key: FontKey) =>
      key.startsWith("deva") ? code >= 0x900 && code < 0x980 : code < 0x250 || code === 0x2026,
    width: (text: string, _key: FontKey, size: number) => ([...text].length * size) / 2,
  },
  tally: { missing: {} },
});
const words = (lines: { text: string }[][]) =>
  lines.map((line) => line.map((p) => p.text).join(""));

describe("textLines", () => {
  it("wraps, and ends what is cut in an ellipsis that fits", () => {
    const look = chartLook(10);
    expect(words(textLines("Head of the kitchen", look, 60, 3, env()))).toEqual([
      "Head of the",
      "kitchen",
    ]);
    const cut = textLines("Head of the kitchen and the garden", look, 60, 2, env());
    expect(words(cut)).toEqual(["Head of the", "kitchen and…"]);
    expect(words(textLines("Extraordinarily", look, 30, 1, env()))).toEqual(["Extra…"]);
    expect(textLines("  \n ", look, 60, 2, env())).toEqual([]);
  });
});

describe("fitToPaper", () => {
  const drawing = (width: number, height: number): PdfPage => ({
    width,
    height,
    marks: [{ kind: "rect", x: 0, y: 0, width, height, color: INK }],
  });
  const inside = ({ width, height, marks }: PdfPage) => {
    const [mark] = marks;
    if (mark?.kind !== "rect") throw new Error("no box");
    return [mark.x, mark.y, width - mark.x - mark.width, height - mark.y - mark.height];
  };

  it("turns the sheet to the chart, fits it within the margins and centres it", () => {
    const wide = fitToPaper(drawing(4000, 500), "a4", "auto").page;
    expect(wide.width).toBeGreaterThan(wide.height);
    const tall = fitToPaper(drawing(500, 4000), "a4", "auto").page;
    expect(tall.width).toBeLessThan(tall.height);
    for (const page of [wide, tall]) {
      const [left = 0, top = 0, right = 0, bottom = 0] = inside(page);
      expect(left).toBeCloseTo(right);
      expect(top).toBeCloseTo(bottom);
      expect(Math.min(left, top)).toBeCloseTo((10 * 72) / 25.4);
    }
  });

  it("does not blow a small chart up, and keeps a chosen turn", () => {
    expect(fitToPaper(drawing(100, 50), "a0", "auto").scale).toBe(2);
    const { page } = fitToPaper(drawing(4000, 500), "letter", "portrait");
    expect([page.width, page.height]).toEqual([expect.closeTo(612), expect.closeTo(792)]);
  });
});

describe("marks", () => {
  it("move and grow together", () => {
    const marks: Mark[] = [
      rule(1, 2, 3, 4, INK, 1, "dashed"),
      roundBox({ x: 10, y: 20, width: 30, height: 40 }, 5, "FFFFFF", {
        color: INK,
        width: 1,
        dash: [2, 3],
      }),
    ];
    drawLines(
      textLines("Asha", chartLook(10), 100, 1, env()),
      { x: 0, y: 0, width: 100 },
      "right",
      marks,
    );
    const moved = moveMarks(marks, 2, 5, 7);
    expect(moved[0]).toMatchObject({ x1: 7, y1: 11, x2: 11, y2: 15, width: 2 });
    expect(moved[1]).toMatchObject({ x: 25, y: 47, scale: 2, stroke: { width: 2, dash: [4, 6] } });
    expect(marks[2]).toMatchObject({ kind: "text", x: 80, size: 10 });
    expect(moved[2]).toMatchObject({ x: 165, size: 20 });
    expect(smallestText({ width: 1, height: 1, marks: moved })).toBe(20);
    expect(smallestText({ width: 1, height: 1, marks: [] })).toBeNull();
  });

  it("stand in the middle of a box, cut to its width", () => {
    const marks: Mark[] = [];
    const box = { x: 0, y: 0, width: 30, height: 20 };
    drawInside("Extraordinarily", chartLook(10), box, "center", env(), marks);
    expect(marks).toEqual([expect.objectContaining({ text: "Extra…", x: 0, y: 13.5 })]);
  });

  it("get a title and an edge, and say where the drawing went", () => {
    const { page, dx, dy } = framed({ width: 100, height: 50, marks: [] }, "Our team", env());
    expect(page.width).toBe(272);
    expect(dx).toBe(16 + 70);
    expect(dy).toBeGreaterThan(30);
    expect(page.height).toBe(dy + 50 + 16);
    expect(framed({ width: 100, height: 50, marks: [] }, " ", env()).page.width).toBe(132);
  });
});

describe("treeLines", () => {
  it("draws a stretch that children share once", () => {
    const line = (x: number): [number, number][] => [
      [50, 0],
      [50, 10],
      [x, 10],
      [x, 20],
    ];
    const marks = treeLines(
      [{ points: line(0) }, { points: line(50) }, { points: line(100) }],
      INK,
      2,
    );
    expect(marks).toEqual([
      rule(-1, 10, 101, 10, INK, 2),
      rule(50, 0, 50, 20, INK, 2),
      rule(0, 10, 0, 20, INK, 2),
      rule(100, 10, 100, 20, INK, 2),
    ]);
  });
});

describe("colours and scripts", () => {
  it("keep ink readable on every fill, at 7 to 1 or more", () => {
    const light = (hex: string) => {
      const [r = 0, g = 0, b = 0] = [0, 2, 4].map((at) => {
        const part = Number.parseInt(hex.slice(at, at + 2), 16) / 255;
        return part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    for (const { fill, edge } of CHART_COLORS) {
      expect((light(fill) + 0.05) / (light(INK) + 0.05)).toBeGreaterThan(7);
      expect((light("FFFFFF") + 0.05) / (light(edge) + 0.05)).toBeGreaterThan(4.5);
    }
  });

  it("names the scripts that cannot be drawn", () => {
    expect(missingWords({})).toBeNull();
    expect(missingWords({ Tamil: 3, Arabic: 1 })).toContain("Tamil and Arabic");
  });
});
