import { describe, expect, it } from "vitest";
import {
  addFlips,
  EMPTY_TALLY,
  flip,
  headsOdds,
  matchWinner,
  percent,
  roundsCsv,
  type Side,
  sideNames,
  streakOdds,
  unevenOdds,
  wholeNumber,
} from "./logic";

const H: Side = "heads";
const T: Side = "tails";

/** Every way n flips can fall, for checking the odds by brute force. */
const all = (n: number): Side[][] =>
  Array.from({ length: 2 ** n }, (_, bits) =>
    Array.from({ length: n }, (_, i) => ((bits >> i) & 1 ? H : T)),
  );

describe("flip", () => {
  it("splits the 32-bit range in two equal halves", () => {
    const values = [0, 2 ** 31 - 1, 2 ** 31, 2 ** 32 - 1];
    let at = 0;
    expect(flip(4, () => values[at++] ?? 0)).toEqual([T, T, H, H]);
  });
});

describe("addFlips", () => {
  it("counts sides and carries a run over to the next round", () => {
    const first = addFlips(EMPTY_TALLY, [T, H, H]);
    expect(first).toMatchObject({ heads: 2, tails: 1, longest: { side: H, length: 2 } });
    const second = addFlips(first, [H, T]);
    expect(second.longest).toEqual({ side: H, length: 3 });
    expect(second.current).toEqual({ side: T, length: 1 });
    expect(EMPTY_TALLY.heads).toBe(0);
  });
});

describe("matchWinner", () => {
  it("needs more than half of the match", () => {
    expect(matchWinner(addFlips(EMPTY_TALLY, [H, T]), 3)).toBeNull();
    expect(matchWinner(addFlips(EMPTY_TALLY, [H, T, H]), 3)).toBe(H);
    expect(matchWinner(addFlips(EMPTY_TALLY, [T, T, T]), 7)).toBeNull();
    expect(matchWinner(addFlips(EMPTY_TALLY, [T, T, T, T]), 7)).toBe(T);
  });
});

describe("the odds", () => {
  it("gives the known figures", () => {
    expect(headsOdds(10, 7).atLeast).toBe(176 / 1024);
    expect(headsOdds(10, 5).exactly).toBe(252 / 1024);
    expect(percent(headsOdds(10, 7).atLeast)).toBe("17.19%");
    // The chance of exactly 500 heads in 1,000 flips, 0.0252250181783608 (Stirling's series agrees).
    expect(headsOdds(1000, 500).exactly).toBeCloseTo(0.02522501817836, 13);
    expect(headsOdds(1000, 1000).exactly).toBeCloseTo(2 ** -1000, 300);
    expect(headsOdds(1000, 1000).exactly).toBeGreaterThan(0);
  });

  it("matches every possible sequence of up to 10 flips", () => {
    for (let n = 1; n <= 10; n += 1) {
      const tallies = all(n).map((flips) => addFlips(EMPTY_TALLY, flips));
      const share = (test: (t: (typeof tallies)[number]) => boolean) =>
        tallies.filter(test).length / tallies.length;
      for (let k = 0; k <= n; k += 1) {
        expect(headsOdds(n, k)).toEqual({
          exactly: share((t) => t.heads === k),
          atLeast: share((t) => t.heads >= k),
          atMost: share((t) => t.heads <= k),
        });
        expect(unevenOdds(n, k)).toBe(
          share((t) => Math.abs(t.heads - n / 2) >= Math.abs(k - n / 2)),
        );
        expect(streakOdds(n, k + 1)).toBe(share((t) => (t.longest?.length ?? 0) >= k + 1));
      }
    }
  });

  it("refuses to round a possible result to never or always", () => {
    expect(percent(headsOdds(100, 100).exactly)).toBe("less than 0.01%");
    expect(percent(headsOdds(100, 1).atLeast)).toBe("more than 99.99%");
    expect(percent(streakOdds(5, 6))).toBe("0%");
    expect(percent(streakOdds(5, 1))).toBe("100%");
  });
});

describe("names and files", () => {
  it("falls back and tells equal names apart", () => {
    expect(sideNames("  ", "")).toEqual({ heads: "Heads", tails: "Tails" });
    expect(sideNames(" Pizza  night ", "Curry")).toEqual({ heads: "Pizza night", tails: "Curry" });
    expect(sideNames("Me", "Me")).toEqual({ heads: "Me (1)", tails: "Me (2)" });
  });

  it("writes one CSV line per flip and quotes names", () => {
    const names = sideNames('A, "B"', "C");
    expect(roundsCsv([{ id: 1, flips: [H, T] }], names)).toBe(
      'Round,Flip,Result\r\n1,1,"A, ""B"""\r\n1,2,C\r\n',
    );
  });

  it("reads whole numbers only", () => {
    expect(wholeNumber("12", 1, 1000)).toBe(12);
    for (const text of ["", "0", "1001", "1.5", "-3", "1e2"])
      expect(wholeNumber(text, 1, 1000)).toBeNull();
  });
});
