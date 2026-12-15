import { describe, expect, it } from "vitest";
import {
  baseName,
  checkFile,
  checkGrid,
  cuts,
  defaultFormat,
  formatSize,
  LIMITS,
  MESSAGES,
  PRESETS,
  pieces,
  zipName,
} from "./logic";

describe("cuts and pieces", () => {
  it("cuts evenly when the size divides", () => {
    expect(cuts(1080, 3)).toEqual([0, 360, 720, 1080]);
  });

  it("spreads the remainder, so pieces differ by at most one pixel", () => {
    expect(cuts(1000, 3)).toEqual([0, 333, 667, 1000]);
    for (const [size, count] of [
      [1001, 7],
      [17, 10],
      [4096, 9],
    ] as const) {
      const at = cuts(size, count);
      const widths = at.slice(1).map((end, index) => end - (at[index] ?? 0));
      expect(Math.max(...widths) - Math.min(...widths)).toBeLessThanOrEqual(1);
      expect(widths.reduce((sum, width) => sum + width, 0)).toBe(size);
    }
  });

  it("covers every pixel exactly once", () => {
    const width = 101;
    const height = 53;
    const covered = new Uint8Array(width * height);
    for (const piece of pieces(width, height, 4, 7, "a.png", "png", "reading")) {
      for (let y = piece.y; y < piece.y + piece.height; y += 1) {
        for (let x = piece.x; x < piece.x + piece.width; x += 1)
          covered[y * width + x] = (covered[y * width + x] ?? 0) + 1;
      }
    }
    expect(covered.every((count) => count === 1)).toBe(true);
  });

  it("names pieces in reading order", () => {
    const list = pieces(900, 600, 2, 3, "My Photo.jpeg", "jpg", "reading");
    expect(list.map((piece) => piece.name)).toEqual([
      "My-Photo-1.jpg",
      "My-Photo-2.jpg",
      "My-Photo-3.jpg",
      "My-Photo-4.jpg",
      "My-Photo-5.jpg",
      "My-Photo-6.jpg",
    ]);
    expect(list[4]).toMatchObject({ row: 2, column: 2, x: 300, y: 300, width: 300, height: 300 });
  });

  it("numbers backwards in posting order, so the top-left piece is posted last", () => {
    const list = pieces(900, 900, 3, 3, "grid.png", "png", "posting");
    expect(list[0]).toMatchObject({ row: 1, column: 1, name: "grid-9.png" });
    expect(list[8]).toMatchObject({ row: 3, column: 3, name: "grid-1.png" });
  });

  it("pads numbers to the same length", () => {
    const names = pieces(100, 100, 10, 10, "x.webp", "webp", "reading").map((piece) => piece.name);
    expect(names[0]).toBe("x-001.webp");
    expect(names[99]).toBe("x-100.webp");
  });
});

describe("checks", () => {
  it("files", () => {
    expect(checkFile({ type: "image/png", size: 1000 })).toBeNull();
    expect(checkFile({ type: "image/gif", size: 1000 })).toBe(MESSAGES.notImage);
    expect(checkFile({ type: "image/jpeg", size: LIMITS.maxInputBytes + 1 })).toBe(
      MESSAGES.tooLarge,
    );
    expect(checkFile({ type: "image/jpeg", size: LIMITS.maxInputBytes })).toBeNull();
  });

  it("grids", () => {
    expect(checkGrid(1, 1)).toBeNull();
    expect(checkGrid(10, 10)).toBeNull();
    expect(checkGrid(0, 3)).toBe(MESSAGES.badGrid);
    expect(checkGrid(3, 11)).toBe(MESSAGES.badGrid);
    expect(checkGrid(2.5, 3)).toBe(MESSAGES.badGrid);
    for (const preset of PRESETS) expect(checkGrid(preset.rows, preset.columns)).toBeNull();
  });
});

describe("names and formats", () => {
  it("baseName keeps a safe stem", () => {
    expect(baseName("holiday photo (1).JPG")).toBe("holiday-photo-1");
    expect(baseName("...png")).toBe("picture");
    expect(baseName("été.png")).toBe("été");
  });

  it("zipName", () => {
    expect(zipName("cat.png", 3, 3)).toBe("cat-grid-3x3.zip");
  });

  it("offers the picture's own format when the browser writes it", () => {
    expect(defaultFormat("image/jpeg", ["png", "jpg", "webp"])).toBe("jpg");
    expect(defaultFormat("image/webp", ["png", "jpg"])).toBe("png");
    expect(defaultFormat("image/png", ["png", "jpg"])).toBe("png");
  });

  it("formatSize", () => {
    expect([formatSize(999), formatSize(12_345), formatSize(2_500_000)]).toEqual([
      "999 B",
      "12.3 KB",
      "2.50 MB",
    ]);
  });
});
