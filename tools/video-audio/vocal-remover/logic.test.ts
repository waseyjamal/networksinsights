import { pcm16 } from "@networksinsights/tool-sdk/sound";
import { describe, expect, it } from "vitest";
import {
  checkFile,
  checkLength,
  decibels,
  energy,
  findVoice,
  formatTime,
  fourier,
  frameCount,
  isOutOfMemory,
  isPcm,
  isSilent,
  isSmallDevice,
  LIMITS,
  MESSAGES,
  type Networks,
  OVERLAP,
  outputName,
  pieceCount,
  planesOf,
  SPECTRUM,
  STRIDE,
  transform,
  voiceShare,
  without,
} from "./logic";

const RATE = SPECTRUM.sampleRate;

/** Steady noise, the same for the same seed. */
function noise(length: number, seed: number, level = 0.2): Float32Array {
  let state = seed;
  return Float32Array.from({ length }, () => {
    state = (Math.imul(state, 1103515245) + 12345) >>> 0;
    return ((state / 2 ** 32) * 2 - 1) * level;
  });
}
const sine = (hz: number, length: number, level = 0.4) =>
  Float32Array.from({ length }, (_, i) => Math.sin((2 * Math.PI * hz * i) / RATE) * level);
const add = (a: Float32Array, b: Float32Array) => a.map((value, i) => value + (b[i] ?? 0));

/** The largest difference between two stretches. */
function apart(a: Float32Array, b: Float32Array, from = 0, to = a.length): number {
  let most = 0;
  for (let i = from; i < to; i++) most = Math.max(most, Math.abs((a[i] ?? 0) - (b[i] ?? 0)));
  return most;
}

/** Stand-ins for Spleeter: the voice is a fixed share of every frequency `isVoice` picks. */
const fake =
  (isVoice: (bin: number, call: number) => number, calls: Float32Array[] = []): Networks =>
  async (loudness) => {
    const call = calls.length;
    calls.push(loudness.slice());
    const share = (i: number) => isVoice(i % SPECTRUM.bins, call);
    return {
      voice: loudness.map((_, i) => share(i)),
      music: loudness.map((_, i) => 1 - share(i)),
    };
  };

/** Runs findVoice and joins what it emits, checking that the stretches follow each other. */
async function voiceOf(left: Float32Array, right: Float32Array, networks: Networks) {
  const out = [new Float32Array(left.length), new Float32Array(left.length)] as const;
  let at = 0;
  const steps: [number, number][] = [];
  await findVoice(
    [left, right],
    networks,
    (voice, start) => {
      expect(start).toBe(at);
      out[0].set(voice[0], start);
      out[1].set(voice[1], start);
      at += voice[0].length;
    },
    (done, total) => {
      steps.push([done, total]);
    },
  );
  expect(at).toBe(left.length);
  return { left: out[0], right: out[1], steps };
}

describe("the files it takes", () => {
  const song = { name: "a.mp3", type: "audio/mpeg", size: 1000 };

  it("takes songs by type, or by extension when the browser gives no type", () => {
    expect(checkFile(song)).toBeUndefined();
    expect(checkFile({ ...song, type: "audio/flac", name: "a" })).toBeUndefined();
    expect(checkFile({ ...song, type: "", name: "A.MP3" })).toBeUndefined();
    expect(checkFile({ ...song, type: "", name: "a.txt" })).toBe(MESSAGES.notAudio);
    expect(checkFile({ ...song, type: "video/mp4" })).toBe(MESSAGES.notAudio);
  });

  it("takes exactly 100 MB and refuses one byte more", () => {
    expect(checkFile({ ...song, size: LIMITS.maxInputBytes })).toBeUndefined();
    expect(checkFile({ ...song, size: LIMITS.maxInputBytes + 1 })).toBe(
      "This file is larger than 100 MB.",
    );
  });

  it("takes exactly 10 minutes, and exactly 5 on a small device", () => {
    expect(checkLength(600)).toBeUndefined();
    expect(checkLength(600.001)).toBe(MESSAGES.tooLong);
    expect(checkLength(300, true)).toBeUndefined();
    expect(checkLength(300.001, true)).toBe(MESSAGES.tooLongHere);
    expect(checkLength(600.001, true)).toBe(MESSAGES.tooLong);
  });

  it("counts a phone or 4 GB as small, and a missing value as neither", () => {
    expect(isSmallDevice({ touchPrimary: true, deviceMemory: 8 })).toBe(true);
    expect(isSmallDevice({ touchPrimary: false, deviceMemory: 4 })).toBe(true);
    expect(isSmallDevice({ touchPrimary: false, deviceMemory: 8 })).toBe(false);
    expect(isSmallDevice({ touchPrimary: false })).toBe(false);
  });

  it("knows raw PCM, silence and running out of memory", () => {
    expect(isPcm("pcm-s16")).toBe(true);
    expect(isPcm("mp3")).toBe(false);
    expect(isPcm(null)).toBe(false);
    expect(isSilent([new Float32Array(100)])).toBe(true);
    expect(isSilent([new Float32Array(100), noise(100, 1)])).toBe(false);
    expect(isOutOfMemory(new RangeError("Array buffer allocation failed"))).toBe(true);
    expect(isOutOfMemory(new Error("std::bad_alloc"))).toBe(true);
    expect(isOutOfMemory(new Error("network"))).toBe(false);
  });
});

