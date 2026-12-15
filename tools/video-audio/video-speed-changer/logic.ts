// Pure logic of "Video Speed Changer": the speeds, the file rules, what can be done with the
// sound, and the two sound processors, with no DOM, no network and no top-level statements
// (docs/tool-contract.md). worker.ts copies the encoded picture packets with their times divided
// by the speed (ADR 0061), so the picture is never decoded or re-encoded; the sound is decoded,
// processed here and encoded again.
//
// Two processors, both streaming, so an hour of sound never sits in memory at once:
// - createStretcher: WSOLA (waveform similarity overlap-add) time stretching. The sound gets
//   faster or slower while its pitch stays the same, as video editors do by default.
// - createResampler: a windowed-sinc resampler. Reading the sound faster also raises its pitch,
//   like a tape played fast; it also brings any sample rate to the 48 kHz the encoders take.

export const LIMITS = {
  /** 500 MB per file. The new file is built in memory. */
  maxInputBytes: 500 * 1024 * 1024,
  maxFiles: 1,
} as const;

/** The speeds offered: below 1 is slow motion, above 1 is faster. */
export const SPEEDS = [0.25, 0.5, 0.75, 1.25, 1.5, 2, 3, 4] as const;
export type Speed = (typeof SPEEDS)[number];
export const DEFAULT_SPEED: Speed = 2;

/** What happens to the sound. Keeping the pitch is the default, as in video editors. */
export const SOUNDS = ["keep", "tape", "remove"] as const;
export type Sound = (typeof SOUNDS)[number];

export const SOUND_LABELS: Record<Sound, string> = {
  keep: "Keep the pitch, so voices sound natural",
  tape: "Change the pitch with the speed, like a tape",
  remove: "Remove the sound",
};

/** Kept for the manifest's input schema. */
export interface Input {
  speed: Speed;
  sound: Sound;
}

/** The new file is written in the same kind of container as the original. */
export const CONTAINERS = {
  mp4: { extension: "mp4", mime: "video/mp4", label: "MP4", audio: ["aac", "opus"] },
  mov: { extension: "mov", mime: "video/quicktime", label: "MOV", audio: ["aac", "opus"] },
  webm: { extension: "webm", mime: "video/webm", label: "WebM", audio: ["opus"] },
  mkv: { extension: "mkv", mime: "video/x-matroska", label: "MKV", audio: ["aac", "opus"] },
} as const satisfies Record<
  string,
  { extension: string; mime: string; label: string; audio: readonly AudioCodecName[] }
>;

export type Container = keyof typeof CONTAINERS;

/** The sound codecs the tool encodes, in the order it prefers them. */
export type AudioCodecName = "aac" | "opus";

/** The WebCodecs codec string the page asks the browser about for each. */
export const ENCODER_CODECS: Record<AudioCodecName, string> = { aac: "mp4a.40.2", opus: "opus" };

export const AUDIO_CODEC_LABELS: Record<AudioCodecName, string> = { aac: "AAC", opus: "Opus" };

/** Processed sound is written at 48 kHz, which every AAC and Opus encoder takes. */
export const AUDIO_RATE = 48_000;
export const AUDIO_BITRATE = 160_000;

/** A decoder config as plain data that survives postMessage. */
export interface DecoderConfigLike {
  codec: string;
  description?: unknown;
  sampleRate?: number;
  numberOfChannels?: number;
}

export interface AudioFacts {
  codec: string | null;
  config: DecoderConfigLike | null;
  sampleRate: number;
  channels: number;
}

export interface Probe {
  container: Container;
  durationSeconds: number;
  width: number;
  height: number;
  /** Mediabunny's name of the picture codec, or null when it does not know it. */
  videoCodec: string | null;
  audio: AudioFacts | null;
}

/** What the browser can do with this file's sound, asked by the page with WebCodecs. */
export interface Support {
  decodeAudio: boolean;
  /** The codecs it can encode at 48 kHz with the output's channels. */
  encode: AudioCodecName[];
}

