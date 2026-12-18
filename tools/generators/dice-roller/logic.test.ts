import { describe, expect, it } from "vitest";
import {
  chanceAtLeast,
  formatTerms,
  MAX_DICE,
  maxOf,
  odds,
  parseNotation,
  percent,
  roll,
  uniformBelow,
} from "./logic";

function seeded(seed: number) {
  let state = seed >>> 0 || 1;
  return () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return state >>> 0;
  };
}

const ok = (text: string) => {
  const parsed = parseNotation(text);
  if (!parsed.ok) throw new Error(parsed.error);
  return parsed;
};

/** Every ordered roll of `count` dice, for checking the dynamic programme by brute force. */
function bruteForce(count: number, sides: number, kept: (values: number[]) => number) {
  const totals = new Map<number, number>();
  const values = new Array<number>(count).fill(1);
  for (;;) {
    const total = kept(values);
    totals.set(total, (totals.get(total) ?? 0) + 1);
    let i = 0;
    while (i < count && values[i] === sides) values[i++] = 1;
    if (i === count) break;
    values[i] = (values[i] ?? 0) + 1;
  }
  return totals;
}

describe("parseNotation", () => {
  it("reads dice, numbers, keep, drop, explode and d%", () => {
    expect(ok("4d6kh3").text).toBe("4d6kh3");
    expect(ok(" 2D20KL1 + 5 ").text).toBe("2d20kl1 + 5");
    expect(ok("d%-10").text).toBe("1d100 - 10");
    expect(ok("4d6dl1").text).toBe("4d6kh3");
    expect(ok("5d10dh2").text).toBe("5d10kl3");
    expect(ok("3d6!").text).toBe("3d6!");
    expect(ok("-d4+2d8").text).toBe("-1d4 + 2d8");
  });

  it("explains what is wrong", () => {
    expect(parseNotation("")).toMatchObject({ ok: false });
    expect(parseNotation("2x6")).toMatchObject({
      ok: false,
      error: "“2x6” is not a die or a number.",
    });
    expect(parseNotation("3d1")).toMatchObject({ ok: false, error: "Dice have 2 to 1000 sides." });
    expect(parseNotation(`${MAX_DICE + 1}d6`)).toMatchObject({ ok: false });
    expect(parseNotation("60d6+60d6")).toMatchObject({ ok: false });
    expect(parseNotation("4d6kh5")).toMatchObject({ ok: false });
    expect(parseNotation("4d6dl4")).toMatchObject({ ok: false });
    expect(parseNotation("4d6kh3!")).toMatchObject({ ok: false });
  });

  it("writes terms back tidily", () => {
    expect(formatTerms(ok("1d20+1d4-1").terms)).toBe("1d20 + 1d4 - 1");
  });
});

describe("roll", () => {
  it("keeps every face in range and adds up what is kept", () => {
    const next = seeded(3);
    for (let i = 0; i < 2000; i += 1) {
      const result = roll(ok("4d6kh3+2"), next);
      const dice = result.terms[0]?.dice ?? [];
      expect(dice).toHaveLength(4);
      expect(dice.filter((d) => d.kept)).toHaveLength(3);
      for (const die of dice) expect(die.value).toBeGreaterThanOrEqual(1);
      for (const die of dice) expect(die.value).toBeLessThanOrEqual(6);
      const lowestDropped = Math.min(...dice.map((d) => d.value));
      expect(dice.find((d) => !d.kept)?.value).toBe(lowestDropped);
      expect(result.total).toBe(dice.filter((d) => d.kept).reduce((s, d) => s + d.value, 0) + 2);
    }
  });

  it("rolls each face equally often", () => {
    const next = seeded(11);
    const counts = new Array<number>(6).fill(0);
    for (let i = 0; i < 60_000; i += 1) {
      const face = roll(ok("d6"), next).total - 1;
      counts[face] = (counts[face] ?? 0) + 1;
    }
    for (const count of counts) expect(Math.abs(count / 60_000 - 1 / 6)).toBeLessThan(0.01);
    expect(
      uniformBelow(
        3,
        (() => {
          const v = [2 ** 32 - 1, 4];
          return () => v.shift() ?? 0;
        })(),
      ),
    ).toBe(1);
  });

  it("explodes on the highest face and always stops", () => {
    const always6 = () => 5; // uniformBelow(6) → 5 → face 6
    const result = roll(ok("1d6!"), always6);
    expect(result.terms[0]?.dice.length).toBe(101);
    expect(result.total).toBe(606);
  });
});

