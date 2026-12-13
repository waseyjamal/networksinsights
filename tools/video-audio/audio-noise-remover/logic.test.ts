import { describe, expect, it } from "vitest";
import {
  checkFile,
  checkLength,
  checkStrength,
  denoise,
  type FrameDenoiser,
  formatSeconds,
  formatSize,
  LIMITS,
  MESSAGES,
  outputName,
  PROGRESS_FRAMES,
  RESAMPLE_CHUNK,
  RNNOISE,
  resample,
  resampledLength,
  sameChannels,
  voicePercent,
  wavBytes,
} from "./logic";

const sine = (hz: number, rate: number, seconds: number, amplitude = 0.5) =>
  Float32Array.from(
    { length: Math.round(rate * seconds) },
    (_, i) => Math.sin((2 * Math.PI * hz * i) / rate) * amplitude,
  );

/** The RMS level of a stretch, in dB below full scale. */
const levelDb = (samples: Float32Array, from: number, to: number) => {
  let sum = 0;
  for (let i = from; i < to; i++) sum += (samples[i] ?? 0) ** 2;
  return 10 * Math.log10(sum / (to - from));
};

/** A stand-in for RNNoise: gives back its input `delay` samples later, times `gain`. */
function delayLine(delay: number, gain = 1, voice = (_frame: number) => 0): FrameDenoiser {
  let held = new Float32Array(delay);
  let count = 0;
  return {
    processFrame(frame) {
      const all = new Float32Array(held.length + frame.length);
      all.set(held);
      all.set(frame, held.length);
      for (let i = 0; i < frame.length; i++) frame[i] = (all[i] ?? 0) * gain;
      held = all.slice(frame.length);
      return voice(count++);
    },
  };
}

describe("file rules", () => {
  it("takes the audio types and extensions it reads, and refuses others", () => {
    expect(checkFile({ name: "a.wav", type: "audio/wav", size: 10 })).toBeUndefined();
    expect(checkFile({ name: "a.m4a", type: "", size: 10 })).toBeUndefined();
    expect(checkFile({ name: "a.webm", type: "application/octet-stream", size: 10 })).toBe(
      undefined,
    );
    expect(checkFile({ name: "a.mp3", type: "audio/mpeg", size: 10 })).toBe(MESSAGES.notAudio);
    expect(checkFile({ name: "a.txt", type: "", size: 10 })).toBe(MESSAGES.notAudio);
  });

  it("takes exactly 100 MB and refuses one byte more", () => {
    const at = (size: number) => checkFile({ name: "a.wav", type: "audio/wav", size });
    expect(at(LIMITS.maxInputBytes)).toBeUndefined();
    expect(at(LIMITS.maxInputBytes + 1)).toBe("This file is larger than 100 MB.");
  });

  it("takes exactly 10 minutes and refuses a millisecond more", () => {
    expect(checkLength(600)).toBeUndefined();
    expect(checkLength(600.001)).toBe(MESSAGES.tooLong);
  });

  it("takes a whole strength from 10 to 100 %", () => {
    for (const ok of [10, 55, 100]) expect(checkStrength(ok)).toBeUndefined();
    for (const bad of [9, 101, 50.5, Number.NaN])
      expect(checkStrength(bad)).toBe(MESSAGES.strength);
  });
});

describe("resample", () => {
  it("copies the sound when the rate is already right", async () => {
    const plane = sine(440, 48_000, 0.1);
    const out = await resample(plane, 48_000, 48_000);
    expect(out).not.toBe(plane);
    expect(out).toEqual(plane);
  });

  it.each([
    [44_100, 1000],
    [24_000, 1000],
    [16_000, 3000],
    [8_000, 440],
    [96_000, 5000],
  ])("from %i Hz, a %i Hz tone comes out the same at 48 kHz", async (from, hz) => {
    const out = await resample(sine(hz, from, 0.5), from, 48_000);
    expect(out.length).toBe(resampledLength(Math.round(from * 0.5), from, 48_000));
    const ideal = sine(hz, 48_000, 0.5);
    let worst = 0;
    for (let i = 4800; i < out.length - 4800; i++)
      worst = Math.max(worst, Math.abs((out[i] ?? 0) - (ideal[i] ?? 0)));
    expect(worst).toBeLessThan(0.001);
  });

  it("removes what 48 kHz cannot hold, so it does not fold back", async () => {
    const out = await resample(sine(30_000, 96_000, 0.5), 96_000, 48_000);
    expect(levelDb(out, 2400, out.length - 2400)).toBeLessThan(-80);
  });

  it("pauses after every second of output, so the worker can hear Cancel", async () => {
    let chunks = 0;
    const out = await resample(sine(440, 24_000, 2.6), 24_000, 48_000, () => {
      chunks++;
    });
    expect(out.length).toBe(124_800);
    expect(chunks).toBe(Math.floor(124_800 / RESAMPLE_CHUNK));
  });
});

