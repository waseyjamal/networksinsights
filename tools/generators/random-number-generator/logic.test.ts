import { describe, expect, it } from "vitest";
import { draw, fromUnits, type Input, plan, toCsv, toUnits, uniformBelow } from "./logic";

function seeded(seed: number) {
  let state = seed >>> 0 || 1;
  return () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return state >>> 0;
  };
}

const form = (changes: Partial<Input> = {}): Input => ({
  min: "1",
  max: "100",
  count: "1",
  places: 0,
  multiple: "",
  exclude: "",
  unique: false,
  order: "drawn",
  ...changes,
});

const ok = (changes: Partial<Input>) => {
  const planned = plan(form(changes));
  if (!planned.ok) throw new Error(planned.error);
  return planned;
};

/** Every number that a form can draw: a draw without repeats of all of them, sorted. */
const everything = (changes: Partial<Input>) => {
  const { available } = ok(changes);
  const full = { ...changes, count: String(available), unique: true, order: "ascending" as const };
  return draw(ok(full), seeded(7)).numbers;
};

describe("units", () => {
  it("reads and writes decimals exactly", () => {
    expect(toUnits("0.1", 1)).toBe(1n);
    expect(toUnits("-2.50", 1)).toBe(-25n);
    expect(toUnits(".5", 2)).toBe(50n);
    expect(toUnits("+7", 0)).toBe(7n);
    for (const text of ["", ".", "-", "1.25x", "1e3", "1,000"]) expect(toUnits(text, 6)).toBeNull();
    expect(toUnits("1.5", 0)).toBeNull();
    expect(fromUnits(-5n, 2)).toBe("-0.05");
    expect(fromUnits(120n, 1)).toBe("12.0");
    expect(fromUnits(0n, 0)).toBe("0");
  });
});

describe("uniformBelow", () => {
  it("draws again in the uneven tail of the 64-bit range", () => {
    // 2^64 is 1 more than a multiple of 3, so only the very last value is refused.
    const words = [0xffffffff, 0xffffffff, 0, 5];
    let at = 0;
    expect(uniformBelow(3n, () => words[at++] ?? 0)).toBe(2n);
    expect(at).toBe(4);
  });

  it("gives every value its share", () => {
    const next = seeded(42);
    const counts = [0, 0, 0, 0, 0, 0];
    for (let i = 0; i < 12_000; i += 1) {
      const value = Number(uniformBelow(6n, next));
      counts[value] = (counts[value] ?? 0) + 1;
    }
    // Chi-square with 5 degrees of freedom: 20.5 is passed once in 1,000 fair tests; the seed is fixed.
    const chi = counts.reduce((sum, n) => sum + (n - 2000) ** 2 / 2000, 0);
    expect(chi).toBeLessThan(20.5);
  });
});

describe("what can be drawn", () => {
  it("includes both ends", () => {
    expect(everything({ min: "-2", max: "2" })).toEqual(["-2", "-1", "0", "1", "2"]);
    expect(everything({ min: "0.1", max: "0.4", places: 1 })).toEqual(["0.1", "0.2", "0.3", "0.4"]);
    expect(everything({ min: "5", max: "5" })).toEqual(["5"]);
  });

  it("keeps to multiples, also below zero", () => {
    expect(everything({ min: "-7", max: "11", multiple: "5" })).toEqual(["-5", "0", "5", "10"]);
    expect(everything({ min: "0", max: "1", places: 2, multiple: "0.25" })).toEqual([
      "0.00",
      "0.25",
      "0.50",
      "0.75",
      "1.00",
    ]);
  });

  it("leaves out numbers and overlapping ranges", () => {
    const exclude = "13, 4 to 6; 5 to 8\n99, 1, 2 to 1";
    expect(everything({ min: "1", max: "14", exclude })).toEqual([
      "3",
      "9",
      "10",
      "11",
      "12",
      "14",
    ]);
    expect(everything({ min: "0", max: "30", multiple: "10", exclude: "9 to 21" })).toEqual([
      "0",
      "30",
    ]);
  });
});