describe("the transform", () => {
  it("finds a tone at its own frequency, and comes back to the samples", () => {
    const tables = fourier();
    const n = SPECTRUM.size;
    const re = Float64Array.from({ length: n }, (_, i) => Math.cos((2 * Math.PI * 100 * i) / n));
    const im = new Float64Array(n);
    const before = re.slice();
    transform(tables, re, im, false);
    expect(re[100]).toBeCloseTo(n / 2, 6);
    expect(re[n - 100]).toBeCloseTo(n / 2, 6);
    expect(Math.abs(re[101] ?? 1)).toBeLessThan(1e-6);
    transform(tables, re, im, true);
    for (let i = 0; i < n; i += 97) expect((re[i] ?? 0) / n).toBeCloseTo(before[i] ?? 0, 9);
  });
});

describe("the pieces of a song", () => {
  it("covers every sample with four spectra", () => {
    expect(frameCount(0)).toBe(0);
    expect(frameCount(1)).toBe(4);
    expect(frameCount(1024)).toBe(4);
    expect(frameCount(1025)).toBe(5);
  });

  it("starts a new piece only when the last one is full", () => {
    expect(pieceCount(0)).toBe(0);
    expect(pieceCount(1)).toBe(1);
    expect(pieceCount(512)).toBe(1);
    expect(pieceCount(513)).toBe(2);
    expect(pieceCount(512 + STRIDE)).toBe(2);
    expect(pieceCount(513 + STRIDE)).toBe(3);
    expect(STRIDE + OVERLAP).toBe(SPECTRUM.frames);
  });
});

describe("the share that is voice", () => {
  it("is one energy over both, and a half in silence", () => {
    expect(voiceShare(1, 0)).toBeCloseTo(1, 9);
    expect(voiceShare(0, 1)).toBeCloseTo(0, 9);
    expect(voiceShare(3, 4)).toBeCloseTo(9 / 25, 9);
    expect(voiceShare(0, 0)).toBe(0.5);
  });
});