describe("sameChannels", () => {
  it("is true only for two identical channels", () => {
    const a = sine(440, 48_000, 0.01);
    expect(sameChannels([a, a.slice()])).toBe(true);
    const b = a.slice();
    b[5] = 0.123;
    expect(sameChannels([a, b])).toBe(false);
    expect(sameChannels([a])).toBe(false);
  });
});

describe("denoise", () => {
  it("takes out RNNoise's delay, so the output lines up with the input to the sample", async () => {
    const plane = sine(300, 48_000, 0.123, 0.4);
    const { samples, frames } = await denoise(plane, delayLine(RNNOISE.delay), 100);
    expect(samples.length).toBe(plane.length);
    expect(frames).toBe(Math.ceil(plane.length / RNNOISE.frameSize));
    for (let i = 0; i < plane.length; i++) expect(samples[i]).toBeCloseTo(plane[i] ?? 0, 6);
  });

  it("mixes the original back in below 100 %", async () => {
    const plane = sine(300, 48_000, 0.05, 0.4);
    const silent = delayLine(RNNOISE.delay, 0);
    const { samples } = await denoise(plane, silent, 30);
    for (let i = 0; i < plane.length; i++) expect(samples[i]).toBeCloseTo((plane[i] ?? 0) * 0.7, 6);
  });

  it("passes RNNoise the scale of 16-bit PCM and counts the frames it hears as voice", async () => {
    const seen: number[] = [];
    const denoiser: FrameDenoiser = {
      processFrame(frame) {
        seen.push(Math.max(...frame));
        return seen.length % 2 === 0 ? 0.9 : 0.1;
      },
    };
    const plane = new Float32Array(RNNOISE.frameSize * 10).fill(0.5);
    const result = await denoise(plane, denoiser, 100);
    expect(seen[0]).toBe(0.5 * RNNOISE.scale);
    expect(seen).toHaveLength(12);
    expect(result.voiceFrames).toBe(5);
    expect(voicePercent(result.voiceFrames, result.frames)).toBe(50);
  });

  it("reports progress every PROGRESS_FRAMES frames and once at the end", async () => {
    const calls: Array<[number, number]> = [];
    const plane = new Float32Array(RNNOISE.frameSize * (PROGRESS_FRAMES * 2 + 5));
    await denoise(plane, delayLine(RNNOISE.delay), 100, (done, total) => {
      calls.push([done, total]);
    });
    const total = PROGRESS_FRAMES * 2 + 5 + 2;
    expect(calls).toEqual([
      [PROGRESS_FRAMES, total],
      [PROGRESS_FRAMES * 2, total],
      [total, total],
    ]);
  });

  it("handles an empty recording", async () => {
    const result = await denoise(new Float32Array(0), delayLine(RNNOISE.delay), 100);
    expect(result.samples.length).toBe(0);
    expect(voicePercent(result.voiceFrames, result.frames)).toBe(0);
  });
});

describe("wavBytes", () => {
  it("writes a 16-bit WAV header, interleaves the channels and clips", () => {
    const bytes = wavBytes([Float32Array.of(0, 2), Float32Array.of(-2, 0.5)], 48_000);
    const view = new DataView(bytes.buffer);
    expect(new TextDecoder().decode(bytes.subarray(0, 4))).toBe("RIFF");
    expect(view.getUint16(22, true)).toBe(2);
    expect(view.getUint32(24, true)).toBe(48_000);
    expect(view.getUint32(40, true)).toBe(8);
    expect([0, 1, 2, 3].map((i) => view.getInt16(44 + i * 2, true))).toEqual([
      0, -32768, 32767, 16384,
    ]);
  });
});

describe("names and numbers", () => {
  it("names the cleaned file", () => {
    expect(outputName("talk.m4a", "wav")).toBe("talk-clean.wav");
    expect(outputName(".ogg", "ogg")).toBe("audio-clean.ogg");
  });

  it("formats seconds and sizes", () => {
    expect(formatSeconds(13.004)).toBe("13 s");
    expect(formatSize(100 * 1024 * 1024)).toBe("100 MB");
  });
});