describe("odds", () => {
  it("gives the known odds of 3d6", () => {
    const result = odds(ok("3d6"));
    if (!result.ok) throw new Error(result.reason);
    const { distribution } = result;
    expect(distribution.min).toBe(3);
    expect(maxOf(distribution)).toBe(18);
    expect(distribution.probabilities[10 - 3]).toBeCloseTo(27 / 216, 12);
    expect(result.mean).toBeCloseTo(10.5, 12);
    expect(chanceAtLeast(distribution, 3)).toBeCloseTo(1, 12);
  });

  it("matches brute force for keep highest, keep lowest and drop", () => {
    const cases: [string, number, number, (v: number[]) => number][] = [
      [
        "4d6kh3",
        4,
        6,
        (v) =>
          [...v]
            .sort((a, b) => b - a)
            .slice(0, 3)
            .reduce((s, x) => s + x, 0),
      ],
      [
        "3d4kl2",
        3,
        4,
        (v) =>
          [...v]
            .sort((a, b) => a - b)
            .slice(0, 2)
            .reduce((s, x) => s + x, 0),
      ],
      [
        "5d3dh2",
        5,
        3,
        (v) =>
          [...v]
            .sort((a, b) => a - b)
            .slice(0, 3)
            .reduce((s, x) => s + x, 0),
      ],
    ];
    for (const [text, count, sides, kept] of cases) {
      const result = odds(ok(text));
      if (!result.ok) throw new Error(result.reason);
      const brute = bruteForce(count, sides, kept);
      const total = sides ** count;
      for (const [sum, n] of brute) {
        expect(
          result.distribution.probabilities[sum - result.distribution.min],
          `${text} ${sum}`,
        ).toBeCloseTo(n / total, 12);
      }
      expect(result.distribution.probabilities.reduce((s, p) => s + p, 0)).toBeCloseTo(1, 12);
    }
  });

  it("gives advantage on a d20 its known odds", () => {
    const result = odds(ok("2d20kh1"));
    if (!result.ok) throw new Error(result.reason);
    expect(result.distribution.probabilities.at(-1)).toBeCloseTo(39 / 400, 12);
    expect(result.mean).toBeCloseTo(13.825, 10);
  });

  it("subtracts and adds constants", () => {
    const result = odds(ok("1d4-1d4+10"));
    if (!result.ok) throw new Error(result.reason);
    expect(result.distribution.min).toBe(7);
    expect(maxOf(result.distribution)).toBe(13);
    expect(result.distribution.probabilities[3]).toBeCloseTo(4 / 16, 12);
  });

  it("works out 100d100 and refuses what would freeze the page or never ends", () => {
    const big = odds(ok("100d100"));
    expect(big.ok).toBe(true);
    if (big.ok) expect(big.mean).toBeCloseTo(5050, 6);
    expect(odds(ok("100d1000kh50"))).toMatchObject({ ok: false });
    expect(odds(ok("3d6!"))).toMatchObject({ ok: false });
  });

  it("writes chances as people read them", () => {
    expect(percent(27 / 216)).toBe("12.5%");
    expect(percent(0.093)).toBe("9.3%");
    expect(percent(0.0046)).toBe("0.46%");
    expect(percent(0.00001)).toBe("<0.01%");
    expect(percent(1)).toBe("100%");
    expect(percent(0)).toBe("0%");
  });
});