describe("findVoice", () => {
  // One join: 13 seconds are two pieces.
  const length = 13 * RATE;

  async function expectWholeSong(samples: number, pieces: number) {
    const left = noise(samples, 1);
    const right = noise(samples, 2);
    const voice = await voiceOf(
      left,
      right,
      fake(() => 1),
    );
    expect(voice.steps).toEqual(Array.from({ length: pieces }, (_, i) => [i + 1, pieces]));
    expect(apart(voice.left, left)).toBeLessThan(1e-5);
    expect(apart(voice.right, right)).toBeLessThan(1e-5);
  }

  it("gives the whole song back when everything is voice, across a join", async () => {
    await expectWholeSong(length, 2);
  });

  it("does so across two joins", { tags: ["slow"] }, async () => {
    await expectWholeSong(25 * RATE, 3);
  });

  it("splits by frequency, on each side alone, and the two parts add up to the song", async () => {
    const low = sine(300, length);
    const high = sine(6000, length, 0.2);
    // Voice only under 2,153 Hz (bin 200). The left has both tones, the right only the high one.
    const left = add(low, high);
    const voice = await voiceOf(
      left,
      high,
      fake((bin) => (bin < 200 ? 1 : 0)),
    );
    // The first and last spectra hold the song's sudden start and end.
    const [from, to] = [8192, length - 8192];
    expect(apart(voice.left, low, from, to)).toBeLessThan(2e-3);
    expect(apart(voice.right, new Float32Array(length), from, to)).toBeLessThan(2e-3);
    const music = without(left, voice.left, 0);
    expect(apart(music, high, from, to)).toBeLessThan(2e-3);
    expect(apart(add(music, voice.left), left)).toBeLessThan(1e-6);
  });

  it("gives the networks the loudness of each side, as Spleeter reads it", async () => {
    const calls: Float32Array[] = [];
    const bin = 100;
    const hz = (bin * RATE) / SPECTRUM.size;
    await voiceOf(
      sine(hz, RATE, 0.5),
      sine(hz, RATE, 0.25),
      fake(() => 0, calls),
    );
    const at = (side: number, row: number, k: number) =>
      calls[0]?.[(side * SPECTRUM.frames + row) * SPECTRUM.bins + k] ?? 0;
    // A Hann window adds up to half its size, and a tone is half on each side of zero.
    expect(at(0, 20, bin)).toBeCloseTo(0.5 * 1024, 0);
    expect(at(1, 20, bin)).toBeCloseTo(0.25 * 1024, 0);
    expect(at(0, 20, bin + 50)).toBeLessThan(0.01);
    // After the song ends the networks see silence.
    expect(at(0, 511, bin)).toBe(0);
  });

  it("fades from one piece to the next where they disagree", async () => {
    // The first piece hears only voice and the second only music.
    const tone = sine(440, Math.round(15 * RATE));
    const voice = await voiceOf(
      tone,
      tone,
      fake((_, call) => (call === 0 ? 1 : 0)),
    );
    const level = (second: number) => {
      const from = Math.round(second * RATE);
      return Math.max(...voice.left.subarray(from, from + 441));
    };
    const join = (STRIDE * SPECTRUM.hop) / RATE;
    expect(level(join - 1)).toBeCloseTo(0.4, 2);
    expect(level(join + 2.5)).toBeLessThan(0.001);
    // Halfway through the 1.5 seconds they share it is a half; no step from one to the next is big.
    expect(level(join + 0.7)).toBeGreaterThan(0.16);
    expect(level(join + 0.7)).toBeLessThan(0.24);
    for (let t = join - 0.2; t < join + 1.8; t += 0.05) {
      expect(Math.abs(level(t) - level(t + 0.05))).toBeLessThan(0.03);
    }
  });

  it("handles a song shorter than one spectrum, and one of a single sample", async () => {
    const short = noise(1000, 3);
    const voice = await voiceOf(
      short,
      short,
      fake(() => 1),
    );
    expect(apart(voice.left, short)).toBeLessThan(1e-5);
    const one = Float32Array.of(0.5);
    expect(
      (
        await voiceOf(
          one,
          one,
          fake(() => 1),
        )
      ).left[0],
    ).toBeCloseTo(0.5, 5);
  });

  it("takes the mean share above 11 kHz, which the networks do not see", async () => {
    const top = sine(15_000, 2 * RATE);
    const half = await voiceOf(
      top,
      top,
      fake((bin) => (bin < SPECTRUM.bins / 2 ? 1 : 0)),
    );
    const from = RATE;
    expect(Math.max(...half.left.subarray(from, from + 4410))).toBeCloseTo(0.2, 2);
  });
});

describe("how loud the voice is", () => {
  it("compares energies in dB, with a floor and no division by nothing", () => {
    expect(energy([Float32Array.of(1, 2), Float32Array.of(2)])).toBe(9);
    expect(decibels(1, 1)).toBe(0);
    expect(decibels(1, 100)).toBeCloseTo(-20, 9);
    expect(decibels(0, 1)).toBe(-120);
    expect(decibels(0, 0)).toBe(-120);
  });
});

describe("the files it writes", () => {
  it("reads its own WAV data back within one step of 16 bits", () => {
    const planes = [noise(500, 5), noise(500, 6)];
    const back = planesOf(pcm16(planes), 2);
    expect(back).toHaveLength(2);
    for (const [i, plane] of planes.entries()) {
      expect(apart(back[i] ?? new Float32Array(0), plane)).toBeLessThan(1 / 32767);
    }
  });

  it("names both files after the song", () => {
    expect(outputName("My Song.flac", "music", "mp3")).toBe("My Song-music.mp3");
    expect(outputName("a.b.mp3", "voice", "wav")).toBe("a.b-voice.wav");
    expect(outputName(".mp3", "voice", "m4a")).toBe("song-voice.m4a");
  });

  it("shows times as a player does", () => {
    expect(formatTime(0)).toBe("0:00");
    expect(formatTime(8.6)).toBe("0:09");
    expect(formatTime(59.7)).toBe("1:00");
    expect(formatTime(225)).toBe("3:45");
    expect(formatTime(600)).toBe("10:00");
  });
});
