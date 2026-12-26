import type { TextEnv } from "@networksinsights/tool-sdk/pdf-marks";
import { describe, expect, it } from "vitest";
import {
  type ChartOptions,
  chartPages,
  type Ink,
  inkOn,
  labelOf,
  SQUARES,
  SYMBOLS,
  sheetsFor,
} from "./chart";
import { closest, difference, mainColors, toLab } from "./colors";
import {
  checkSettings,
  DEFAULTS,
  finishedSize,
  hexOf,
  LIMITS,
  MESSAGES,
  makePattern,
  type Pattern,
  type Rgb,
  rgbOf,
  rowsFor,
  threadsFrom,
  tidyCells,
} from "./logic";

const RED: Rgb = [200, 20, 30];
const BLUE: Rgb = [20, 40, 190];
const WHITE: Rgb = [255, 255, 255];
const picture = (width: number, height: number, at: (x: number, y: number) => Rgb | null) => ({
  width,
  height,
  data: Uint8ClampedArray.from(
    Array.from({ length: width * height }, (_, index) => {
      const rgb = at(index % width, Math.floor(index / width));
      return rgb ? [...rgb, 255] : [0, 0, 0, 0];
    }).flat(),
  ),
});
const halves = picture(20, 10, (x) => (x < 14 ? RED : BLUE));

describe("colours", () => {
  it("differ as the published test values of CIEDE2000 say", () => {
    // Pairs from Sharma, Wu and Dalal, "The CIEDE2000 color-difference formula" (2005).
    const pairs = [
      [[50, 2.6772, -79.7751], [50, 0, -82.7485], 2.0425],
      [[50, -1.3802, -84.2814], [50, 0, -82.7485], 1.0],
      [[50, 2.5, 0], [50, 0, -2.5], 4.3065],
      [[50, 2.5, 0], [73, 25, -18], 27.1492],
      [[60.2574, -34.0099, 36.2677], [60.4626, -34.1751, 39.4387], 1.2644],
      [[2.0776, 0.0795, -1.135], [0.9033, -0.0636, -0.5514], 0.9082],
    ] as const;
    for (const [one, two, expected] of pairs) expect(difference(one, two)).toBeCloseTo(expected, 4);
  });

  it("keep a small spot of another colour", () => {
    const pixels = [...Array<Rgb>(990).fill([40, 140, 50]), ...Array<Rgb>(10).fill(RED)];
    expect(mainColors(pixels, 2).map(hexOf)).toEqual(["#288C32", "#C8141E"]);
    expect(mainColors(pixels, 9)).toHaveLength(2);
    expect(mainColors([], 5)).toEqual([]);
  });

  it("are written and read as codes", () => {
    expect(hexOf([1, 171, 255])).toBe("#01ABFF");
    expect([rgbOf("#01abff"), rgbOf("0af"), rgbOf("310"), rgbOf("grey")]).toEqual([
      [1, 171, 255],
      [0, 170, 255],
      [51, 17, 0],
      null,
    ]);
    expect(closest([toLab(RED), toLab(BLUE)], toLab([60, 60, 220]))).toBe(1);
    expect([inkOn(WHITE), inkOn(BLUE)]).toEqual(["000000", "FFFFFF"]);
  });
});