describe("draw", () => {
  it("never repeats without repeats, and sorts both ways", () => {
    const lottery = { max: "49", count: "6", unique: true };
    const up = draw(ok({ ...lottery, order: "ascending" }), seeded(3)).numbers.map(Number);
    const down = draw(ok({ ...lottery, order: "descending" }), seeded(3)).numbers.map(Number);
    const drawn = draw(ok(lottery), seeded(3)).numbers.map(Number);
    expect(new Set(up).size).toBe(6);
    expect(up).toEqual([...drawn].sort((a, b) => a - b));
    expect(down).toEqual([...up].reverse());
  });

  it("gives every order of three numbers its share", () => {
    const counts = new Map<string, number>();
    const next = seeded(11);
    const three = ok({ max: "3", count: "3", unique: true });
    for (let i = 0; i < 6000; i += 1) {
      const key = draw(three, next).numbers.join("");
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    expect(counts.size).toBe(6);
    const chi = [...counts.values()].reduce((sum, n) => sum + (n - 1000) ** 2 / 1000, 0);
    expect(chi).toBeLessThan(20.5);
  });

  it("adds up exactly", () => {
    const all = draw(
      ok({ min: "0.1", max: "0.4", places: 1, count: "4", unique: true }),
      seeded(1),
    );
    expect(all).toMatchObject({ sum: "1.0", average: "0.25", lowest: "0.1", highest: "0.4" });
    const below = draw(ok({ min: "-3", max: "-1", count: "3", unique: true }), seeded(1));
    expect(below).toMatchObject({ sum: "-6", average: "-2", lowest: "-3", highest: "-1" });
    const third = draw(ok({ min: "0", max: "1", count: "2", unique: true }), seeded(1));
    expect(third.average).toBe("0.5");
    const zero = draw(ok({ min: "0", max: "0" }), seeded(1));
    expect(zero.average).toBe("0");
    const hundred = draw(ok({ min: "100", max: "100" }), seeded(1));
    expect(hundred.average).toBe("100");
  });

  it("stays in the widest range", () => {
    const wide = ok({ min: "-1000000000000", max: "1000000000000", places: 6, count: "50" });
    expect(wide.available).toBe(2_000_000_000_000_000_001n);
    for (const text of draw(wide, seeded(5)).numbers)
      expect(Math.abs(Number(text))).toBeLessThanOrEqual(1e12);
  });
});

describe("refusals", () => {
  const refused = (changes: Partial<Input>) => {
    const planned = plan(form(changes));
    return planned.ok ? null : `${planned.field}: ${planned.error}`;
  };

  it("names the box and the reason", () => {
    expect(refused({ min: "" })).toBe("min: Lowest: enter a whole number.");
    expect(refused({ max: "1.255", places: 2 })).toBe(
      "max: Highest: enter a number with up to 2 decimal places.",
    );
    expect(refused({ max: "1000000000001" })).toMatch(/^max: Numbers go from/);
    expect(refused({ min: "10", max: "1" })).toMatch(/^max: The highest/);
    for (const count of ["0", "10001", "2.5", "-1", ""])
      expect(refused({ count })).toBe("count: Enter a whole number from 1 to 10,000.");
    expect(refused({ multiple: "0" })).toMatch(/^multiple: Enter a whole number above 0/);
    expect(refused({ min: "1", max: "4", multiple: "5" })).toBe(
      "multiple: No multiple of 5 lies in this range.",
    );
    expect(refused({ exclude: "4-7" })).toBe(
      "exclude: “4-7” is not a number or a range such as 20 to 29.",
    );
    expect(refused({ max: "3", exclude: "1 to 3" })).toMatch(/^exclude: Every number/);
    expect(refused({ max: "49", count: "50", unique: true })).toMatch(
      /^count: Only 49 different numbers fit these settings/,
    );
    expect(refused({ max: "1", count: "2", unique: true })).toMatch(/Only 1 different number fits/);
  });
});

it("writes the CSV", () => {
  expect(toCsv(["7", "-3"])).toBe("Position,Number\r\n1,7\r\n2,-3\r\n");
});
