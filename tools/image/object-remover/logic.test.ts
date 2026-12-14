import { describe, expect, it } from "vitest";
import {
  BRUSHES,
  boxFromPixels,
  boxFromStroke,
  brushRadius,
  checkFile,
  checkMask,
  checkPixels,
  composite,
  formatDimensions,
  formatSize,
  GROW,
  grow,
  LIMITS,
  MAX_MARKED,
  MESSAGES,
  MODEL,
  markedShare,
  maskPixels,
  modelBytes,
  modelInputs,
  outputName,
  paintBox,
  paintMarks,
  paintSegment,
  previewSize,
  UNDO,
  undoSteps,
  workSize,
} from "./logic";

/** The mask drawn as rows of "#" (marked) and "." (kept), to read a failure at a glance. */
const draw = (mask: Uint8Array, width: number) =>
  Array.from({ length: mask.length / width }, (_, y) =>
    Array.from(mask.subarray(y * width, (y + 1) * width), (value) => (value ? "#" : ".")).join(""),
  );

describe("the file and the picture", () => {
  it("takes JPG, PNG and WebP up to 20 MB, and a file without a type by its name", () => {
    expect(checkFile({ name: "a.jpg", type: "image/jpeg", size: 1 })).toBeNull();
    expect(checkFile({ name: "a.webp", type: "", size: 1 })).toBeNull();
    expect(checkFile({ name: "a.gif", type: "image/gif", size: 1 })).toBe(MESSAGES.notImage);
    expect(checkFile({ name: "a.png", type: "image/png", size: LIMITS.maxInputBytes })).toBeNull();
    expect(checkFile({ name: "a.png", type: "image/png", size: LIMITS.maxInputBytes + 1 })).toBe(
      MESSAGES.tooLarge("20 MB"),
    );
  });

  it("refuses an empty picture and one over 100 megapixels", () => {
    expect(checkPixels(0, 10)).toBe(MESSAGES.unreadable);
    expect(checkPixels(10_000, 10_000)).toBeNull();
    expect(checkPixels(10_001, 10_000)).toBe(MESSAGES.tooManyPixels);
  });

  it("works at the picture's own size up to 4,096 pixels a side, and scales a larger one down", () => {
    expect(workSize(4096, 3072)).toEqual({ width: 4096, height: 3072 });
    expect(workSize(8064, 6048)).toEqual({ width: 4096, height: 3072 });
    expect(workSize(100, 9000)).toEqual({ width: 46, height: 4096 });
    expect(previewSize(4096, 3072)).toEqual({ width: 1200, height: 900 });
    expect(previewSize(300, 200)).toEqual({ width: 300, height: 200 });
  });
});

describe("the marks", () => {
  it("sizes the brush by the picture's shorter side, never under 1 pixel", () => {
    expect(brushRadius("medium", 4000, 3000)).toBe(90);
    expect(brushRadius("small", 4000, 3000)).toBe(45);
    expect(brushRadius("large", 4000, 3000)).toBe(180);
    expect(brushRadius("small", 10, 10)).toBe(1);
    expect(Object.keys(BRUSHES)).toEqual(["small", "medium", "large"]);
  });

  it("paints a dot as a disc and a stroke with round ends", () => {
    const mask = new Uint8Array(7 * 7);
    paintSegment(mask, 7, 7, { x: 3.5, y: 3.5 }, { x: 3.5, y: 3.5 }, 2);
    expect(draw(mask, 7)).toEqual([
      ".......",
      "...#...",
      "..###..",
      ".#####.",
      "..###..",
      "...#...",
      ".......",
    ]);
    const line = new Uint8Array(9 * 3);
    paintSegment(line, 9, 3, { x: 2.5, y: 1.5 }, { x: 6.5, y: 1.5 }, 1);
    expect(draw(line, 9)).toEqual(["..#####..", ".#######.", "..#####.."]);
  });

  it("keeps a stroke at the picture's edge inside the picture", () => {
    const mask = new Uint8Array(4 * 4);
    paintSegment(mask, 4, 4, { x: 0, y: 0 }, { x: 0, y: 0 }, 1.6);
    expect(draw(mask, 4)).toEqual(["##..", "#...", "....", "...."]);
  });

  it("paints a box by the pixels whose centre it covers", () => {
    const mask = new Uint8Array(5 * 4);
    paintBox(mask, 5, 4, { x: 0.2, y: 0.25, width: 0.6, height: 0.5 });
    expect(draw(mask, 5)).toEqual([".....", ".###.", ".###.", "....."]);
    const edge = new Uint8Array(4);
    paintBox(edge, 2, 2, { x: 0.5, y: 0.5, width: 2, height: 2 });
    expect(draw(edge, 2)).toEqual(["..", ".#"]);
  });

  it("joins every mark into one mask, at any size the picture is worked at", () => {
    const marks = [
      { kind: "box" as const, x: 0, y: 0, width: 0.5, height: 0.5 },
      { kind: "brush" as const, brush: "small" as const, points: [{ x: 0.9, y: 0.9 }] },
      { kind: "brush" as const, brush: "small" as const, points: [] },
    ];
    expect(draw(paintMarks(marks, 4, 4), 4)).toEqual(["##..", "##..", "....", "...#"]);
    expect(markedShare(paintMarks(marks, 400, 400))).toBeGreaterThan(0.25);
  });

  it("makes a box from a drag in either direction, and none from a click", () => {
    expect(
      boxFromStroke([
        { x: 0.8, y: 0.6 },
        { x: 0.5, y: 0.9 },
        { x: 0.2, y: 0.1 },
      ]),
    ).toEqual({ x: 0.2, y: 0.1, width: 0.6000000000000001, height: 0.8 });
    expect(boxFromStroke([{ x: 0.5, y: 0.5 }])).toBeNull();
    expect(boxFromStroke([])).toBeNull();
    expect(
      boxFromStroke([
        { x: -1, y: 0.2 },
        { x: 2, y: 0.4 },
      ]),
    ).toEqual({
      x: 0,
      y: 0.2,
      width: 1,
      height: 0.2,
    });
  });

  it("takes a box typed in pixels, cut to the picture, and refuses one off it", () => {
    expect(boxFromPixels(100, 50, 200, 100, 1000, 500)).toEqual({
      x: 0.1,
      y: 0.1,
      width: 0.2,
      height: 0.2,
    });
    expect(boxFromPixels(900, 0, 500, 500, 1000, 500)).toEqual({
      x: 0.9,
      y: 0,
      width: 0.1,
      height: 1,
    });
    expect(boxFromPixels(1000, 0, 10, 10, 1000, 500)).toBeNull();
    expect(boxFromPixels(-1, 0, 10, 10, 1000, 500)).toBeNull();
    expect(boxFromPixels(0, 0, 0.5, 10, 1000, 500)).toBeNull();
    expect(boxFromPixels(Number.NaN, 0, 10, 10, 1000, 500)).toBeNull();
  });

  it("asks for a mark, and leaves at least a tenth of the picture to fill from", () => {
    const mask = new Uint8Array(100);
    expect(checkMask(mask)).toBe(MESSAGES.nothingMarked);
    mask.fill(1, 0, 90);
    expect(markedShare(mask)).toBe(MAX_MARKED);
    expect(checkMask(mask)).toBeNull();
    mask[90] = 1;
    expect(checkMask(mask)).toBe(MESSAGES.tooMuchMarked);
    expect(MESSAGES.tooMuchMarked).toContain("10%");
    expect(markedShare(new Uint8Array(0))).toBe(0);
  });
});

