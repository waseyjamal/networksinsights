import { describe, expect, it } from "vitest";
import {
  jpegOrientation,
  kindOf,
  type Matrix,
  type Plan,
  placeMatrix,
  planPoster,
  posterName,
  type Settings,
  sharpness,
  sheetName,
  sheetPlan,
  sizeText,
  turnOf,
  upright,
} from "./logic";

const settings = (change: Partial<Settings> = {}): Settings => ({
  paper: "a4",
  way: "portrait",
  by: "sheets",
  across: 3,
  width: 1000,
  margin: 10,
  overlap: 10,
  ...change,
});
const plan = (change: Partial<Settings> = {}, aspect = 1.5): Plan => {
  const planned = planPoster(settings(change), aspect);
  if (!planned.ok) throw new Error(planned.error);
  return planned.plan;
};
const error = (change: Partial<Settings>, aspect = 1.5) => {
  const planned = planPoster(settings(change), aspect);
  return planned.ok ? "" : planned.error;
};
const at = ([a, b, c, d, e, f]: Matrix, x: number, y: number) => [
  a * x + c * y + e,
  b * x + d * y + f,
];

describe("planPoster", () => {
  it("makes the poster as wide as the sheets side by side allow", () => {
    // 190 mm of picture on the first sheet of A4, and 180 more on each of the next two.
    expect(plan()).toMatchObject({
      columns: 3,
      rows: 2,
      poster: { width: 550, height: 550 / 1.5 },
      step: { x: 180, y: 267 },
    });
    expect(plan({ across: 1 }, 190 / 277)).toMatchObject({ columns: 1, rows: 1 });
  });

  it("takes the fewest sheets for a finished width", () => {
    expect(plan({ by: "width", width: 370 }, 370 / 277)).toMatchObject({ columns: 2, rows: 1 });
    // One millimetre more needs another sheet.
    expect(plan({ by: "width", width: 371 }, 371 / 277)).toMatchObject({ columns: 3, rows: 1 });
    const sheetsOf = (way: Settings["way"]) => {
      const one = plan({ by: "width", width: 540, way }, 540 / 185);
      return one.columns * one.rows;
    };
    expect(sheetsOf("auto")).toBe(Math.min(sheetsOf("portrait"), sheetsOf("landscape")));
    expect(sheetsOf("landscape")).toBeLessThan(sheetsOf("portrait"));
  });

  it("covers the whole poster, whatever the numbers", () => {
    for (const across of [1, 2, 5, 6])
      for (const aspect of [0.4, 1, 2.3])
        for (const overlap of [0, 7.5]) {
          const one = plan({ across, overlap, margin: 5 }, aspect);
          const last = sheetPlan(one, one.rows - 1, one.columns - 1);
          expect(last.window.width).toBeGreaterThan(0);
          expect(last.window.height).toBeGreaterThan(0);
          expect(last.window.x + last.window.width).toBeCloseTo(last.poster.x + one.poster.width);
          expect(last.window.y + last.window.height).toBeCloseTo(last.poster.y + one.poster.height);
        }
  });

  it("explains what is not possible", () => {
    expect(error({ across: 0 })).toContain("1 to 30");
    expect(error({ across: Number.NaN })).toContain("1 to 30");
    expect(error({ by: "width", width: 20 })).toContain("5 cm");
    expect(error({ margin: -1 })).toContain("0 to 40");
    expect(error({ overlap: Number.NaN })).toContain("0 to 60");
    expect(error({ across: 30, paper: "a3" }, 1)).toMatch(/needs [\d,]+ sheets/);
    expect(error({ across: 20, paper: "a3" }, 0.2)).toContain("10 metres");
  });
});

describe("sheetPlan", () => {
  it("shows the same strip at the edges of two neighbours", () => {
    const one = plan();
    const [left, right] = [sheetPlan(one, 0, 0), sheetPlan(one, 0, 1)];
    const onPoster = (sheet: typeof left, x: number) => x - sheet.poster.x;
    // The right one begins 10 mm before the left one ends.
    expect(onPoster(left, left.window.x + left.window.width)).toBe(190);
    expect(onPoster(right, right.window.x)).toBe(180);
    // And the left one has a dashed mark at that very place.
    const dashed = left.marks.filter((mark) => mark.dashed && mark.x1 === mark.x2);
    expect(dashed.map((mark) => onPoster(left, mark.x1))).toEqual([180, 180]);
  });

  it("keeps the marks in the white edge, and draws none where there is no edge", () => {
    const one = plan();
    for (const { x1, y1, x2, y2 } of sheetPlan(one, 0, 0).marks) {
      const inside = (x: number, y: number) => x > 10 && x < 200 && y > 10 && y < 287;
      expect(inside((x1 + x2) / 2, (y1 + y2) / 2)).toBe(false);
      for (const value of [x1, y1, x2, y2]) expect(value).toBeGreaterThanOrEqual(0);
    }
    expect(sheetPlan(plan({ margin: 0 }), 0, 0).marks).toEqual([]);
    // The last sheet has no neighbour to mark.
    expect(sheetPlan(one, 1, 2).marks.some((mark) => mark.dashed)).toBe(false);
  });

  it("names the sheets like the squares of a map", () => {
    expect([sheetName(0, 0), sheetName(2, 9), sheetName(26, 0), sheetName(51, 1)]).toEqual([
      "A1",
      "C10",
      "AA1",
      "AZ2",
    ]);
  });
});

