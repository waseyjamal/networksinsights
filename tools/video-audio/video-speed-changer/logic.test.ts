import { describe, expect, it } from "vitest";
import {
  AUDIO_RATE,
  checkFile,
  containerFor,
  createResampler,
  createStretcher,
  decodesWithoutWebCodecs,
  formatDuration,
  isSpeed,
  MESSAGES,
  newDuration,
  outputChannels,
  outputName,
  type Probe,
  type Processor,
  planar,
  processorFor,
  SPEEDS,
  soundPlan,
  speedLabel,
  speedText,
  toOutputChannels,
} from "./logic";

const RATE = AUDIO_RATE;

function tone(seconds: number, frequency: number, rate = RATE, amplitude = 0.5): Float32Array {
  const out = new Float32Array(Math.round(seconds * rate));
  for (let i = 0; i < out.length; i++) {
    out[i] = amplitude * Math.sin((2 * Math.PI * frequency * i) / rate);
  }
  return out;
}

/** Runs one channel or more through a processor in pieces of the given sizes, cycling. */
function run(processor: Processor, planes: Float32Array[], pieces: number[] = [1024]) {
  const outs: Float32Array[][] = [];
  let at = 0;
  let turn = 0;
  const length = planes[0]?.length ?? 0;
  while (at < length) {
    const size = pieces[turn % pieces.length] ?? 1024;
    turn++;
    outs.push(processor.push(planes.map((plane) => plane.subarray(at, at + size))));
    at += size;
  }
  outs.push(processor.flush());
  return planes.map((_, channel) => {
    const parts = outs.map((piece) => piece[channel] ?? new Float32Array(0));
    const total = new Float32Array(parts.reduce((sum, part) => sum + part.length, 0));
    let offset = 0;
    for (const part of parts) {
      total.set(part, offset);
      offset += part.length;
    }
    return total;
  });
}

/** The frequency of a steady tone, from its rising zero crossings between two points. */
function frequencyOf(samples: Float32Array, rate = RATE, from = 0.2, to = 0.8): number {
  const start = Math.floor(samples.length * from);
  const stop = Math.floor(samples.length * to);
  let first = -1;
  let last = -1;
  let crossings = 0;
  for (let i = start + 1; i < stop; i++) {
    if ((samples[i - 1] ?? 0) < 0 && (samples[i] ?? 0) >= 0) {
      if (first < 0) first = i;
      else crossings++;
      last = i;
    }
  }
  return (crossings * rate) / (last - first);
}

function rms(samples: Float32Array, from = 0.2, to = 0.8): number {
  const start = Math.floor(samples.length * from);
  const stop = Math.floor(samples.length * to);
  let sum = 0;
  for (let i = start; i < stop; i++) sum += (samples[i] ?? 0) ** 2;
  return Math.sqrt(sum / (stop - start));
}

describe("the speeds", () => {
  it("offers slow motion and faster speeds, never 1×", () => {
    expect(SPEEDS).toEqual([0.25, 0.5, 0.75, 1.25, 1.5, 2, 3, 4]);
    expect(isSpeed(2)).toBe(true);
    expect(isSpeed(1)).toBe(false);
    expect(speedText(0.25)).toBe("0.25×");
    expect(speedLabel(0.5)).toBe("0.5× (2 times slower, slow motion)");
    expect(speedLabel(0.75)).toBe("0.75× (slower, slow motion)");
    expect(speedLabel(3)).toBe("3× (3 times faster)");
    expect(speedLabel(1.5)).toBe("1.5× (faster)");
    expect(newDuration(10, 2)).toBe(5);
    expect(newDuration(10, 0.25)).toBe(40);
  });

  it("names the new file after the speed, in the same container", () => {
    expect(outputName("holiday.MOV", 2, "mov")).toBe("holiday-2x.mov");
    expect(outputName("clip.mp4", 0.25, "mp4")).toBe("clip-0.25x.mp4");
    expect(outputName(".webm", 1.5, "webm")).toBe("video-1.5x.webm");
  });

  it("checks the file and reads the container", () => {
    expect(checkFile({ name: "a.mp4", type: "", size: 10 })).toBeNull();
    expect(checkFile({ name: "a.txt", type: "text/plain", size: 10 })).toBe(MESSAGES.notVideo);
    expect(checkFile({ name: "a.mkv", type: "", size: 600 * 1024 * 1024 })).toBe(
      "This file is larger than 500 MB.",
    );
    expect(containerFor("WebM")).toBe("webm");
    expect(containerFor("Matroska")).toBe("mkv");
    expect(containerFor("QuickTime File Format")).toBe("mov");
    expect(containerFor("MP4")).toBe("mp4");
    expect(formatDuration(65)).toBe("1:05");
  });
});

