// Pure logic of "Audio Noise Remover": the file rules, the resampler to 48 kHz, the frame loop
// around RNNoise with its delay taken out, the mix that sets the strength, and the WAV writer, with
// no DOM, no network and no top-level statements (docs/tool-contract.md). worker.ts decodes the
// sound with Mediabunny (ADR 0061), passes RNNoise in as a FrameDenoiser (ADR 0083) and encodes
// M4A or OGG with the browser's WebCodecs where it can.

export const LIMITS = {
  /** 100 MB per file: our own choice, as in Audio Silence Remover. */
  maxInputBytes: 100 * 1024 * 1024,
  maxFiles: 1,
  /** Ten minutes of sound, our own choice: the whole recording is held in memory, decoded. */
  maxDurationMs: 10 * 60 * 1000,
} as const;

/**
 * RNNoise takes 48 kHz sound in frames of 480 samples, on the scale of 16-bit PCM. Its output
 * comes 960 samples (20 ms) after its input: measured on 2026-12-13 with @shiguredo/rnnoise-wasm
 * 2025.1.5 (ADR 0083).
 */
export const RNNOISE = { sampleRate: 48_000, frameSize: 480, delay: 960, scale: 32_768 } as const;

/** How much of the cleaned sound is kept, in percent; the rest is the original. */
export const STRENGTH = { min: 10, max: 100, default: 100 } as const;

/** A frame counts as voice when RNNoise's voice probability is at least this. */
export const VOICE_LEVEL = 0.5;
/** Below this share of voice frames, in percent, the page warns that it found little voice. */
export const LITTLE_VOICE = 5;
/**
 * The frame loop reports progress, and lets the worker hear Cancel, every this many frames: about
 * 0.12 s of work on a 2016 laptop, well inside the worker client's 400 ms grace, so a cancelled
 * job stops by itself and the worker is not terminated under the next job.
 */
export const PROGRESS_FRAMES = 40;
/** The resampler lets the worker hear Cancel after every this many output samples (one second). */
export const RESAMPLE_CHUNK = 48_000;

export const OUTPUTS = {
  wav: { label: "WAV (16-bit)", extension: "wav", mime: "audio/wav" },
  m4a: { label: "M4A (AAC)", extension: "m4a", mime: "audio/mp4" },
  ogg: { label: "OGG (Opus)", extension: "ogg", mime: "audio/ogg" },
} as const;

export type OutputId = keyof typeof OUTPUTS;

/** Kept for the manifest's input schema: the choices a visitor makes. */
export interface Input {
  strength: number;
  output: OutputId;
}

/** The part of a WebCodecs AudioDecoderConfig the page passes back to the browser. */
export interface AudioDecoderConfigLike {
  codec: string;
  sampleRate: number;
  numberOfChannels: number;
  description?: unknown;
}

export interface Probe {
  durationSeconds: number;
  codec: string | null;
  sampleRate: number;
  channels: number;
  decoderConfig: AudioDecoderConfigLike | null;
}

export type Job =
  | { kind: "probe"; file: Blob }
  | { kind: "clean"; file: Blob; strength: number; output: OutputId };

export interface Report {
  seconds: number;
  channels: number;
  /** The share of frames RNNoise heard as voice, in whole percent. */
  voicePercent: number;
}

export type JobResult = { kind: "probe"; probe: Probe } | ({ kind: "clean"; blob: Blob } & Report);

export const MESSAGES = {
  notAudio: "This file is not a recording this tool reads. Choose a WAV, M4A, OGG or WebM file.",
  tooLarge: (limit: string) => `This file is larger than ${limit}.`,
  tooLong: "This recording is longer than 10 minutes. Cut it into shorter parts first.",
  noAudio: "This file has no sound track.",
  unreadable:
    "This file could not be read. It may be damaged, or use a format this tool cannot open.",
  cannotDecode:
    "Your browser cannot decode this recording, so it cannot be cleaned here. A recent Chrome or Edge on a computer decodes the most formats.",
  strength: `Strength must be a whole number from ${STRENGTH.min} to ${STRENGTH.max} %.`,
  littleVoice:
    "Almost no voice was heard in this recording, so most of it may have been made quieter. This tool is made for speech.",
  engine: "The noise remover could not start in this browser. Reload the page and try again.",
  failed: "The browser could not write the new file.",
} as const;

const MEDIA_TYPES = new Set([
  "audio/wav",
  "audio/x-wav",
  "audio/wave",
  "audio/vnd.wave",
  "audio/ogg",
  "audio/opus",
  "audio/mp4",
  "audio/x-m4a",
  "audio/webm",
]);

