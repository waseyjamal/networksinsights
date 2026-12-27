import { describe, expect, it } from "vitest";
import {
  checkSize,
  contain,
  cover,
  cropDirection,
  describePlan,
  LIMITS,
  MESSAGES,
  previewSize,
  SHAPE_IDS,
  SHAPES,
  sizeFor,
} from "./logic";

const HD = { width: 1920, height: 1080 };
const TALL = { width: 1080, height: 1920 };
const own = { width: 0, height: 0 };

describe("the new size", () => {
  it("gives each shape its size, at 1080p and 720p, always even and never over the limit", () => {
    expect(sizeFor({ shape: "tall", ...own, quality: "full" })).toEqual(TALL);
    expect(sizeFor({ shape: "tall", ...own, quality: "light" })).toEqual({
      width: 720,
      height: 1280,
    });
    expect(sizeFor({ shape: "portrait", ...own, quality: "light" })).toEqual({
      width: 720,
      height: 900,
    });
    for (const shape of SHAPE_IDS) {
      if (shape === "custom") continue;
      const { width, height } = SHAPES[shape];
      expect(checkSize(width, height)).toBeNull();
    }
  });

  it("checks a typed size", () => {
    const typed = (width: number, height: number) =>
      sizeFor({ shape: "custom", width, height, quality: "full" });
    expect(typed(1281, 721)).toEqual({ width: 1280, height: 720 });
    expect(typed(1920, 1920)).toBeNull();
    expect(checkSize(1920, 1920)).toBe(MESSAGES.pixels);
    expect(checkSize(1440, 1440)).toBeNull();
    for (const bad of [LIMITS.minSide - 1, LIMITS.maxSide + 1, 500.5, Number.NaN])
      expect(checkSize(bad, 500)).toBe(MESSAGES.side);
  });
});

describe("placing the picture", () => {
  it("crops a landscape video to a tall one, from the left to the right", () => {
    const middle = cover(HD, TALL);
    expect(middle.from.height).toBe(1080);
    expect(middle.from.width).toBeCloseTo(607.5, 6);
    expect(middle.from.x).toBeCloseTo((1920 - 607.5) / 2, 6);
    expect(middle.to).toEqual({ x: 0, y: 0, ...TALL });
    expect(cover(HD, TALL, 0).from.x).toBe(0);
    const right = cover(HD, TALL, 100).from;
    expect(right.x + right.width).toBeCloseTo(1920, 6);
  });

  it("crops a tall video to a wide one, from the top to the bottom", () => {
    expect(cover(TALL, HD, 0).from).toMatchObject({ x: 0, y: 0, width: 1080 });
    const low = cover(TALL, HD, 100).from;
    expect(low.y + low.height).toBeCloseTo(1920, 6);
  });

  it("keeps the shape of the picture, whole and in the middle", () => {
    expect(contain(HD, TALL)).toEqual({
      from: { x: 0, y: 0, ...HD },
      to: { x: 0, y: 656, width: 1080, height: 608 },
    });
    for (const size of [HD, TALL, { width: 1000, height: 1000 }]) {
      for (const source of [HD, TALL, { width: 333, height: 77 }]) {
        const { from, to } = cover(source, size, 30);
        expect(from.width / from.height).toBeCloseTo(to.width / to.height, 6);
        expect(from.x + from.width).toBeLessThanOrEqual(source.width + 1e-6);
        expect(from.y + from.height).toBeLessThanOrEqual(source.height + 1e-6);
      }
    }
  });

  it("knows which way a crop moves, or that nothing is cropped", () => {
    expect(cropDirection(HD, TALL)).toBe("across");
    expect(cropDirection(TALL, HD)).toBe("down");
    expect(cropDirection({ width: 854, height: 480 }, HD)).toBeNull();
  });

  it("says what stays visible and when the picture is enlarged", () => {
    expect(describePlan(HD, TALL, "crop")).toBe(
      "The new video will be 1080 × 1920. 32% of each picture stays visible. The picture is enlarged 1.8 times, which cannot add detail.",
    );
    expect(describePlan(HD, TALL, "blur")).toBe(
      "The new video will be 1080 × 1920. All of each picture stays visible.",
    );
    expect(describePlan({ width: 640, height: 360 }, HD, "crop")).toContain(
      "already has this shape, so nothing is cut or added. The picture is enlarged 3.0 times",
    );
  });

  it("previews at most 640 pixels", () => {
    expect(previewSize(TALL)).toEqual({ width: 360, height: 640 });
    expect(previewSize({ width: 200, height: 100 })).toEqual({ width: 200, height: 100 });
  });
});