describe("the sound plan", () => {
  const probe = (container: Probe["container"], audio = true): Probe => ({
    container,
    durationSeconds: 2,
    width: 320,
    height: 240,
    videoCodec: "avc",
    audio: audio ? { codec: "aac", config: null, sampleRate: 48_000, channels: 2 } : null,
  });

  it("prefers AAC in MP4, MOV and MKV, and uses Opus where AAC cannot be encoded", () => {
    const both = { decodeAudio: true, encode: ["aac", "opus"] as const };
    expect(soundPlan(probe("mp4"), { ...both, encode: [...both.encode] }, "keep")).toEqual({
      kind: "process",
      codec: "aac",
    });
    expect(soundPlan(probe("mov"), { decodeAudio: true, encode: ["opus"] }, "tape")).toEqual({
      kind: "process",
      codec: "opus",
    });
    expect(soundPlan(probe("webm"), { decodeAudio: true, encode: ["aac"] }, "keep")).toEqual({
      kind: "unavailable",
    });
  });

  it("says when the sound cannot be kept, and never needs a codec to remove it", () => {
    expect(soundPlan(probe("mp4"), { decodeAudio: false, encode: ["aac"] }, "keep")).toEqual({
      kind: "unavailable",
    });
    expect(soundPlan(probe("mp4"), { decodeAudio: false, encode: [] }, "remove")).toEqual({
      kind: "remove",
    });
    expect(soundPlan(probe("mp4", false), { decodeAudio: true, encode: [] }, "keep")).toEqual({
      kind: "none",
    });
  });

  it("knows the sound Mediabunny decodes without WebCodecs", () => {
    expect(decodesWithoutWebCodecs("pcm-s16")).toBe(true);
    expect(decodesWithoutWebCodecs("ulaw")).toBe(true);
    expect(decodesWithoutWebCodecs("aac")).toBe(false);
    expect(decodesWithoutWebCodecs(null)).toBe(false);
  });
});

describe("channels", () => {
  it("keeps mono, keeps stereo, and folds the centre of 5.1 into both sides", () => {
    expect(outputChannels(1)).toBe(1);
    expect(outputChannels(6)).toBe(2);
    const one = new Float32Array([0.5]);
    expect(toOutputChannels([one])).toEqual([one]);
    const [left, right] = toOutputChannels([
      new Float32Array([0]),
      new Float32Array([0]),
      new Float32Array([1]),
      new Float32Array([1]),
      new Float32Array([1]),
      new Float32Array([1]),
    ]);
    // Dialogue in the centre reaches both sides, without getting louder than it was.
    expect(left?.[0]).toBeCloseTo(Math.SQRT1_2 / (1 + Math.SQRT1_2), 6);
    expect(right?.[0]).toBeCloseTo(left?.[0] ?? 0, 6);
    expect(planar([new Float32Array([1, 2]), new Float32Array([3, 4])])).toEqual(
      new Float32Array([1, 2, 3, 4]),
    );
  });
});