describe("photos that were held sideways", () => {
  // The corner a stored photo begins with (its top left) and where it is seen, by EXIF orientation.
  const TOP_LEFT_SEEN_AT = {
    1: [0, 1],
    2: [1, 1],
    3: [1, 0],
    4: [0, 0],
    5: [0, 1],
    6: [1, 1],
    7: [1, 0],
    8: [0, 0],
  };
  // And the corner at the end of its first row (its top right).
  const TOP_RIGHT_SEEN_AT = {
    1: [1, 1],
    2: [0, 1],
    3: [0, 0],
    4: [1, 0],
    5: [0, 0],
    6: [1, 0],
    7: [1, 1],
    8: [0, 1],
  };

  it("turns every orientation upright", () => {
    for (const value of [1, 2, 3, 4, 5, 6, 7, 8] as const) {
      expect(at(upright(value), 0, 1), `top left of ${value}`).toEqual(TOP_LEFT_SEEN_AT[value]);
      expect(at(upright(value), 1, 1), `top right of ${value}`).toEqual(TOP_RIGHT_SEEN_AT[value]);
    }
  });

  it("puts the picture into its box, and turns a page as the PDF says", () => {
    const box = { x: 100, y: 50, width: 30, height: 40 };
    expect(at(placeMatrix(1, box), 0, 0)).toEqual([100, 50]);
    expect(at(placeMatrix(6, box), 0, 1)).toEqual([130, 90]);
    expect([0, 90, 180, 270, -90, 450].map(turnOf)).toEqual([1, 6, 3, 8, 8, 6]);
  });

  it("reads the orientation of a JPG in both byte orders", () => {
    const jpg = (little: boolean, value: number) => {
      const tiff = little
        ? [0x49, 0x49, 0x2a, 0, 8, 0, 0, 0, 1, 0, 0x12, 1, 3, 0, 1, 0, 0, 0, value, 0, 0, 0]
        : [0x4d, 0x4d, 0, 0x2a, 0, 0, 0, 8, 0, 1, 1, 0x12, 0, 3, 0, 0, 0, 1, 0, value, 0, 0];
      const body = [0x45, 0x78, 0x69, 0x66, 0, 0, ...tiff, 0, 0, 0, 0];
      return new Uint8Array([
        ...[0xff, 0xd8, 0xff, 0xe0, 0, 4, 1, 1, 0xff, 0xe1, 0, body.length + 2],
        ...body,
        ...[0xff, 0xda, 0, 2],
      ]);
    };
    expect(jpegOrientation(jpg(true, 6))).toBe(6);
    expect(jpegOrientation(jpg(false, 8))).toBe(8);
    expect(jpegOrientation(jpg(true, 99))).toBe(1);
    expect(jpegOrientation(jpg(true, 6).subarray(0, 24))).toBe(1);
    expect(jpegOrientation(new Uint8Array([0xff, 0xd8]))).toBe(1);
  });
});

describe("words and files", () => {
  it("knows a file by its first bytes", () => {
    const bytes = (text: string) => new TextEncoder().encode(text);
    expect(kindOf(new Uint8Array([0xff, 0xd8, 0xff]))).toBe("jpg");
    expect(kindOf(new Uint8Array([0x89, 0x50, 0x4e, 0x47]))).toBe("png");
    expect(kindOf(bytes("RIFF0000WEBPVP8 "))).toBe("webp");
    expect(kindOf(bytes("%PDF-1.7"))).toBe("pdf");
    expect(kindOf(bytes("GIF89a"))).toBeNull();
  });

  it("tells the size and the sharpness", () => {
    expect(sizeText({ width: 1000, height: 508 })).toBe("100 × 50.8 cm (39.4 × 20 in)");
    expect(sharpness(4000, 1016)).toBe(100);
    expect(posterName("holiday.v2.jpg")).toBe("holiday.v2-poster.pdf");
    expect(posterName("scan")).toBe("scan-poster.pdf");
  });
});
