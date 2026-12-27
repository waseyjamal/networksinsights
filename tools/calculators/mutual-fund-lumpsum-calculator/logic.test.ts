import { describe, expect, it } from "vitest";
import {
  earned,
  type GrowInput,
  grow,
  growthCsv,
  inLakhs,
  parseNumber,
  percent,
  reach,
  rupees,
} from "./logic";

const GROW: GrowInput = { amount: "1,00,000", rate: "12", years: "10", inflation: "6", cost: "" };

function ok<T extends { ok: boolean }>(result: T): Extract<T, { ok: true }> {
  if (!result.ok) throw new Error(JSON.stringify(result));
  return result as Extract<T, { ok: true }>;
}

describe("grow", () => {
  it("compounds once a year, as the page's example", () => {
    const result = ok(grow(GROW));
    let value = 100_000;
    for (let year = 0; year < 10; year += 1) value += value * 0.12;
    expect(result.value).toBeCloseTo(value, 4);
    expect(rupees(result.value)).toBe("₹3,10,585");
    expect(rupees(result.real ?? 0)).toBe("₹1,73,429");
    expect(result.table).toHaveLength(10);
    expect(result.scenarios.map((row) => row.rate)).toEqual([6, 9, 12, 15]);
    expect(rupees(result.scenarios[1]?.value ?? 0)).toBe("₹2,36,736");
  });

  it("takes a yearly cost off the whole value", () => {
    const result = ok(grow({ ...GROW, inflation: "", cost: "1" }));
    let value = 100_000;
    for (let year = 0; year < 10; year += 1) value = value * 1.12 * 0.99;
    expect(result.value).toBeCloseTo(value, 4);
    expect(result.costTaken).toBeCloseTo(100_000 * 1.12 ** 10 - value, 4);
    expect(result.real).toBeNull();
  });

  it("handles a loss and a zero return", () => {
    expect(ok(grow({ ...GROW, rate: "-10", years: "1" })).gain).toBeCloseTo(-10_000, 6);
    expect(ok(grow({ ...GROW, rate: "0" })).gain).toBe(0);
    expect(ok(grow({ ...GROW, rate: "-50" })).scenarios.map((row) => row.rate)).toEqual([-50, -47]);
  });

  it("names the box that is wrong", () => {
    const field = (part: Partial<GrowInput>) => {
      const result = grow({ ...GROW, ...part });
      return result.ok ? null : result.field;
    };
    expect(field({ amount: "" })).toBe("amount");
    expect(field({ amount: "0" })).toBe("amount");
    expect(field({ amount: "1000000001" })).toBe("amount");
    expect(field({ rate: "30.1" })).toBe("rate");
    expect(field({ rate: "-51" })).toBe("rate");
    expect(field({ years: "2.5" })).toBe("years");
    expect(field({ years: "51" })).toBe("years");
    expect(field({ inflation: "21" })).toBe("inflation");
    expect(field({ cost: "6" })).toBe("cost");
    expect(field({ amount: "100,00,00,000", rate: "30", years: "50" })).toBeNull();
  });

  it("writes the table as CSV, with today's money only when asked", () => {
    const short = { ...GROW, years: "1" };
    expect(growthCsv(ok(grow(short)).table)).toBe(
      "Year,Value (INR),Gain (INR),In today's money (INR)\r\n1,112000.00,12000.00,105660.38\r\n",
    );
    expect(growthCsv(ok(grow({ ...short, inflation: "" })).table)).toBe(
      "Year,Value (INR),Gain (INR)\r\n1,112000.00,12000.00\r\n",
    );
  });
});

describe("reach", () => {
  const goal = { goal: "10,00,000", rate: "10", years: "15", inflation: "" };

  it("finds the amount that grows to the goal", () => {
    const result = ok(reach(goal));
    expect(rupees(result.needed)).toBe("₹2,39,392");
    expect(result.needed * 1.1 ** 15).toBeCloseTo(1_000_000, 4);
    expect(result.waits.map((row) => row.years)).toEqual([10, 15, 20, 25]);
  });

  it("raises the goal by inflation", () => {
    const result = ok(reach({ ...goal, inflation: "6" }));
    expect(result.future).toBeCloseTo(1_000_000 * 1.06 ** 15, 4);
    expect(result.needed * 1.1 ** 15).toBeCloseTo(result.future, 4);
  });

  it("keeps the other periods within the limits", () => {
    expect(ok(reach({ ...goal, years: "1" })).waits.map((row) => row.years)).toEqual([1, 6, 11]);
    expect(ok(reach({ ...goal, years: "50" })).waits.map((row) => row.years)).toEqual([45, 50]);
  });
});

describe("earned", () => {
  const past = { start: "100000", end: "180000", years: "5", months: "0" };

  it("is the return that leads from the start to the end", () => {
    const result = ok(earned(past));
    expect(percent(result.cagr)).toBe("12.47%");
    expect(100_000 * (1 + result.cagr / 100) ** 5).toBeCloseTo(180_000, 4);
    expect(percent(result.total)).toBe("80.00%");
  });

  it("counts months and marks less than a year", () => {
    const half = ok(earned({ ...past, end: "110000", years: "0", months: "6" }));
    expect(percent(half.cagr)).toBe("21.00%");
    expect(half.short).toBe(true);
    expect(percent(ok(earned({ ...past, end: "50000", years: "1" })).cagr)).toBe("−50.00%");
  });

  it("needs some time", () => {
    expect(earned({ ...past, years: "0" })).toMatchObject({ ok: false, field: "months" });
    expect(earned({ ...past, months: "12" })).toMatchObject({ ok: false, field: "months" });
  });
});

it("reads and writes numbers as people in India do", () => {
  expect(parseNumber("₹1,00,000")).toBe(100_000);
  expect(parseNumber("100,000.5")).toBe(100_000.5);
  expect(parseNumber("1,0")).toBeNull();
  expect(parseNumber("12e3")).toBeNull();
  expect(rupees(-0.2)).toBe("₹0");
  expect(inLakhs(99_000)).toBe("");
  expect(inLakhs(310_585)).toBe("3.11 lakh");
  expect(inLakhs(9_999_999)).toBe("1.00 crore");
  expect(percent(-0.001)).toBe("0.00%");
});