describe("keeping the pitch (WSOLA)", () => {
  for (const speed of SPEEDS) {
    it(`at ${speedText(speed)}, lasts 1/${speed} as long, at the same pitch and loudness`, () => {
      const input = tone(2, 440);
      const [output] = run(createStretcher(speed, 1, RATE), [input]);
      expect(output?.length).toBe(Math.round(input.length / speed));
      const frequency = frequencyOf(output ?? new Float32Array(0));
      expect(Math.abs(frequency - 440)).toBeLessThan(440 * 0.01);
      expect(Math.abs(rms(output ?? new Float32Array(0)) - rms(input)) / rms(input)).toBeLessThan(
        0.05,
      );
    });
  }

  it("starts with the sound itself, not a fade or a gap", () => {
    const input = tone(1, 440);
    const [output] = run(createStretcher(2, 1, RATE), [input]);
    // The first 5 ms follow the input sample for sample.
    for (let i = 0; i < 240; i++) expect(output?.[i]).toBeCloseTo(input[i] ?? 0, 4);
  });

  it("gives the same sound whatever the size of the pieces", () => {
    const input = tone(1, 300);
    const [whole] = run(createStretcher(0.75, 1, RATE), [input], [input.length]);
    const [pieces] = run(createStretcher(0.75, 1, RATE), [input], [7, 1000, 333, 4096]);
    expect(pieces).toEqual(whole);
  });

  it("keeps the two channels of stereo together", () => {
    const left = tone(1, 440);
    const right = tone(1, 440, RATE, 0.25);
    const [outLeft, outRight] = run(createStretcher(1.5, 2, RATE), [left, right]);
    expect(outLeft?.length).toBe(outRight?.length);
    for (let i = 0; i < (outLeft?.length ?? 0); i += 97) {
      expect(outRight?.[i]).toBeCloseTo((outLeft?.[i] ?? 0) / 2, 5);
    }
  });

  it("keeps silence silent", () => {
    const [output] = run(createStretcher(0.5, 1, RATE), [new Float32Array(RATE)]);
    expect(output?.length).toBe(2 * RATE);
    expect(output?.every((value) => value === 0)).toBe(true);
  });
});

describe("changing the pitch (resampling)", () => {
  it("plays twice as fast an octave higher, and half as fast an octave lower", () => {
    const input = tone(2, 440);
    const [fast] = run(createResampler(2, 1), [input]);
    expect(fast?.length).toBe(input.length / 2);
    expect(Math.abs(frequencyOf(fast ?? new Float32Array(0)) - 880)).toBeLessThan(2);
    const [slow] = run(createResampler(0.5, 1), [input]);
    expect(slow?.length).toBe(input.length * 2);
    expect(Math.abs(frequencyOf(slow ?? new Float32Array(0)) - 220)).toBeLessThan(1);
    expect(Math.abs(rms(slow ?? new Float32Array(0)) - rms(input)) / rms(input)).toBeLessThan(0.01);
  });

  it("brings 44.1 kHz to 48 kHz without changing the pitch", () => {
    const input = tone(1, 1000, 44_100);
    const [output] = run(createResampler(44_100 / 48_000, 1), [input]);
    expect(output?.length).toBe(48_000);
    expect(Math.abs(frequencyOf(output ?? new Float32Array(0)) - 1000)).toBeLessThan(2);
  });

  it("removes a tone sped past the top of hearing instead of folding it back as noise", () => {
    // 10 kHz at 4× would be 40 kHz, above the 24 kHz a 48 kHz file can hold.
    const [output] = run(createResampler(4, 1), [tone(2, 10_000)]);
    expect(rms(output ?? new Float32Array(0))).toBeLessThan(0.001);
    // 4 kHz at 4× is 16 kHz, which a 48 kHz file holds: it stays.
    const [kept] = run(createResampler(4, 1), [tone(2, 4000)]);
    expect(rms(kept ?? new Float32Array(0))).toBeGreaterThan(0.3);
  });

  it("gives the same sound whatever the size of the pieces", () => {
    const input = tone(0.5, 700);
    const [whole] = run(createResampler(1.5, 1), [input], [input.length]);
    const [pieces] = run(createResampler(1.5, 1), [input], [5, 999, 2048]);
    expect(pieces?.length).toBe(whole?.length);
    for (let i = 0; i < (whole?.length ?? 0); i++)
      expect(pieces?.[i]).toBeCloseTo(whole?.[i] ?? 0, 6);
  });
});

describe("the processor for a choice", () => {
  it("ends at 48 kHz: 44.1 kHz kept in pitch at 2× lasts half as long at 48 kHz", () => {
    const input = tone(2, 440, 44_100);
    const [output] = run(processorFor("keep", 2, 44_100, 1), [input]);
    expect(Math.abs((output?.length ?? 0) - RATE)).toBeLessThanOrEqual(1);
    expect(Math.abs(frequencyOf(output ?? new Float32Array(0)) - 440)).toBeLessThan(4.4);
  });

  it("the tape choice at 0.5× from 44.1 kHz lasts twice as long an octave lower", () => {
    const input = tone(1, 440, 44_100);
    const [output] = run(processorFor("tape", 0.5, 44_100, 1), [input]);
    expect(Math.abs((output?.length ?? 0) - 2 * RATE)).toBeLessThanOrEqual(1);
    expect(Math.abs(frequencyOf(output ?? new Float32Array(0)) - 220)).toBeLessThan(1);
  });
});
