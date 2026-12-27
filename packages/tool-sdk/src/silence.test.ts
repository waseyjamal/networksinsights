import { describe, expect, it } from "vitest";
import { createPeakMeter, spansToKeep } from "./silence";

const rules = { level: 0.1, minWindows: 3, keep: 0.01, window: 0.01, length: 0.2 };
const peaks = (text: string) => [...text].map((one) => (one === "#" ? 0.5 : 0));
const near = (spans: { start: number; end: number }[]) =>
  spans.map(({ start, end }) => [Math.round(start * 1000), Math.round(end * 1000)]);

describe("the peak meter", () => {
  it("gives the same peaks however the sound is cut up, with a shorter last window", () => {
    const sound = Float32Array.from({ length: 2345 }, (_, i) => Math.sin(i / 9) * (i / 2345));
    const whole = createPeakMeter(48_000);
    whole.add([sound]);
    const pieces = createPeakMeter(48_000);
    for (let at = 0; at < sound.length; at += 77) pieces.add([sound.subarray(at, at + 77)]);
    expect(whole.window).toBe(480);
    expect(whole.peaks()).toHaveLength(5);
    expect(pieces.peaks()).toEqual(whole.peaks());
  });

  it("listens to every channel", () => {
    const meter = createPeakMeter(1000);
    meter.add([new Float32Array(10), new Float32Array(10).fill(-0.7)]);
    expect(meter.peaks()[0]).toBeCloseTo(0.7, 5);
  });
});

describe("the parts to keep", () => {
  it("cuts long pauses and both ends, leaving a little at each side", () => {
    expect(near(spansToKeep(peaks("..##.....##..#......"), rules))).toEqual([
      [20, 50],
      [80, 140],
    ]);
  });

  it("keeps an edge before the first and after the last sound, inside the recording", () => {
    const edge = spansToKeep(peaks(".##................#"), { ...rules, edge: 0.05 });
    expect(near(edge)).toEqual([
      [0, 40],
      [180, 200],
    ]);
  });

  it("cuts nothing when the kept sides fill the pause, and keeps nothing of silence", () => {
    expect(spansToKeep(peaks("##...##"), { ...rules, keep: 0.015, length: 0.07 })).toHaveLength(1);
    expect(spansToKeep(peaks("....."), rules)).toEqual([]);
    expect(spansToKeep([], rules)).toEqual([]);
  });
});
