import { AUDIO_RATE } from "@networksinsights/tool-sdk/video";
import { describe, expect, it } from "vitest";
import {
  checkSettings,
  columnsOf,
  createPlacer,
  createSoundCutter,
  DEFAULTS,
  FADE,
  findCuts,
  keptParts,
  skipTo,
  suggestLevel,
  totalOf,
} from "./logic";

/** Peaks from stretches of [seconds, loudness]. */
const peaksOf = (...parts: [number, number][]) =>
  Float32Array.from(
    parts.flatMap(([seconds, level]) => Array(Math.round(seconds * 100)).fill(level)),
  );
const TALK = peaksOf([1, 0], [2, 0.5], [1.5, 0], [2, 0.5], [0.3, 0], [1, 0.5], [2, 0]);
const LENGTH = 9.8;
const settings = { threshold: -40, pause: 0.5, padding: 0.1 };
const round = (spans: { start: number; end: number }[] | null) =>
  spans?.map(({ start, end }) => [Math.round(start * 100) / 100, Math.round(end * 100) / 100]);

describe("finding the pauses", () => {
  it("cuts long pauses and both ends, with room at each side, and leaves short pauses", () => {
    expect(round(findCuts(TALK, LENGTH, settings))).toEqual([
      [0, 0.9],
      [3.1, 4.4],
      [7.9, 9.8],
    ]);
  });

  it("cuts more when shorter pauses count, and less with more room", () => {
    expect(findCuts(TALK, LENGTH, { ...settings, pause: 0.25 })).toHaveLength(4);
    expect(round(findCuts(TALK, LENGTH, { ...settings, padding: 0.5 }))?.[1]).toEqual([3.5, 4]);
    // The ends too are cut only when they are as long as the shortest pause.
    expect(round(findCuts(TALK, LENGTH, { ...settings, pause: 1.8 }))).toEqual([[7.9, 9.8]]);
    expect(findCuts(TALK, LENGTH, { ...settings, pause: 5 })).toEqual([]);
  });

  it("does not take the last pictures after the sound for a pause", () => {
    const sound = peaksOf([2, 0.5]);
    expect(findCuts(sound, 2.05, settings)).toEqual([]);
    expect(round(findCuts(sound, 4, settings))).toEqual([[2.1, 4]]);
  });

  it("knows a video that is silent from end to end", () => {
    expect(findCuts(peaksOf([3, 0.001]), 3, settings)).toBeNull();
  });

  it("suggests a level over a steady hum and under quiet words", () => {
    // A hum at -40 dB under speech at -6 dB: the hum must count as silence.
    const hum = suggestLevel(peaksOf([5, 0.01], [5, 0.5]));
    expect(hum).toBeGreaterThan(-40);
    expect(hum).toBeLessThan(-25);
    // Speech with nothing quiet in it: 20 dB under it, so nothing is cut.
    expect(suggestLevel(peaksOf([5, 0.3], [5, 0.5]))).toBe(-26);
    // Digital silence: never lower than -60 dB.
    const clean = suggestLevel(peaksOf([5, 0], [5, 0.05]));
    expect(clean).toBeGreaterThanOrEqual(-60);
    expect(clean).toBeLessThan(-40);
    expect(suggestLevel([])).toBe(DEFAULTS.threshold);
  });

  it("names a setting out of range", () => {
    expect(checkSettings(DEFAULTS)).toEqual({});
    expect(checkSettings({ threshold: -71, pause: 0.1, padding: Number.NaN })).toEqual({
      threshold: "Type a number from -70 to -10 dB.",
      pause: "Type a number from 0.2 to 10 seconds.",
      padding: "Type a number from 0 to 1 seconds.",
    });
  });
});