export type SoundPlan =
  | { kind: "none" }
  | { kind: "remove" }
  | { kind: "process"; codec: AudioCodecName }
  | { kind: "unavailable" };

export type Job =
  | { kind: "probe"; file: Blob }
  | {
      kind: "speed";
      file: Blob;
      speed: number;
      sound: "keep" | "tape" | "remove";
      codec: AudioCodecName | null;
    };

export type JobResult =
  | { kind: "probe"; probe: Probe }
  | {
      kind: "speed";
      blob: Blob;
      durationMs: number;
      container: Container;
      /** Whether the new file has sound. */
      hasSound: boolean;
    };

export const MESSAGES = {
  notVideo: "This file is not a video this tool can open. Choose an MP4, MOV, WebM or MKV file.",
  tooLarge: (limit: string) => `This file is larger than ${limit}.`,
  unreadable:
    "This video could not be read. It may be damaged or in a format the tool cannot open.",
  noVideo: "This file has no video track.",
  unknownCodec:
    "The picture in this file is stored in a format the tool cannot copy, so its speed cannot be changed here.",
  noSound: "This video has no sound, so only the picture changes speed.",
  soundUnavailable:
    "Your browser cannot decode this sound or encode new sound for this kind of file, so here the sound can only be removed. Chrome and Edge can keep it.",
  failed: "The speed of this video could not be changed.",
} as const;

export function isSpeed(value: number): value is Speed {
  return (SPEEDS as readonly number[]).includes(value);
}

/** 2 as "2×", 0.25 as "0.25×". */
export function speedText(speed: number): string {
  return `${String(speed)}×`;
}

/** What a speed does, for the list of choices. */
export function speedLabel(speed: Speed): string {
  if (speed < 1) {
    const times = 1 / speed;
    const slower = Number.isInteger(times) ? `${String(times)} times slower` : "slower";
    return `${speedText(speed)} (${slower}, slow motion)`;
  }
  return `${speedText(speed)} (${Number.isInteger(speed) ? `${String(speed)} times faster` : "faster"})`;
}

/** How long the new video lasts. */
export function newDuration(seconds: number, speed: number): number {
  return seconds / speed;
}

/** Processed sound is mono for a mono original and stereo for anything else. */
export function outputChannels(channels: number): 1 | 2 {
  return channels <= 1 ? 1 : 2;
}

/** Sound Mediabunny decodes by itself, without the browser's WebCodecs decoder. */
export function decodesWithoutWebCodecs(codec: string | null): boolean {
  return codec !== null && (codec.startsWith("pcm-") || codec === "ulaw" || codec === "alaw");
}

/** What happens to the sound for a choice, given what the browser can do. */
export function soundPlan(probe: Probe, support: Support, sound: Sound): SoundPlan {
  if (!probe.audio) return { kind: "none" };
  if (sound === "remove") return { kind: "remove" };
  if (!support.decodeAudio) return { kind: "unavailable" };
  const codec = CONTAINERS[probe.container].audio.find((one) => support.encode.includes(one));
  return codec ? { kind: "process", codec } : { kind: "unavailable" };
}

/** Mediabunny's format name to the container of the new file. */
export function containerFor(formatName: string): Container {
  if (/webm/i.test(formatName)) return "webm";
  if (/matroska/i.test(formatName)) return "mkv";
  if (/quicktime/i.test(formatName)) return "mov";
  return "mp4";
}

const TYPES = ["video/mp4", "video/webm", "video/quicktime", "video/x-matroska"];

export function checkFile(file: { name: string; type: string; size: number }): string | null {
  const known = TYPES.includes(file.type) || /[.](mp4|m4v|mov|webm|mkv)$/i.test(file.name);
  if (!known) return MESSAGES.notVideo;
  if (file.size > LIMITS.maxInputBytes) return MESSAGES.tooLarge(formatSize(LIMITS.maxInputBytes));
  return null;
}

