import { describe, expect, it } from "vitest";
import { matchAll, matchSequences } from "./diff";

/** The length of the longest common subsequence, by the plain table: the reference. */
function lcsLength(a: readonly number[], b: readonly number[]): number {
  let previous = new Array<number>(b.length + 1).fill(0);
  for (const item of a) {
    const row = new Array<number>(b.length + 1).fill(0);
    for (let j = 1; j <= b.length; j++)
      row[j] =
        item === b[j - 1]
          ? (previous[j - 1] ?? 0) + 1
          : Math.max(previous[j] ?? 0, row[j - 1] ?? 0);
    previous = row;
  }
  return previous[b.length] ?? 0;
}

/** A fixed sequence of numbers that look random (a linear congruential generator). */
function sequence(seed: number, length: number, kinds: number): number[] {
  let state = seed;
  return Array.from({ length }, () => {
    state = (state * 1_103_515_245 + 12_345) % 2_147_483_648;
    return Math.floor((state / 2_147_483_648) * kinds);
  });
}

describe("matching two sequences", () => {
  it("pairs equal items in order, as many as there can be", () => {
    for (let seed = 1; seed <= 60; seed++) {
      const a = sequence(seed, 5 + (seed % 30), 6);
      const b = sequence(seed + 1000, 5 + ((seed * 7) % 30), 6);
      const matched = matchAll(a, b);
      expect(matched.a.map((at) => a[at])).toEqual(matched.b.map((at) => b[at]));
      expect(matched.a).toEqual([...new Set(matched.a)].sort((x, y) => x - y));
      expect(matched.b).toEqual([...new Set(matched.b)].sort((x, y) => x - y));
      expect(matched.a.length, `seed ${seed}`).toBe(lcsLength(a, b));
    }
  });

  it("matches everything in equal sequences, and nothing in different ones", () => {
    expect(matchAll([1, 2, 3], [1, 2, 3])).toEqual({
      a: [0, 1, 2],
      b: [0, 1, 2],
      approximate: false,
    });
    expect(matchAll([1, 2], [3, 4]).a).toEqual([]);
    expect(matchAll([], [1]).a).toEqual([]);
  });

  it("pauses between steps, and says so when it stops at the work limit", () => {
    const a = sequence(1, 400, 40);
    const b = sequence(2, 400, 40);
    const steps = matchSequences(a, b, 50);
    let pauses = 0;
    let step = steps.next();
    for (; !step.done; step = steps.next()) pauses++;
    expect(pauses).toBeGreaterThan(5);
    expect(step.value).toEqual(matchAll(a, b));
    expect(matchAll(a, b, 100).approximate).toBe(true);
  });
});
