import { describe, expect, it } from "vitest";
import {
  easeOut,
  entriesText,
  landingRotation,
  MAX_ENTRIES,
  MAX_LABEL,
  normalize,
  parseEntries,
  pickIndex,
  readFragment,
  shareFragment,
  shuffled,
  sliceAt,
  sliceLabel,
  slicesOf,
  uniformBelow,
  withoutEntry,
} from "./logic";

/** A repeatable stand-in for crypto.getRandomValues: xorshift32. */
function seeded(seed: number) {
  let state = seed >>> 0 || 1;
  return () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return state >>> 0;
  };
}

describe("parseEntries", () => {
  it("reads one entry per line, skips blanks and reads weights", () => {
    const { entries, notes } = parseEntries("Asha\n\n  Ben ×3 \nChen x2\nDara *4\nMax 2x\n");
    expect(entries).toEqual([
      { label: "Asha", weight: 1 },
      { label: "Ben", weight: 3 },
      { label: "Chen", weight: 2 },
      { label: "Dara", weight: 4 },
      { label: "Max 2x", weight: 1 },
    ]);
    expect(notes).toEqual([]);
  });

  it("caps weights, shortens long labels and says how many lines it left out", () => {
    const long = "é".repeat(MAX_LABEL + 5);
    const lines = [
      `${long}`,
      "Big ×999",
      ...Array.from({ length: MAX_ENTRIES + 2 }, (_, i) => `n${i}`),
    ];
    const { entries, notes } = parseEntries(lines.join("\n"));
    expect(entries).toHaveLength(MAX_ENTRIES);
    expect([...(entries[0]?.label ?? "")]).toHaveLength(MAX_LABEL);
    expect(entries[1]).toEqual({ label: "Big", weight: 100 });
    expect(notes[0]).toContain("the last 4 lines were left out");
    expect(notes[1]).toContain("1 long entry was shortened");
  });

  it("writes the entries back as text that reads the same", () => {
    const text = "Asha\nBen ×3";
    expect(entriesText(parseEntries(text).entries)).toBe(text);
  });
});

describe("slices", () => {
  it("sizes slices by weight and covers the whole wheel", () => {
    const slices = slicesOf([
      { label: "a", weight: 1 },
      { label: "b", weight: 3 },
    ]);
    expect(slices.map((s) => [s.start, s.end])).toEqual([
      [0, 90],
      [90, 360],
    ]);
  });

  it("finds the slice under the pointer for any rotation", () => {
    const slices = slicesOf([
      { label: "a", weight: 1 },
      { label: "b", weight: 1 },
      { label: "c", weight: 1 },
      { label: "d", weight: 1 },
    ]);
    // Turning clockwise by 10° brings the point at 350° (slice d) under the pointer.
    expect(sliceAt(slices, 10)?.label).toBe("d");
    expect(sliceAt(slices, 0)?.label).toBe("a");
    expect(sliceAt(slices, 360 * 3 + 100)?.label).toBe("c");
    expect(sliceAt(slices, -100)?.label).toBe("b");
  });
});

describe("fair picks", () => {
  it("draws again on the short tail, so every value is equally likely", () => {
    // bound 3: limit is 2^32 - 1, so 2^32 - 1 must be drawn again.
    const values = [2 ** 32 - 1, 5];
    expect(uniformBelow(3, () => values.shift() ?? 0)).toBe(2);
    expect(() => uniformBelow(0, () => 0)).toThrow(RangeError);
  });

  it("picks each entry about as often as its weight", () => {
    const entries = [
      { label: "a", weight: 1 },
      { label: "b", weight: 2 },
      { label: "c", weight: 7 },
    ];
    const next = seeded(42);
    const counts = [0, 0, 0];
    const runs = 100_000;
    for (let i = 0; i < runs; i += 1) {
      const i = pickIndex(entries, next);
      counts[i] = (counts[i] ?? 0) + 1;
    }
    const expected = [0.1, 0.2, 0.7];
    counts.forEach((count, i) => {
      expect(Math.abs(count / runs - (expected[i] ?? 0))).toBeLessThan(0.01);
    });
  });

  it("refuses an empty wheel", () => {
    expect(() => pickIndex([], () => 0)).toThrow("no entries");
  });

  it("shuffles uniformly and keeps every entry", () => {
    const entries = ["a", "b", "c"].map((label) => ({ label, weight: 1 }));
    const next = seeded(7);
    const firsts = new Map<string, number>();
    for (let i = 0; i < 30_000; i += 1) {
      const order = shuffled(entries, next);
      expect(order.map((e) => e.label).sort()).toEqual(["a", "b", "c"]);
      const first = order[0]?.label ?? "";
      firsts.set(first, (firsts.get(first) ?? 0) + 1);
    }
    for (const count of firsts.values())
      expect(Math.abs(count / 30_000 - 1 / 3)).toBeLessThan(0.015);
  });
});

describe("the spin lands on the pick", () => {
  it("always ends inside the winning slice, away from its edges, after whole turns", () => {
    const entries = parseEntries("a\nb ×3\nc\nd ×5\ne").entries;
    const slices = slicesOf(entries);
    let rotation = 0;
    const next = seeded(99);
    for (let i = 0; i < 2000; i += 1) {
      const index = pickIndex(entries, next);
      const slice = slices[index];
      if (!slice) throw new Error("no slice");
      const end = landingRotation(rotation, slice, next() / 2 ** 32);
      expect(end - rotation).toBeGreaterThanOrEqual(6 * 360);
      expect(end - rotation).toBeLessThan(7 * 360);
      expect(sliceAt(slices, end)?.index).toBe(index);
      const point = normalize(-end);
      expect(point - slice.start).toBeGreaterThan(0.1);
      expect(slice.end - point).toBeGreaterThan(0.1);
      rotation = end;
    }
  });

  it("eases out from 0 to 1", () => {
    expect(easeOut(0)).toBe(0);
    expect(easeOut(1)).toBe(1);
    expect(easeOut(0.5)).toBeGreaterThan(0.9);
    expect(easeOut(2)).toBe(1);
  });
});

describe("editing and sharing", () => {
  it("removes one entry", () => {
    const entries = parseEntries("a\nb\nc").entries;
    expect(withoutEntry(entries, 1).map((e) => e.label)).toEqual(["a", "c"]);
  });

  it("carries the entries in the link fragment and reads them back", () => {
    const entries = parseEntries("Asha ×2\nBen & Co\nचेन").entries;
    const fragment = shareFragment(entries);
    expect(fragment?.startsWith("#entries=")).toBe(true);
    expect(readFragment(fragment ?? "")).toBe("Asha ×2\nBen & Co\nचेन");
    expect(readFragment("#other")).toBeNull();
    expect(readFragment("#entries=%E0%A4")).toBeNull();
  });

  it("gives no link for a wheel too long to share", () => {
    const entries = Array.from({ length: 500 }, (_, i) => ({
      label: `entry number ${i}`,
      weight: 1,
    }));
    expect(shareFragment(entries)).toBeNull();
  });

  it("shortens slice labels to fit and hides them on hairline slices", () => {
    expect(sliceLabel("Asha", 60, 6)).toBe("Asha");
    expect(sliceLabel("A very long name indeed for a slice", 60, 6)).toHaveLength(24);
    expect(sliceLabel("Asha", 3, 200)).toBe("");
  });
});