export function checkFile(file: { name: string; type: string; size: number }): string | undefined {
  const known =
    MEDIA_TYPES.has(file.type.toLowerCase()) ||
    ((file.type === "" || file.type === "application/octet-stream") &&
      /\.(wav|wave|ogg|oga|opus|m4a|weba|webm)$/i.test(file.name));
  if (!known) return MESSAGES.notAudio;
  if (file.size > LIMITS.maxInputBytes) return MESSAGES.tooLarge(formatSize(LIMITS.maxInputBytes));
  return;
}

/** Refuses a recording longer than ten minutes; exactly ten is fine. */
export function checkLength(durationSeconds: number): string | undefined {
  if (Math.round(durationSeconds * 1000) > LIMITS.maxDurationMs) return MESSAGES.tooLong;
  return;
}

export function checkStrength(strength: number): string | undefined {
  if (!Number.isInteger(strength) || strength < STRENGTH.min || strength > STRENGTH.max) {
    return MESSAGES.strength;
  }
  return;
}

/** Whether a codec is raw PCM, which Mediabunny reads with no decoder. */
export function isPcm(codec: string | null): boolean {
  return codec?.startsWith("pcm-") ?? false;
}

/** Half the width of the resampling filter, in zero crossings of its sinc. */
const SINC_ZEROS = 16;
/** Table entries between two zero crossings; values between them are interpolated. */
const TABLE_STEPS = 128;
/** The Kaiser window's shape: about 80 dB of stopband. */
const KAISER_BETA = 8.6;
/** When the rate goes down, the filter cuts a little below the new Nyquist frequency. */
const DOWN_CUTOFF = 0.97;

/** The modified Bessel function of order 0, by its series. */
function bessel0(x: number): number {
  let sum = 1;
  let term = 1;
  for (let k = 1; k < 60; k++) {
    term *= (x / (2 * k)) ** 2;
    sum += term;
    if (term < sum * 1e-15) break;
  }
  return sum;
}

/** One side of a Kaiser-windowed sinc, sampled TABLE_STEPS times per zero crossing. */
function kernelTable(): Float64Array {
  const size = SINC_ZEROS * TABLE_STEPS;
  const table = new Float64Array(size + 2);
  const norm = bessel0(KAISER_BETA);
  for (let i = 0; i <= size; i++) {
    const x = i / TABLE_STEPS;
    const sinc = x === 0 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x);
    const r = x / SINC_ZEROS;
    table[i] = (sinc * bessel0(KAISER_BETA * Math.sqrt(Math.max(0, 1 - r * r)))) / norm;
  }
  return table;
}

/** How many samples a recording of `length` samples has at another rate. */
export function resampledLength(length: number, from: number, to: number): number {
  return Math.round((length * to) / from);
}

/**
 * The sound at another sample rate, by band-limited interpolation with a Kaiser-windowed sinc.
 * Going down, it first removes what the new rate cannot hold, so nothing folds back as noise.
 * `onChunk` is awaited after every RESAMPLE_CHUNK output samples; the worker checks Cancel there.
 */
export async function resample(
  plane: Float32Array,
  from: number,
  to: number,
  onChunk?: () => Promise<void> | void,
): Promise<Float32Array> {
  if (from === to) return plane.slice();
  const out = new Float32Array(resampledLength(plane.length, from, to));
  const table = kernelTable();
  const size = SINC_ZEROS * TABLE_STEPS;
  const scale = to < from ? (to / from) * DOWN_CUTOFF : 1;
  const reach = SINC_ZEROS / scale;
  const last = plane.length - 1;
  for (let j = 0; j < out.length; j++) {
    const t = (j * from) / to;
    const first = Math.max(0, Math.ceil(t - reach));
    const end = Math.min(last, Math.floor(t + reach));
    let sum = 0;
    for (let i = first; i <= end; i++) {
      const x = Math.abs(t - i) * scale * TABLE_STEPS;
      const k = Math.floor(x);
      if (k >= size) continue;
      const below = table[k] ?? 0;
      sum += (plane[i] ?? 0) * (below + ((table[k + 1] ?? 0) - below) * (x - k));
    }
    out[j] = sum * scale;
    if (onChunk && (j + 1) % RESAMPLE_CHUNK === 0) await onChunk();
  }
  return out;
}

/** Whether two channels hold the same sound, so cleaning one is enough. */
export function sameChannels(planes: readonly Float32Array[]): boolean {
  const [left, right] = planes;
  if (!left || !right || planes.length !== 2 || left.length !== right.length) return false;
  for (let i = 0; i < left.length; i++) if (left[i] !== right[i]) return false;
  return true;
}