describe("a pattern", () => {
  it("has a colour for every stitch and counts them", () => {
    const pattern = makePattern(halves, { ...DEFAULTS, colors: 5 }, null);
    expect(pattern).toMatchObject({ width: 20, height: 10, stitches: 200 });
    expect(pattern?.colors).toEqual([
      { rgb: RED, thread: null, count: 140 },
      { rgb: BLUE, thread: null, count: 60 },
    ]);
    expect([...(pattern?.cells.slice(12, 16) ?? [])]).toEqual([0, 0, 1, 1]);
  });

  it("leaves out what is see-through, and white when asked", () => {
    const holes = picture(12, 10, (x) => (x < 4 ? null : x < 8 ? WHITE : RED));
    expect(makePattern(holes, DEFAULTS, null)?.stitches).toBe(80);
    const sewn = makePattern(holes, { ...DEFAULTS, skipWhite: true }, null);
    expect(sewn?.stitches).toBe(40);
    expect([...(sewn?.cells.slice(0, 12) ?? [])]).toEqual([
      -1, -1, -1, -1, -1, -1, -1, -1, 0, 0, 0, 0,
    ]);
    const blank = picture(12, 10, () => WHITE);
    expect(makePattern(blank, { ...DEFAULTS, skipWhite: true }, null)).toBeNull();
  });

  it("never has more colours than asked, and its counts add up", () => {
    const shades = picture(60, 40, (x, y) => [x * 4, y * 6, (x * y) % 256]);
    for (const dither of [false, true])
      for (const colors of [2, 7, 30]) {
        const pattern = makePattern(shades, { ...DEFAULTS, colors, dither }, null);
        expect(pattern?.colors.length).toBeLessThanOrEqual(colors);
        expect(pattern?.colors.reduce((sum, { count }) => sum + count, 0)).toBe(2400);
        const counts = pattern?.colors.map(({ count }) => count) ?? [];
        expect(counts).toEqual([...counts].sort((one, two) => two - one));
      }
  });

  it("uses only threads of the visitor's list", () => {
    const list = threadsFrom([
      ["17", "Brick", "#C01820"],
      ["18", "Sea", "#1428BE"],
      ["19", "Lime", "#80FF00"],
    ]);
    const pattern = makePattern(halves, DEFAULTS, list.ok ? list.threads : []);
    expect(pattern?.colors.map(({ thread }) => thread)).toEqual([
      { number: "17", name: "Brick" },
      { number: "18", name: "Sea" },
    ]);
    expect(pattern?.colors[0]?.rgb).toEqual([192, 24, 32]);
  });

  it("has no lone stitches once tidied", () => {
    const cells = Int16Array.from([0, 0, 0, 0, 1, 0, 0, 0, 0, -1, 2, 2]);
    tidyCells(cells, 3, 4);
    expect([...cells]).toEqual([0, 0, 0, 0, 0, 0, 0, 0, 0, -1, 2, 2]);
  });
});

describe("the visitor's list of threads", () => {
  it("is read with codes or with red, green and blue", () => {
    const codes = threadsFrom([
      ["Number", "Name", "Colour"],
      ["310", "Night", "#000000"],
      ["321", "Berry", "c72b3b"],
      ["321", "Berry", "c72b3b"],
    ]);
    expect(codes).toMatchObject({ ok: true, skipped: 2 });
    expect(codes.ok && codes.threads[1]).toEqual({
      number: "321",
      name: "Berry",
      rgb: [199, 43, 59],
    });
    const parts = threadsFrom([
      ["150", "Dusty", "171", "2", "73"],
      ["151", "Pale", "240", "206", "212"],
    ]);
    expect(parts.ok && parts.threads[0]).toEqual({
      number: "150",
      name: "Dusty",
      rgb: [171, 2, 73],
    });
  });

  it("does not take numbers alone for colours", () => {
    expect(threadsFrom([["310"], ["321"]])).toEqual({ ok: false, error: MESSAGES.noColors });
    expect(threadsFrom([])).toEqual({ ok: false, error: MESSAGES.noColors });
    expect(threadsFrom([["1", "One", "#fff"]])).toEqual({ ok: false, error: MESSAGES.fewThreads });
    const many = Array.from({ length: LIMITS.maxThreads + 1 }, (_, at) => [
      `T${at}`,
      "",
      "#aabbcc",
    ]);
    expect(threadsFrom(many)).toEqual({ ok: false, error: MESSAGES.tooMany });
  });
});

describe("the size", () => {
  it("follows the photo and has limits", () => {
    expect(rowsFor(100, { width: 1500, height: 1000 })).toBe(67);
    expect(checkSettings(DEFAULTS, { width: 1500, height: 1000 })).toEqual({});
    expect(checkSettings({ width: 9, colors: 61 }, null)).toEqual({
      width: MESSAGES.width,
      colors: MESSAGES.colors,
    });
    expect(checkSettings({ width: 200, colors: 5 }, { width: 100, height: 200 }).width).toBe(
      MESSAGES.tall(400),
    );
    expect(checkSettings({ width: 10, colors: 5 }, { width: 100, height: 5 }).width).toBe(
      MESSAGES.low,
    );
  });

  it("is given for a fabric", () => {
    // 100 stitches at 14 to the inch: 7.14 inches, 18.14 cm.
    expect(finishedSize(100, 70, 14)).toEqual({ cm: "18.1 × 12.7 cm", inches: "7.1 × 5.0 in" });
  });
});

