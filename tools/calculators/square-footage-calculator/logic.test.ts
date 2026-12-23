import { describe, expect, it } from "vitest";
import { areaOf, figure, material, readLength, type Shape, type ShapeId, total } from "./logic";

const shape = (kind: ShapeId, sides: string[], remove = false): Shape => ({ kind, sides, remove });
const area = (kind: ShapeId, ...sides: string[]) => {
  const result = areaOf(shape(kind, sides), "feet");
  return result.ok ? result.area : result.errors;
};

describe("readLength", () => {
  it("reads feet and inches in the usual forms", () => {
    const cases: [string, number][] = [
      ["12", 12],
      ["12.5", 12.5],
      ["12'", 12],
      ["12' 6\"", 12.5],
      ["12'6", 12.5],
      ["12 ft 6 in", 12.5],
      ["12ft6in", 12.5],
      ["12 6", 12.5],
      ["12-6", 12.5],
      ["12\u2032 6\u2033", 12.5],
      ["12\u2019 6\u201d", 12.5],
      ["18 in", 1.5],
      ['6"', 0.5],
      ["125", 125],
      ["12' 1.5\"", 12.125],
    ];
    for (const [text, feet] of cases)
      expect([text, readLength(text, "feet")]).toEqual([text, feet]);
    expect(readLength("3.75 m", "metres")).toBe(3.75);
  });

  it("refuses what is not a length", () => {
    for (const text of ["", "0", "-3", "12' 12\"", "12.5' 6\"", "a", "12 6 3", "100001"])
      expect([text, readLength(text, "feet")]).toEqual([text, null]);
    for (const text of ["12' 6\"", "3 ft", "0"]) expect(readLength(text, "metres")).toBeNull();
  });
});

describe("areaOf", () => {
  it("knows the shapes", () => {
    expect(area("rectangle", "12' 6\"", "10")).toBe(125);
    expect(area("triangle", "10", "6")).toBe(30);
    expect(area("circle", "10")).toBeCloseTo(78.5398, 4);
    expect(area("trapezoid", "10", "14", "5")).toBe(60);
    expect(area("lshape", "20", "15", "8", "5")).toBe(260);
  });

  it("names the wrong side", () => {
    expect(area("rectangle", "12", "x")).toEqual([null, "Enter feet, such as 12.5 or 12' 6\"."]);
    expect(area("lshape", "20", "15", "20", "5")).toEqual([
      null,
      null,
      "The missing corner must be smaller than the room.",
      null,
    ]);
  });
});

describe("total", () => {
  it("adds, takes away and converts", () => {
    const rooms = [shape("rectangle", ["20", "15"]), shape("rectangle", ["5", "4"], true)];
    expect(total(rooms, "feet").sqft).toBe(280);
    expect(total([shape("rectangle", ["3.048", "3.048"])], "metres").sqft).toBeCloseTo(100, 9);
    expect(total([shape("circle", ["1"], true)], "feet").error).toMatch(/larger than the rest/);
    expect(total([shape("circle", [""])], "feet")).toMatchObject({ sqft: null, error: null });
  });

  it("leaves out an area with nothing typed, but not one half filled in", () => {
    const room = shape("rectangle", ["10", "10"]);
    expect(total([room, shape("rectangle", [])], "feet").sqft).toBe(100);
    expect(total([room, shape("rectangle", ["5", ""])], "feet").sqft).toBeNull();
  });
});

describe("material", () => {
  const buy = (sqft: number, waste: string, box: string, price: string, unit: "area" | "box") =>
    material(sqft, { waste, box, price }, unit, "feet");

  it("adds waste, rounds boxes up and prices what is bought", () => {
    expect(buy(280, "10", "22", "45", "box")).toEqual({
      ok: true,
      sqft: 308,
      boxes: 14,
      cost: 630,
    });
    expect(buy(100, "", "", "3.5", "area")).toMatchObject({ boxes: null, cost: 350 });
    expect(buy(100, "0", "30", "2", "area")).toMatchObject({ boxes: 4, cost: 240 });
    const metric = material(100, { waste: "", box: "2", price: "" }, "area", "metres");
    expect(metric).toMatchObject({ boxes: 5, cost: null });
  });

  it("names the wrong box", () => {
    expect(buy(100, "101", "", "", "area")).toMatchObject({ field: "waste" });
    expect(buy(100, "", "0", "", "area")).toMatchObject({ field: "box" });
    expect(buy(100, "", "", "x", "area")).toMatchObject({ field: "price" });
    expect(buy(100, "", "", "5", "box")).toMatchObject({ field: "box" });
  });
});

it("writes figures", () => {
  expect([1234.567, 280, 0.005].map(figure)).toEqual(["1,234.57", "280", "0.01"]);
});
