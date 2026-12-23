import { describe, expect, it } from "vitest";
import { build, divide, type Input, plan, rupees, shortRupees, tableCsv } from "./logic";

const FORM: Input = {
  sector: "other",
  leaving: "normal",
  age: "30",
  exit: "60",
  corpus: "0",
  monthly: "5,000",
  rise: "0",
  rate: "9",
  share: "40",
  annuityRate: "6",
  inflation: "5",
};

function ok(part: Partial<Input> = {}) {
  const result = plan({ ...FORM, ...part });
  if (!result.ok) throw new Error(JSON.stringify(result));
  return result;
}

describe("the corpus", () => {
  it("equals the closed formula of a yearly return", () => {
    const step = 1.09 ** (1 / 12);
    const formula = (5000 * step * (step ** 360 - 1)) / (step - 1);
    expect(ok().corpus).toBeCloseTo(formula, 2);
    expect(rupees(ok().corpus)).toBe("₹85,71,903");
    expect(ok().paid).toBe(1_800_000);
    expect(ok().table).toHaveLength(30);
  });

  it("grows a starting amount by exactly the yearly return", () => {
    expect(build(100_000, 0, 0, 9, 59, 60)[0]?.corpus).toBeCloseTo(109_000, 6);
  });

  it("raises the contribution once a year", () => {
    const rows = build(0, 1000, 10, 0, 57, 60);
    expect(rows.map((row) => Math.round(row.paid))).toEqual([12_000, 25_200, 39_720]);
    expect(rows[2]?.corpus).toBeCloseTo(39_720, 6);
  });

  it("matches the figures on the page", () => {
    const result = ok();
    expect(rupees(result.split.lump)).toBe("₹51,43,142");
    expect(rupees(result.pension)).toBe("₹17,144");
    expect(rupees(result.pension * result.today)).toBe("₹3,967");
    expect(rupees(ok({ share: "20" }).split.lump)).toBe("₹68,57,523");
    expect(rupees(ok({ share: "20" }).pension)).toBe("₹8,572");
  });
});

describe("the exit rules, at each edge", () => {
  const least = (...of: Parameters<typeof divide>) => divide(...of).least;

  it("lets a small corpus go in full", () => {
    expect(least(800_000, "other", "normal", 0)).toBe(0);
    expect(least(800_000, "government", "normal", 0)).toBe(0);
    expect(least(500_000, "other", "early", 0)).toBe(0);
    expect(least(500_000, "government", "early", 0)).toBe(0);
    expect(least(1_200_000, "other", "late", 0)).toBe(0);
    expect(divide(800_000, "other", "normal", 25)).toMatchObject({ annuity: 200_000, rule: "all" });
  });

  it("asks for 20% or 40% above that, or leaves 6 lakh in hand if that is more", () => {
    expect(least(800_001, "other", "normal", 0)).toBeCloseTo(160_000.2, 4);
    expect(least(800_001, "government", "normal", 0)).toBeCloseTo(200_001, 4);
    expect(least(1_200_000, "other", "normal", 0)).toBeCloseTo(240_000, 4);
    expect(least(1_200_000, "government", "normal", 0)).toBeCloseTo(480_000, 4);
    expect(divide(1_200_000, "other", "normal", 0).rule).toBe("middle");
    expect(divide(1_200_001, "other", "normal", 0).rule).toBe("least");
    expect(least(2_000_000, "other", "normal", 0)).toBe(400_000);
    expect(least(2_000_000, "government", "normal", 0)).toBe(800_000);
  });

  it("asks for 80% of an early exit and 20% of a late joiner", () => {
    expect(least(500_001, "other", "early", 0)).toBeCloseTo(400_000.8, 4);
    expect(least(500_001, "government", "early", 0)).toBeCloseTo(400_000.8, 4);
    expect(least(1_200_001, "other", "late", 0)).toBeCloseTo(240_000.2, 4);
  });

  it("raises a share that is too low and keeps a higher one", () => {
    expect(divide(2_000_000, "government", "normal", 20)).toMatchObject({
      annuity: 800_000,
      lump: 1_200_000,
      raised: true,
    });
    expect(divide(2_000_000, "government", "normal", 40).raised).toBe(false);
    expect(divide(2_000_000, "other", "normal", 100).lump).toBe(0);
  });
});

describe("what it refuses", () => {
  const field = (part: Partial<Input>) => {
    const result = plan({ ...FORM, ...part });
    return result.ok ? null : result.field;
  };

  it("names the box", () => {
    expect(field({ age: "" })).toBe("age");
    expect(field({ age: "17" })).toBe("age");
    expect(field({ exit: "86" })).toBe("exit");
    expect(field({ exit: "30" })).toBe("exit");
    expect(field({ exit: "59.5" })).toBe("exit");
    expect(field({ monthly: "-1" })).toBe("monthly");
    expect(field({ monthly: "0" })).toBe("monthly");
    expect(field({ rise: "26" })).toBe("rise");
    expect(field({ rate: "21" })).toBe("rate");
    expect(field({ share: "101" })).toBe("share");
    expect(field({ exit: "85" })).toBeNull();
  });

  it("checks that the way out fits the person", () => {
    expect(field({ leaving: "early" })).toBe("leaving");
    expect(field({ leaving: "early", exit: "59" })).toBeNull();
    expect(field({ leaving: "early", sector: "government" })).toBeNull();
    expect(field({ leaving: "late" })).toBe("leaving");
    expect(field({ leaving: "late", age: "60", exit: "65" })).toBeNull();
    expect(field({ leaving: "late", age: "60", exit: "65", sector: "government" })).toBe("leaving");
  });
});

it("writes amounts and the table", () => {
  expect(shortRupees(99_000)).toBe("₹99,000");
  expect(shortRupees(9_999_999)).toBe("₹1.00 crore");
  expect(tableCsv(build(0, 1000, 0, 0, 59, 60))).toBe(
    "Age,Paid in from now (INR),Corpus (INR)\r\n60,12000.00,12000.00\r\n",
  );
});