describe("the chart", () => {
  const env = (): TextEnv => ({
    measurer: { has: () => true, width: (text, _key, size) => ([...text].length * size) / 2 },
    tally: { missing: {} },
  });
  const ink = (): Ink => ({ left: 0.1, bottom: 0, right: 0.5, top: 0.7 });
  const options: ChartOptions = {
    paper: "a4",
    look: "both",
    square: "normal",
    fabric: 14,
    labels: [],
  };
  const wide = makePattern(
    picture(130, 70, (x) => (x < 90 ? RED : BLUE)),
    DEFAULTS,
    null,
  ) as Pattern;

  it("has a symbol for every colour, each once", () => {
    expect(SYMBOLS).toHaveLength(LIMITS.maxColors);
    expect(new Set(SYMBOLS).size).toBe(LIMITS.maxColors);
  });

  it("is cut into sheets of whole tens that cover all of it", () => {
    expect(sheetsFor(wide, options)).toEqual({ across: 60, down: 80, columns: 3, rows: 1 });
    for (const paper of ["a4", "letter"] as const)
      for (const square of Object.keys(SQUARES) as (keyof typeof SQUARES)[]) {
        const { across, down } = sheetsFor(wide, { paper, square });
        expect([across % 10, down % 10]).toEqual([0, 0]);
        expect(Math.min(across, down)).toBeGreaterThanOrEqual(40);
      }
  });

  it("draws every stitch once, inside its sheet", () => {
    const pages = chartPages(wide, options, env(), ink);
    // The first page, the colours, three sheets.
    expect(pages).toHaveLength(5);
    const symbols = pages
      .slice(2)
      .flatMap(({ marks }) =>
        marks.filter((mark) => mark.kind === "text" && mark.font === "mono-bold"),
      );
    expect(symbols).toHaveLength(130 * 70);
    for (const { marks, width, height } of pages)
      for (const mark of marks) {
        if (mark.kind === "line") {
          expect(Math.min(mark.x1, mark.y1)).toBeGreaterThan(0);
          expect(mark.x2).toBeLessThan(width);
          expect(mark.y2).toBeLessThan(height);
        }
        if (mark.kind === "text") expect(mark.y).toBeLessThanOrEqual(height - 20);
      }
  });

  it("leaves colours or symbols out when asked", () => {
    const kinds = (look: ChartOptions["look"]) => {
      const [, , sheet] = chartPages(wide, { ...options, look }, env(), ink);
      return {
        fills: sheet?.marks.filter((mark) => mark.kind === "path" && mark.fill === "C8141E").length,
        symbols: sheet?.marks.filter((mark) => mark.kind === "text" && mark.font === "mono-bold")
          .length,
      };
    };
    expect(kinds("symbols")).toEqual({ fills: 0, symbols: 4200 });
    expect(kinds("colors")).toEqual({ fills: 1, symbols: 0 });
  });

  it("points at the middle of the pattern on the sheet that has it", () => {
    const arrows = chartPages(wide, options, env(), ink)
      .slice(2)
      .map(
        ({ marks }) =>
          marks.filter((mark) => mark.kind === "path" && mark.fill === "B91C1C").length,
      );
    // The row in the middle runs over every sheet's left edge only once, on the first.
    expect(arrows).toEqual([1, 2, 1]);
  });

  it("names a colour by what the visitor typed, then its thread", () => {
    const color = { rgb: RED, thread: { number: "17", name: "Brick" }, count: 1 };
    expect(labelOf(color, " 666 ")).toBe("666");
    expect(labelOf(color, "")).toBe("17  Brick");
    expect(labelOf({ ...color, thread: null }, undefined)).toBe("");
  });
});