describe("the parts that stay", () => {
  const cuts = [
    { start: 0, end: 1 },
    { start: 3, end: 4 },
  ];
  it("are everything outside the cuts", () => {
    const parts = keptParts(cuts, 6);
    expect(parts).toEqual([
      { start: 1, end: 3 },
      { start: 4, end: 6 },
    ]);
    expect(totalOf(parts)).toBe(4);
    expect(keptParts([], 6)).toEqual([{ start: 0, end: 6 }]);
    expect(keptParts([{ start: 5, end: 6 }], 6)).toEqual([{ start: 0, end: 5 }]);
  });

  it("are what the preview plays", () => {
    expect(skipTo(cuts, 0)).toBe(1);
    expect(skipTo(cuts, 2)).toBeNull();
    expect(skipTo(cuts, 3.5)).toBe(4);
    // Right before the end of a cut a jump would land where it started from.
    expect(skipTo(cuts, 3.99)).toBeNull();
  });
});

describe("pictures and sound at their new times", () => {
  const keep = [
    { start: 0.51, end: 1.013 },
    { start: 2.2, end: 2.21 },
    { start: 3.337, end: 5 },
  ];

  it("places every picture without a gap, in order, for the whole new length", () => {
    const place = createPlacer(keep);
    const placed = Array.from({ length: 150 }, (_, i) => place(i / 30, (i + 1) / 30)).flat();
    let at = 0;
    for (const one of placed) {
      // A sliver under 4 ms may be left to the picture before it.
      expect(one.at - at).toBeGreaterThan(-1e-9);
      expect(one.at - at).toBeLessThan(0.0041);
      at = one.at + one.duration;
    }
    expect(at).toBeCloseTo(totalOf(keep), 6);
  });

  it("shows a long picture on both sides of a cut inside it", () => {
    const place = createPlacer(keep);
    expect(place(0, 10).map(({ at }) => Math.round(at * 1000))).toEqual([0, 503, 513]);
    expect(createPlacer(keep)(1.1, 2)).toEqual([]);
  });

  it("cuts the sound to the same length as the pictures, however it arrives", () => {
    const many = Array.from({ length: 200 }, (_, i) => ({
      start: i * 0.05 + 0.00001 * i,
      end: i * 0.05 + 0.0300137,
    }));
    for (const size of [480, 1024, 100_000]) {
      const cut = createSoundCutter(many);
      let made = 0;
      for (let at = 0; at < 11 * AUDIO_RATE; at += size) {
        const piece = new Float32Array(size).fill(0.5);
        for (const [left] of cut(piece, piece)) made += left.length;
      }
      expect(Math.abs(made - totalOf(many) * AUDIO_RATE)).toBeLessThan(2);
    }
  });

  it("keeps the right samples and fades them at a cut, not at the ends of the video", () => {
    const ramp = Float32Array.from({ length: AUDIO_RATE }, (_, i) => i);
    const run = (size: number) => {
      const cut = createSoundCutter([
        { start: 0, end: 0.25 },
        { start: 0.5, end: 1 },
      ]);
      const out: number[] = [];
      for (let at = 0; at < ramp.length; at += size) {
        const piece = ramp.subarray(at, at + size);
        for (const [left, right] of cut(piece, piece)) {
          expect(right).toEqual(left);
          out.push(...left);
        }
      }
      return out;
    };
    const whole = run(AUDIO_RATE);
    expect(whole).toHaveLength(0.75 * AUDIO_RATE);
    expect(whole[1]).toBe(1);
    expect(whole[6000]).toBe(6000);
    const first = 0.25 * AUDIO_RATE;
    expect(whole[first - FADE - 1]).toBe(first - FADE - 1);
    expect(whole[first - 1]).toBe(0);
    expect(whole[first]).toBe(0);
    expect(whole[first + FADE]).toBe(24_000 + FADE);
    expect(whole.at(-1)).toBe(AUDIO_RATE - 1);
    expect(run(441)).toEqual(whole);
  });

  it("draws the loudest of each column", () => {
    expect(columnsOf([0.1, 0.9, 0.2, 0.3], 2)).toEqual([0.9, 0.3]);
    expect(columnsOf([0.5], 3)).toEqual([0.5, 0.5, 0.5]);
  });
});
