import { describe, expect, it } from "vitest";
import { pcm16, resample, sameChannels, wavBytes, wavHeader } from "./sound";

// The resampler and wavBytes are also held by the tests of Audio Noise Remover, which they come from.

describe("16-bit WAV files", () => {
  it("writes a header that counts the data behind it", () => {
    const view = new DataView(wavHeader(1000, 2, 44_100).buffer);
    expect(view.getUint32(4, true)).toBe(36 + 4000);
    expect(view.getUint16(22, true)).toBe(2);
    expect(view.getUint32(24, true)).toBe(44_100);
    expect(view.getUint32(28, true)).toBe(176_400);
    expect(view.getUint32(40, true)).toBe(4000);
  });

  it("interleaves the planes and cuts off at full scale", () => {
    const view = new DataView(pcm16([Float32Array.of(0, 2), Float32Array.of(-1, -2)]).buffer);
    expect([0, 2, 4, 6].map((at) => view.getInt16(at, true))).toEqual([0, -32768, 32767, -32768]);
  });

  it("gives the same file in one piece or in two", () => {
    const planes = [Float32Array.of(0.1, 0.2, 0.3), Float32Array.of(0.4, 0.5, 0.6)];
    const part = (from: number, to: number) => pcm16(planes.map((plane) => plane.slice(from, to)));
    const joined = [...wavHeader(3, 2, 8000), ...part(0, 1), ...part(1, 3)];
    expect([...wavBytes(planes, 8000)]).toEqual(joined);
  });
});

describe("the sound itself", () => {
  it("knows two equal channels, and keeps a rate that is already right", async () => {
    const plane = Float32Array.of(0.1, -0.2);
    expect(sameChannels([plane, plane.slice()])).toBe(true);
    expect(sameChannels([plane, Float32Array.of(0.1, 0.2)])).toBe(false);
    expect(await resample(plane, 44_100, 44_100)).toEqual(plane);
  });
});