/** What worker.ts passes in: RNNoise's denoise state, which cleans one frame in place. */
export interface FrameDenoiser {
  /** Cleans 480 samples at 48 kHz in place and returns the probability that they hold voice. */
  processFrame(frame: Float32Array): number;
}

export interface Denoised {
  samples: Float32Array;
  /** Frames RNNoise heard as voice. */
  voiceFrames: number;
  /** Frames of the recording, without the ones added to flush the delay. */
  frames: number;
}

/**
 * One channel at 48 kHz through RNNoise, frame by frame. Two frames of silence are added at the
 * end so the last sound comes out, and the first RNNOISE.delay samples of the output are dropped,
 * so the cleaned sound lines up with the original to the sample. `strength` percent of the result
 * is the cleaned sound and the rest the original. `onFrames` hears the progress every
 * PROGRESS_FRAMES frames and at the end; the worker checks Cancel there.
 */
export async function denoise(
  plane: Float32Array,
  denoiser: FrameDenoiser,
  strength: number,
  onFrames?: (done: number, total: number) => Promise<void> | void,
): Promise<Denoised> {
  const { frameSize, delay, scale } = RNNOISE;
  const length = plane.length;
  const total = Math.ceil((length + delay) / frameSize);
  const frames = Math.ceil(length / frameSize);
  const wet = strength / 100;
  const dry = 1 - wet;
  const out = new Float32Array(length);
  const frame = new Float32Array(frameSize);
  let voiceFrames = 0;
  for (let f = 0; f < total; f++) {
    const start = f * frameSize;
    frame.fill(0);
    if (start < length) frame.set(plane.subarray(start, Math.min(length, start + frameSize)));
    for (let i = 0; i < frameSize; i++) frame[i] = (frame[i] ?? 0) * scale;
    const voice = denoiser.processFrame(frame);
    if (f < frames && voice >= VOICE_LEVEL) voiceFrames++;
    const at = start - delay;
    for (let i = 0; i < frameSize; i++) {
      const k = at + i;
      if (k < 0 || k >= length) continue;
      out[k] = ((frame[i] ?? 0) / scale) * wet + (plane[k] ?? 0) * dry;
    }
    if (onFrames && (f + 1) % PROGRESS_FRAMES === 0 && f + 1 < total) await onFrames(f + 1, total);
  }
  if (onFrames) await onFrames(total, total);
  return { samples: out, voiceFrames, frames };
}

/** The share of voice frames in whole percent; 0 for an empty recording. */
export function voicePercent(voiceFrames: number, frames: number): number {
  return frames === 0 ? 0 : Math.round((voiceFrames / frames) * 100);
}

/** A 16-bit PCM WAV file of the planes. */
export function wavBytes(planes: readonly Float32Array[], sampleRate: number): Uint8Array {
  const channels = planes.length;
  const frames = planes[0]?.length ?? 0;
  const dataBytes = frames * channels * 2;
  const bytes = new Uint8Array(44 + dataBytes);
  const view = new DataView(bytes.buffer);
  const text = (at: number, value: string) => {
    for (let i = 0; i < value.length; i++) bytes[at + i] = value.charCodeAt(i);
  };
  text(0, "RIFF");
  view.setUint32(4, 36 + dataBytes, true);
  text(8, "WAVEfmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, channels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * channels * 2, true);
  view.setUint16(32, channels * 2, true);
  view.setUint16(34, 16, true);
  text(36, "data");
  view.setUint32(40, dataBytes, true);
  let at = 44;
  for (let frame = 0; frame < frames; frame++) {
    for (const plane of planes) {
      const value = Math.max(-1, Math.min(1, plane[frame] ?? 0));
      view.setInt16(at, Math.round(value < 0 ? value * 0x8000 : value * 0x7fff), true);
      at += 2;
    }
  }
  return bytes;
}

/** `talk.m4a` becomes `talk-clean.wav`, in the format chosen. */
export function outputName(inputName: string, output: OutputId): string {
  const base = inputName.replace(/\.[^.]+$/, "").trim() || "audio";
  return `${base}-clean.${OUTPUTS[output].extension}`;
}

export function formatSeconds(seconds: number): string {
  return `${Math.round(seconds * 100) / 100} s`;
}

export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} ${bytes === 1 ? "byte" : "bytes"}`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb < 10 ? kb.toFixed(1) : Math.round(kb)} KB`;
  const mb = kb / 1024;
  return `${mb < 10 ? mb.toFixed(1) : Math.round(mb)} MB`;
}