/** `holiday.MOV` at 2× becomes `holiday-2x.mov`; at 0.25×, `holiday-0.25x.mov`. */
export function outputName(inputName: string, speed: number, container: Container): string {
  const base = inputName.replace(/[.][^.]+$/, "").trim() || "video";
  return `${base}-${String(speed)}x.${CONTAINERS[container].extension}`;
}

/** 0:02, 1:05, 1:00:00. */
export function formatDuration(seconds: number): string {
  const total = Math.max(0, Math.round(seconds));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = String(total % 60).padStart(2, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${s}` : `${m}:${s}`;
}

export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} ${bytes === 1 ? "byte" : "bytes"}`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb < 10 ? kb.toFixed(1) : Math.round(kb)} KB`;
  const mb = kb / 1024;
  return `${mb < 10 ? mb.toFixed(1) : Math.round(mb)} MB`;
}

/**
 * Brings decoded channels to the output's one or two. Two or more channels keep the first two
 * (left and right). Surround sound of six or more channels (5.1 and 7.1, whose third channel is
 * the centre) also folds the centre into both sides at -3 dB, so dialogue is not lost, scaled so
 * the sum cannot get louder than either side was.
 */
export function toOutputChannels(planes: readonly Float32Array[]): Float32Array[] {
  const left = planes[0] ?? new Float32Array(0);
  if (planes.length < 2) return [left];
  const right = planes[1] ?? left;
  const centre = planes[2];
  if (planes.length < 6 || !centre) return [left, right];
  const gain = Math.SQRT1_2;
  const scale = 1 / (1 + gain);
  const outLeft = new Float32Array(left.length);
  const outRight = new Float32Array(left.length);
  for (let index = 0; index < left.length; index++) {
    const middle = (centre[index] ?? 0) * gain;
    outLeft[index] = ((left[index] ?? 0) + middle) * scale;
    outRight[index] = ((right[index] ?? 0) + middle) * scale;
  }
  return [outLeft, outRight];
}

/** Channels as one buffer, one after another, as an "f32-planar" audio sample holds them. */
export function planar(planes: readonly Float32Array[]): Float32Array {
  const length = planes[0]?.length ?? 0;
  const out = new Float32Array(length * planes.length);
  planes.forEach((plane, index) => {
    out.set(plane.subarray(0, length), index * length);
  });
  return out;
}

/** A streaming sound processor: pieces in, pieces out, then what is left on flush. */
export interface Processor {
  push(planes: readonly Float32Array[]): Float32Array[];
  flush(): Float32Array[];
}

/** A growing buffer of samples that forgets what is no longer needed. */
interface Lane {
  data: Float32Array;
  /** The absolute index of data[0]. */
  base: number;
  /** How many samples data holds. */
  length: number;
}

const lane = (): Lane => ({ data: new Float32Array(4096), base: 0, length: 0 });

function append(target: Lane, values: Float32Array) {
  if (target.length + values.length > target.data.length) {
    let capacity = target.data.length;
    while (capacity < target.length + values.length) capacity *= 2;
    const grown = new Float32Array(capacity);
    grown.set(target.data.subarray(0, target.length));
    target.data = grown;
  }
  target.data.set(values, target.length);
  target.length += values.length;
}

/** Drops samples before the absolute index `keepFrom`. */
function forget(target: Lane, keepFrom: number) {
  const drop = Math.min(target.length, keepFrom - target.base);
  if (drop < 4096) return;
  target.data.copyWithin(0, drop, target.length);
  target.length -= drop;
  target.base += drop;
}

const end = (target: Lane) => target.base + target.length;

/** Joins pieces of each channel. */
function join(pieces: Float32Array[][], channels: number): Float32Array[] {
  const out: Float32Array[] = [];
  for (let channel = 0; channel < channels; channel++) {
    const parts = pieces.map((piece) => piece[channel] ?? new Float32Array(0));
    const total = parts.reduce((sum, part) => sum + part.length, 0);
    const joined = new Float32Array(total);
    let at = 0;
    for (const part of parts) {
      joined.set(part, at);
      at += part.length;
    }
    out.push(joined);
  }
  return out;
}

/** Runs sound through one processor and then another. */
export function chain(first: Processor, second: Processor): Processor {
  return {
    push: (planes) => second.push(first.push(planes)),
    flush: () => {
      const rest = second.push(first.flush());
      const last = second.flush();
      return rest.map((plane, index) => {
        const tail = last[index] ?? new Float32Array(0);
        const out = new Float32Array(plane.length + tail.length);
        out.set(plane, 0);
        out.set(tail, plane.length);
        return out;
      });
    },
  };
}

/** Passes sound through unchanged. */
export function passThrough(): Processor {
  return { push: (planes) => planes.map((plane) => plane.slice()), flush: () => [] };
}

const RESAMPLER_ZEROS = 16;
const RESAMPLER_PHASES = 512;
const KAISER_BETA = 8.6;

function besselI0(value: number): number {
  let sum = 1;
  let term = 1;
  for (let k = 1; k < 40; k++) {
    term *= (value / (2 * k)) ** 2;
    sum += term;
    if (term < sum * 1e-12) break;
  }
  return sum;
}

/** One output sample: the input under two neighbouring phases of the kernel, mixed. */
function convolve(
  data: Float32Array,
  start: number,
  kernel: Float32Array,
  rowA: number,
  rowB: number,
  width: number,
  mix: number,
): number {
  let sumA = 0;
  let sumB = 0;
  for (let tap = 0; tap < width; tap++) {
    const value = data[start + tap] as number;
    sumA += value * (kernel[rowA + tap] as number);
    sumB += value * (kernel[rowB + tap] as number);
  }
  return sumA + (sumB - sumA) * mix;
}

/**
 * A windowed-sinc resampler that reads `ratio` input samples for every output sample: 48000/44100
 * turns 44.1 kHz into 48 kHz, and 2 plays the sound twice as fast at a higher pitch. Its low-pass
 * cut-off follows the ratio, so sound sped up past the output's range is removed rather than
 * folded back as noise. A Kaiser window over 16 zero crossings each side, from a table of 512
 * phases with linear interpolation between them.
 */
export function createResampler(ratio: number, channels: number): Processor {
  const cutoff = Math.min(1, 1 / ratio) * 0.97;
  const half = Math.ceil(RESAMPLER_ZEROS / cutoff);
  const taps = half * 2;
  const table = new Float32Array((RESAMPLER_PHASES + 1) * taps);
  const norm = besselI0(KAISER_BETA);
  for (let phase = 0; phase <= RESAMPLER_PHASES; phase++) {
    for (let tap = 0; tap < taps; tap++) {
      const distance = phase / RESAMPLER_PHASES + half - 1 - tap;
      const u = distance / half;
      if (Math.abs(u) >= 1) continue;
      const x = cutoff * distance;
      const sinc = x === 0 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x);
      const window = besselI0(KAISER_BETA * Math.sqrt(1 - u * u)) / norm;
      table[phase * taps + tap] = cutoff * sinc * window;
    }
  }
  // Each lane starts with `half` samples of silence before the sound, so the first output sample
  // sits on the first input sample.
  const lanes = Array.from({ length: channels }, () => {
    const one = lane();
    append(one, new Float32Array(half));
    one.base = -half;
    return one;
  });
  let produced = 0;
  let received = 0;
  let ended = false;

  const run = (limit: number): Float32Array[] => {
    const first = lanes[0];
    if (!first) return [];
    // Output n reads input up to floor(n × ratio) + half, which must already be there.
    const reachable = Math.ceil((end(first) - half) / ratio);
    let count = Math.max(0, Math.min(limit, reachable) - produced);
    while (count > 0 && Math.floor((produced + count - 1) * ratio) + half >= end(first)) count--;
    // Locals, not the closure's variables, inside the hot loop: V8 keeps them in registers.
    const kernel = table;
    const width = taps;
    const step = ratio;
    const reach = half;
    const from = produced;
    const out = lanes.map((one) => {
      const plane = new Float32Array(count);
      const data = one.data;
      const base = one.base;
      for (let index = 0; index < count; index++) {
        const position = (from + index) * step;
        const whole = Math.floor(position);
        const scaled = (position - whole) * RESAMPLER_PHASES;
        const phase = Math.floor(scaled);
        const mix = scaled - phase;
        const rowA = phase * width;
        const rowB = rowA + width;
        const start = whole - reach + 1 - base;
        plane[index] = convolve(data, start, kernel, rowA, rowB, width, mix);
      }
      return plane;
    });
    produced += count;
    const keepFrom = Math.floor(produced * ratio) - half;
    for (const one of lanes) forget(one, keepFrom);
    return out;
  };

  return {
    push(planes) {
      if (ended) return lanes.map(() => new Float32Array(0));
      lanes.forEach((one, channel) => {
        append(one, planes[channel] ?? planes[0] ?? new Float32Array(0));
      });
      received += planes[0]?.length ?? 0;
      return run(Number.POSITIVE_INFINITY);
    },
    flush() {
      ended = true;
      for (const one of lanes) append(one, new Float32Array(half + 2));
      return run(Math.round(received / ratio));
    },
  };
}

/**
 * WSOLA time stretching: the output is built from 40 ms pieces of the input, overlapped by half
 * with a Hann window, each taken near where the speed says it should come from, at the offset
 * (within 12 ms) where it best continues the piece before it. The sound gets faster or slower and
 * its pitch stays the same. The best offset is found on the mix of all channels and used for all
 * of them, so stereo stays aligned. Output sample n comes from near input sample n × speed.
 */
export function createStretcher(speed: number, channels: number, sampleRate: number): Processor {
  const hop = Math.max(32, Math.round(sampleRate * 0.02));
  const size = hop * 2;
  const radius = Math.min(hop - 1, Math.round(sampleRate * 0.012));
  const step = hop * speed;
  const window = new Float32Array(size);
  for (let index = 0; index < size; index++) {
    window[index] = 0.5 - 0.5 * Math.cos((2 * Math.PI * index) / size);
  }
  // The input as seen by the stretcher: `hop` samples of silence, then the sound.
  const lanes = Array.from({ length: channels }, () => lane());
  const mono = lane();
  const silence = new Float32Array(hop);
  for (const one of lanes) append(one, silence);
  append(mono, silence);
  const sums = lanes.map(() => new Float32Array(size));
  let frame = 0;
  let previous = 0;
  let emitted = 0;
  let received = 0;
  let ended = false;

  const nominal = (index: number) => (index === 0 ? 0 : Math.round(hop + (index - 1) * step));

  /** The start, within [low, high], whose piece best continues the one at `template`. */
  const search = (template: number, low: number, high: number, fallback: number) => {
    const data = mono.data;
    const base = mono.base;
    const length = hop;
    const t = template - base;
    let templateEnergy = 0;
    for (let j = 0; j < length; j += 4) templateEnergy += (data[t + j] as number) ** 2;
    if (templateEnergy < 1e-9) return fallback;
    // Coarse: every fourth offset, compared on every eighth sample, with the energy updated as
    // the piece slides by four samples (half of its samples change places, so it is recounted
    // from the samples it keeps: only the ends move).
    const count = Math.ceil(length / 8);
    let best = fallback;
    let bestScore = Number.NEGATIVE_INFINITY;
    for (let start = low; start <= high; start += 4) {
      const s = start - base;
      let dot = 0;
      let energy = 0;
      for (let j = 0; j < count; j++) {
        const value = data[s + 8 * j] as number;
        dot += (data[t + 8 * j] as number) * value;
        energy += value * value;
      }
      const score = dot / Math.sqrt(energy + 1e-9);
      if (score > bestScore) {
        bestScore = score;
        best = start;
      }
    }
    // Fine: every offset within 3 of the coarse best, every sample.
    let fineBest = best;
    let fineScore = Number.NEGATIVE_INFINITY;
    for (let start = Math.max(low, best - 3); start <= Math.min(high, best + 3); start++) {
      const s = start - base;
      let dot = 0;
      let energy = 0;
      for (let j = 0; j < length; j++) {
        const value = data[s + j] as number;
        dot += (data[t + j] as number) * value;
        energy += value * value;
      }
      const score = dot / Math.sqrt(energy + 1e-9);
      if (score > fineScore) {
        fineScore = score;
        fineBest = start;
      }
    }
    return fineBest;
  };

  const run = (target: number): Float32Array[] => {
    const out: Float32Array[][] = [];
    for (;;) {
      if (ended && emitted - hop >= target) break;
      const centre = nominal(frame);
      const reach = centre + radius + size;
      if (reach > end(mono)) {
        if (!ended) break;
        const pad = new Float32Array(size);
        for (const one of lanes) append(one, pad);
        append(mono, pad);
        continue;
      }
      let start = centre;
      if (frame > 0) {
        const low = Math.max(mono.base, centre - radius);
        start = search(previous + hop, low, centre + radius, centre);
      }
      lanes.forEach((one, channel) => {
        const sum = sums[channel];
        if (!sum) return;
        const offset = start - one.base;
        const data = one.data;
        const shape = window;
        const length = size;
        for (let index = 0; index < length; index++) {
          sum[index] =
            (sum[index] as number) + (shape[index] as number) * (data[offset + index] as number);
        }
      });
      previous = start;
      frame++;
      // The first hop of the output is the silence put before the input: it is not given out.
      const piece = sums.map((sum) => sum.slice(0, hop));
      for (const sum of sums) {
        sum.copyWithin(0, hop);
        sum.fill(0, size - hop);
      }
      const skip = Math.max(0, hop - emitted);
      emitted += hop;
      if (skip < hop) out.push(piece.map((plane) => plane.subarray(skip)));
      const keepFrom = Math.min(previous + hop, nominal(frame) - radius);
      for (const one of lanes) forget(one, keepFrom);
      forget(mono, keepFrom);
    }
    const joined = join(out, channels);
    if (!ended) return joined;
    // Trim to exactly the input's length divided by the speed.
    const given = emitted - hop - (joined[0]?.length ?? 0);
    const keep = Math.max(0, target - given);
    return joined.map((plane) => plane.subarray(0, keep));
  };

  return {
    push(planes) {
      if (ended) return lanes.map(() => new Float32Array(0));
      const length = planes[0]?.length ?? 0;
      const mix = new Float32Array(length);
      lanes.forEach((one, channel) => {
        const plane = planes[channel] ?? planes[0] ?? new Float32Array(length);
        append(one, plane);
        for (let index = 0; index < length; index++) {
          mix[index] = (mix[index] ?? 0) + (plane[index] ?? 0) / channels;
        }
      });
      append(mono, mix);
      received += length;
      return run(Number.POSITIVE_INFINITY);
    },
    flush() {
      ended = true;
      return run(Math.round(received / speed));
    },
  };
}

/**
 * The processor for a sound choice: everything ends at 48 kHz. Keeping the pitch resamples to
 * 48 kHz first, then stretches; the tape choice does both in one resampling.
 */
export function processorFor(
  sound: "keep" | "tape",
  speed: number,
  sampleRate: number,
  channels: number,
): Processor {
  if (sound === "tape") return createResampler((sampleRate / AUDIO_RATE) * speed, channels);
  const stretch = createStretcher(speed, channels, AUDIO_RATE);
  if (sampleRate === AUDIO_RATE) return stretch;
  return chain(createResampler(sampleRate / AUDIO_RATE, channels), stretch);
}