describe("the mask the model fills", () => {
  it("widens the marks by a square of the given radius, and stops at the edges", () => {
    const mask = new Uint8Array(7 * 5);
    mask[2 * 7 + 3] = 1;
    expect(draw(grow(mask, 7, 5, 1), 7)).toEqual([
      ".......",
      "..###..",
      "..###..",
      "..###..",
      ".......",
    ]);
    const corner = new Uint8Array(4 * 3);
    corner[0] = 1;
    expect(draw(grow(corner, 4, 3, 2), 4)).toEqual(["###.", "###.", "###."]);
    expect(draw(grow(mask, 7, 5, 9), 7)).toEqual(Array(5).fill("#######"));
    expect(grow(mask, 7, 5, 0)).toEqual(mask);
    expect(GROW).toBe(4);
  });

  it("gives the model RGB planes and a mask that is 255 where kept, 0 where filled", () => {
    const rgba = new Uint8ClampedArray([1, 2, 3, 4, 5, 6, 7, 8]);
    const inputs = modelInputs(rgba, new Uint8Array([0, 1]), 2, 1);
    expect(Array.from(inputs.image)).toEqual([1, 5, 2, 6, 3, 7]);
    expect(Array.from(inputs.mask)).toEqual([255, 0]);
  });

  it("changes only marked pixels, and keeps the picture's own alpha", () => {
    const rgba = new Uint8ClampedArray([10, 20, 30, 40, 50, 60, 70, 80, 90, 100, 110, 120]);
    // The model redrew all three pixels; only the middle one is marked.
    const filled = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9]);
    const out = composite(rgba, filled, new Uint8Array([0, 1, 0]), 3, 1);
    expect(Array.from(out)).toEqual([10, 20, 30, 40, 2, 5, 8, 80, 90, 100, 110, 120]);
    expect(Array.from(rgba)).toEqual([10, 20, 30, 40, 50, 60, 70, 80, 90, 100, 110, 120]);
  });

  it("shows the mask as opaque pixels over a clear layer", () => {
    expect(Array.from(maskPixels(new Uint8Array([1, 0])))).toEqual([0, 0, 0, 255, 0, 0, 0, 0]);
  });
});

describe("the model, Undo and the result", () => {
  it("downloads the model as two parts that make the published file", () => {
    expect(MODEL.parts).toHaveLength(2);
    expect(modelBytes()).toBe(MODEL.model.bytes);
    for (const part of MODEL.parts) {
      expect(part.url).toBe(
        `/models/migan/${part.sha256.slice(0, 16)}/${part.url.split("/").at(-1)}`,
      );
      expect(part.bytes).toBeLessThan(25 * 1024 * 1024);
    }
  });

  it("keeps up to ten earlier pictures, fewer for a large one, never none", () => {
    expect(undoSteps(1000, 1000)).toBe(UNDO.steps);
    expect(undoSteps(4096, 4096)).toBe(4);
    expect(undoSteps(100_000, 100_000)).toBe(1);
  });

  it("names the result after the picture, and formats sizes", () => {
    expect(outputName("beach.JPG", "image/png")).toBe("beach-edited.png");
    expect(outputName("beach.photo.webp", "image/jpeg")).toBe("beach.photo-edited.jpg");
    expect(outputName(".png", "image/png")).toBe("picture-edited.png");
    expect(formatSize(20 * 1024 * 1024)).toBe("20 MB");
    expect(formatSize(1536)).toBe("2 KB");
    expect(formatSize(12)).toBe("12 bytes");
    expect(formatDimensions(4096, 3072)).toBe("4,096 × 3,072 pixels");
  });
});
