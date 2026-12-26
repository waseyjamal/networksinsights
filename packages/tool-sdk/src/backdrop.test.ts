import { describe, expect, it } from "vitest";
import {
  backdropFor,
  cutText,
  FIRST_CHOICE,
  GRADIENTS,
  gradientLine,
  hexColor,
  layOut,
  MOST_PIXELS,
  MOST_SIDE,
  type PaintContext,
  paintBackdrop,
  pictureStops,
  RATIOS,
  type RatioId,
  safeScale,
} from "./backdrop";

/** A canvas that only notes what is drawn on it. */
function noting() {
  const calls: string[] = [];
  const plain: Record<string, unknown> = {
    measureText: (text: string) => ({ width: text.length * 10 }),
    createLinearGradient: () => ({
      addColorStop: (offset: number, color: string) => calls.push(`stop ${offset} ${color}`),
    }),
    fillRect: (...box: number[]) => calls.push(`rect ${box.map(Math.round).join(" ")}`),
    fillText: (text: string) => calls.push(`text ${text}`),
    strokeRect: () => calls.push("box"),
    arc: () => calls.push("dot"),
  };
  for (const name of "save restore beginPath closePath moveTo lineTo arcTo clip fill stroke".split(
    " ",
  ))
    plain[name] = () => {};
  return { context: plain as unknown as PaintContext, calls };
}

describe("where everything goes", () => {
  it("puts the edge, the bar and the picture inside one another", () => {
    const layout = layOut({ width: 1000, height: 1000 }, backdropFor(FIRST_CHOICE));
    expect(layout).toMatchObject({
      width: 1160,
      height: 1196,
      bar: 36,
      card: { x: 80, y: 80, width: 1000, height: 1036 },
      content: { x: 80, y: 116, width: 1000, height: 1000 },
    });
  });

  it("leaves a picture as it is when nothing is asked", () => {
    const nothing = {
      ...FIRST_CHOICE,
      padding: "none",
      window: "none",
      corners: "square",
    } as const;
    const layout = layOut({ width: 640, height: 480 }, backdropFor(nothing));
    expect(layout).toMatchObject({
      width: 640,
      height: 480,
      bar: 0,
      card: { x: 0, y: 0, radius: 0 },
    });
  });

  it("makes each shape by adding room, never by cutting", () => {
    for (const ratio of Object.keys(RATIOS) as RatioId[]) {
      const wanted = RATIOS[ratio].ratio;
      for (const [width, height] of [
        [1600, 400],
        [400, 1600],
      ] as const) {
        const {
          width: wide,
          height: high,
          content,
        } = layOut({ width, height }, backdropFor({ ...FIRST_CHOICE, ratio }));
        if (wanted !== null) expect(wide / high).toBeCloseTo(wanted, 2);
        expect(content).toMatchObject({ width, height });
        expect(Math.min(content.x, content.y)).toBeGreaterThan(0);
      }
    }
  });

  it("stays within what every browser can save", () => {
    expect(safeScale(1000, 800, 2)).toBe(2);
    expect(safeScale(16_384, 10, 1) * 16_384).toBeCloseTo(MOST_SIDE);
    const scale = safeScale(8000, 8000, 1);
    expect((8000 * scale) ** 2).toBeCloseTo(MOST_PIXELS, -1);
  });

  it("runs a gradient from corner to corner as CSS does", () => {
    // Adding 0 turns -0 into 0.
    const whole = (value: number) => Math.round(value) + 0;
    const down = gradientLine(100, 60, 180);
    expect([down.x0, down.y0, down.x1, down.y1].map(whole)).toEqual([50, 0, 50, 60]);
    const slant = gradientLine(100, 100, 135);
    expect([slant.x0, slant.y0, slant.x1, slant.y1].map(whole)).toEqual([0, 0, 100, 100]);
  });
});

describe("what is chosen", () => {
  it("becomes a fill", () => {
    expect(backdropFor(FIRST_CHOICE).fill).toMatchObject({ stops: GRADIENTS.dusk.stops });
    expect(backdropFor({ ...FIRST_CHOICE, background: "none" }).fill).toEqual({ kind: "none" });
    expect(backdropFor({ ...FIRST_CHOICE, background: "color", color: "#ABC" }).fill).toEqual({
      kind: "color",
      color: "#aabbcc",
    });
    expect(
      backdropFor({ ...FIRST_CHOICE, background: "picture" }, ["#111111", "#222222"]).fill,
    ).toMatchObject({ stops: ["#111111", "#222222"] });
  });

  it("reads colour codes", () => {
    expect([" #1a2B3c", "fff", "red", "#12345"].map(hexColor)).toEqual([
      "#1a2b3c",
      "#ffffff",
      null,
      null,
    ]);
  });

  it("finds the strongest hues of a picture, or greys when it has none", () => {
    const pixels = (color: number[], count: number) =>
      Array.from({ length: count }, () => [...color, 255]).flat();
    const [first, second] = pictureStops([
      ...pixels([200, 30, 30], 30),
      ...pixels([30, 40, 200], 10),
      ...pixels([128, 128, 128], 90),
    ]).map((color) => [1, 3, 5].map((at) => Number.parseInt(color.slice(at, at + 2), 16)));
    expect(first?.[0]).toBeGreaterThan((first?.[2] ?? 255) + 40);
    expect(second?.[2]).toBeGreaterThan((second?.[0] ?? 255) + 40);
    expect(pictureStops(pixels([90, 90, 90], 4))).toEqual(["#cbd5e1", "#64748b"]);
    expect(pictureStops([])).toEqual(["#cbd5e1", "#64748b"]);
  });
});

describe("drawing", () => {
  it("cuts a title that is too long", () => {
    const measure = (text: string) => text.length;
    expect(cutText("short", 5, measure)).toBe("short");
    expect(cutText("a long title", 8, measure)).toBe("a long…");
    expect(cutText("wide", 0, measure)).toBe("");
  });

  it("draws the ground, the bar and the content in that order", () => {
    const { context, calls } = noting();
    const backdrop = backdropFor({ ...FIRST_CHOICE, title: "notes" });
    const layout = layOut({ width: 1000, height: 1000 }, backdrop);
    paintBackdrop(context, layout, backdrop, { scale: 1, family: "sans", behind: null }, (box) =>
      calls.push(`content ${box.x} ${box.y}`),
    );
    expect(calls).toEqual([
      "stop 0 #4f46e5",
      "stop 1 #db2777",
      "rect 0 0 1160 1196",
      "rect 80 80 1000 36",
      "dot",
      "dot",
      "dot",
      "text notes",
      "content 80 116",
    ]);
  });

  it("leaves the ground out when there is none", () => {
    const { context, calls } = noting();
    const choice = { ...FIRST_CHOICE, background: "none", window: "none", shadow: "none" } as const;
    const backdrop = backdropFor(choice);
    const layout = layOut({ width: 100, height: 100 }, backdrop);
    paintBackdrop(context, layout, backdrop, { scale: 1, family: "sans", behind: null }, () =>
      calls.push("content"),
    );
    expect(calls).toEqual(["content"]);
  });
});
