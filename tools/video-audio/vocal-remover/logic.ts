// Pure logic of "Vocal Remover": the file rules, the spectrogram, the two networks' answers turned
// into a mask, the joins between the pieces of a song, and the file names, with no DOM, no network
// and no top-level statements (docs/tool-contract.md, "logic.ts: what pure means"). worker.ts
// decodes the song with Mediabunny (ADR 0061), runs Spleeter's two networks with ONNX Runtime Web
// (ADR 0066, ADR 0102) and writes MP3 with LAME (ADR 0064).

import { type ModelFile, matches, toHex, totalBytes } from "@networksinsights/tool-sdk/model-files";
import type { DecoderConfigLike } from "@networksinsights/tool-sdk/video";

export { matches, toHex };

export const LIMITS = {
  /** 100 MB per file: our own choice, as in Audio Noise Remover. */
  maxInputBytes: 100 * 1024 * 1024,
  maxFiles: 1,
  /** Ten minutes, our own choice: the whole song is held in memory, decoded. */
  maxDurationMs: 10 * 60 * 1000,
  /** Five minutes on a phone or a device with 4 GB of memory or less, our own choice. */
  phoneDurationMs: 5 * 60 * 1000,
} as const;

/**
 * Spleeter's 2-stem model (Deezer, MIT) as two 16-bit ONNX networks, served from this site, each
 * under the start of its own SHA-256 (ADR 0102). Kept in step with apps/web/src/config/models.ts
 * and the files by a test.
 */
export const MODEL = {
  voice: {
    url: "/models/spleeter-2stems/24cef84aedcd1fe8/vocals.fp16.onnx",
    sha256: "24cef84aedcd1fe87c0b743ef3370ad34dc1fabf6c9014d6128a75a538c7b668",
    bytes: 19_681_017,
  },
  music: {
    url: "/models/spleeter-2stems/d14cea55793cc531/accompaniment.fp16.onnx",
    sha256: "d14cea55793cc531a5875f5f4da08207d1c5ab9292e8e0099a104eecb014fcc0",
    bytes: 19_681_024,
  },
} as const satisfies Record<string, ModelFile>;

export const ENGINE = {
  base: "/vendor/onnxruntime-web/1.30.0/",
  mjs: "ort-wasm-simd-threaded.mjs",
  wasm: "ort-wasm-simd-threaded.wasm",
  /** Both files together, as served. */
  bytes: 14_264_278,
} as const;

/** What the first song downloads: both networks. */
export const modelBytes = () => totalBytes([MODEL.voice, MODEL.music]);

/** LAME, served unmodified on this site (ADR 0064). A test keeps it in step with the vendor route. */
export const MP3_WASM_URL = "/vendor/wasm-media-encoders/0.7.0/mp3.wasm";

/** The bitrate of the MP3 and M4A files, in kbit/s. */
export const BITRATE = 192;

/**
 * What the networks were trained on: 44.1 kHz stereo, spectra of 4096 samples every 1024, the
 * lowest 1024 frequencies (up to 11 kHz), 512 spectra at a time.
 */
export const SPECTRUM = {
  sampleRate: 44_100,
  size: 4096,
  hop: 1024,
  bins: 1024,
  frames: 512,
} as const;

/** Two pieces of a song share this many spectra (1.5 seconds) and fade from one to the other. */
export const OVERLAP = 64;
/** So each piece starts this many spectra after the last one (10.4 seconds). */
export const STRIDE = 448;

/** A song whose loudest sample is below this (-80 dB) is silent. */
export const SILENCE_PEAK = 0.0001;

/** Below this, in dB under the song, the page says that almost no voice was found. */
export const LITTLE_VOICE_DB = -30;

export const STEMS = {
  music: { label: "Music without the voice", suffix: "music" },
  voice: { label: "Voice only", suffix: "voice" },
} as const;
export type StemId = keyof typeof STEMS;

export const OUTPUTS = {
  mp3: { label: `MP3 (${BITRATE} kbit/s)`, extension: "mp3", mime: "audio/mpeg" },
  wav: { label: "WAV (16-bit, larger)", extension: "wav", mime: "audio/wav" },
  m4a: { label: `M4A (AAC, ${BITRATE} kbit/s)`, extension: "m4a", mime: "audio/mp4" },
} as const;
export type OutputId = keyof typeof OUTPUTS;

/** Kept for the manifest's input schema: the choice a visitor makes. */
export interface Input {
  output: OutputId;
}

export interface Probe {
  durationSeconds: number;
  codec: string | null;
  sampleRate: number;
  channels: number;
  /** The WebCodecs decoder config, so the page can ask the browser whether it decodes it. */
  decoderConfig: DecoderConfigLike | null;
}

export type Job =
  | { kind: "probe"; file: Blob }
  | { kind: "separate"; file: Blob }
  /** Writes a finished stem, given as this tool's own WAV, in another format. */
  | { kind: "encode"; wav: Blob; output: "mp3" | "m4a" };

export interface Separated {
  /** Both stems as 16-bit WAV files, 44.1 kHz, as many channels as the song (at most two). */
  music: Blob;
  voice: Blob;
  seconds: number;
  channels: number;
  /** How loud the voice is beside the whole song, in dB. */
  voiceDb: number;
}

export type JobResult =
  | { kind: "probe"; probe: Probe }
  | ({ kind: "separate" } & Separated)
  | { kind: "encode"; blob: Blob };

export const MESSAGES = {
  notAudio:
    "This file is not a song this tool reads. Choose an MP3, WAV, M4A, OGG, FLAC or WebM file.",
  tooLarge: (limit: string) => `This file is larger than ${limit}.`,
  tooLong: "This song is longer than 10 minutes. Cut it into shorter parts first.",
  tooLongHere:
    "This song is longer than 5 minutes, the limit on a phone or a device with little memory. Cut it into shorter parts, or use a computer.",
  noAudio: "This file has no sound track.",
  silent: "There is no sound in this file, so there is nothing to separate.",
  unreadable:
    "This file could not be read. It may be damaged, or use a format this tool cannot open.",
  cannotDecode:
    "Your browser cannot decode this song, so it cannot be separated here. A recent Chrome or Edge on a computer decodes the most formats.",
  modelFailed: "The separation model could not be loaded. Check your connection, then try again.",
  encoderMissing: "The MP3 encoder could not be loaded. Check your connection, or save as WAV.",
  outOfMemory: "This song is too long for this device's memory. Try a shorter part of it.",
  littleVoice: "Almost no voice was found in this song, so the music is nearly the song itself.",
  encodeFailed: "The browser could not write this format. Save as WAV instead.",
  failed: "The song could not be separated.",
} as const;

const MEDIA_TYPES = new Set([
  "audio/mpeg",
  "audio/mp3",
  "audio/wav",
  "audio/x-wav",
  "audio/wave",
  "audio/vnd.wave",
  "audio/flac",
  "audio/x-flac",
  "audio/ogg",
  "audio/opus",
  "audio/mp4",
  "audio/x-m4a",
  "audio/aac",
  "audio/webm",
]);

export function checkFile(file: { name: string; type: string; size: number }): string | undefined {
  const known =
    MEDIA_TYPES.has(file.type.toLowerCase()) ||
    ((file.type === "" || file.type === "application/octet-stream") &&
      /\.(mp3|wav|wave|flac|ogg|oga|opus|m4a|aac|weba|webm)$/i.test(file.name));
  if (!known) return MESSAGES.notAudio;
  if (file.size > LIMITS.maxInputBytes) return MESSAGES.tooLarge(formatSize(LIMITS.maxInputBytes));
  return;
}

/** What the page knows about the device. `deviceMemory` is missing in Safari and Firefox. */
export interface Device {
  touchPrimary: boolean;
  deviceMemory?: number | undefined;
}

/** A phone, or a device that says it has 4 GB of memory or less. No value is not a phone. */
export function isSmallDevice({ touchPrimary, deviceMemory }: Device): boolean {
  return touchPrimary || (typeof deviceMemory === "number" && deviceMemory <= 4);
}

/** Refuses a song over the device's limit; exactly at it is fine. */
export function checkLength(durationSeconds: number, small = false): string | undefined {
  const ms = Math.round(durationSeconds * 1000);
  if (ms > LIMITS.maxDurationMs) return MESSAGES.tooLong;
  if (small && ms > LIMITS.phoneDurationMs) return MESSAGES.tooLongHere;
  return;
}

/** Whether a codec is raw PCM, which Mediabunny reads with no decoder. */
export function isPcm(codec: string | null): boolean {
  return codec?.startsWith("pcm-") ?? false;
}

export function isSilent(planes: readonly Float32Array[]): boolean {
  return planes.every((plane) => plane.every((value) => Math.abs(value) < SILENCE_PEAK));
}

export function isOutOfMemory(error: unknown): boolean {
  if (error instanceof RangeError) return true;
  const text = error instanceof Error ? `${error.name} ${error.message}` : String(error);
  return /out of memory|memory access out of bounds|allocat|OOM|bad_alloc/i.test(text);
}

/** The tables of a fast Fourier transform of SPECTRUM.size points, and its window. */
export interface Fourier {
  cos: Float64Array;
  sin: Float64Array;
  order: Uint16Array;
  /** A Hann window: applied before and after, four overlapping spectra add up to 1.5. */
  window: Float64Array;
}

export function fourier(): Fourier {
  const n = SPECTRUM.size;
  const bits = Math.log2(n);
  const cos = new Float64Array(n / 2);
  const sin = new Float64Array(n / 2);
  const order = new Uint16Array(n);
  const window = new Float64Array(n);
  for (let i = 0; i < n / 2; i++) {
    cos[i] = Math.cos((2 * Math.PI * i) / n);
    sin[i] = Math.sin((2 * Math.PI * i) / n);
  }
  for (let i = 0; i < n; i++) {
    let reversed = 0;
    for (let bit = 0; bit < bits; bit++) reversed |= ((i >> bit) & 1) << (bits - 1 - bit);
    order[i] = reversed;
    window[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n);
  }
  return { cos, sin, order, window };
}

/** The transform in place, without scaling. Backwards, the result is the size times too large. */
export function transform(tables: Fourier, re: Float64Array, im: Float64Array, back: boolean) {
  const { cos, sin, order } = tables;
  const n = order.length;
  for (let i = 0; i < n; i++) {
    const j = order[i] as number;
    if (j <= i) continue;
    const r = re[i] as number;
    re[i] = re[j] as number;
    re[j] = r;
    const m = im[i] as number;
    im[i] = im[j] as number;
    im[j] = m;
  }
  const sign = back ? 1 : -1;
  for (let half = 1; half < n; half *= 2) {
    const step = n / (2 * half);
    for (let k = 0; k < half; k++) {
      const c = cos[k * step] as number;
      const s = sign * (sin[k * step] as number);
      for (let a = k; a < n; a += 2 * half) {
        const b = a + half;
        const br = re[b] as number;
        const bi = im[b] as number;
        const r = br * c - bi * s;
        const m = br * s + bi * c;
        const ar = re[a] as number;
        const ai = im[a] as number;
        re[b] = ar - r;
        im[b] = ai - m;
        re[a] = ar + r;
        im[a] = ai + m;
      }
    }
  }
}

/** Spectra start this many samples before the song, so its first sample is in four of them. */
const LEAD = SPECTRUM.size - SPECTRUM.hop;

/** How many spectra cover a song of `length` samples, each sample in four of them. */
export function frameCount(length: number): number {
  return length === 0 ? 0 : Math.floor((length - 1 + LEAD) / SPECTRUM.hop) + 1;
}

/** How many pieces the networks see for that many spectra. */
export function pieceCount(frames: number): number {
  if (frames === 0) return 0;
  return 1 + Math.max(0, Math.ceil((frames - SPECTRUM.frames) / STRIDE));
}

/**
 * The two networks: each takes the loudness of 512 spectra, left then right, 1024 frequencies a
 * spectrum, and gives its estimate of the voice or of the music in the same shape.
 */
export type Networks = (
  loudness: Float32Array,
) => Promise<{ voice: ArrayLike<number>; music: ArrayLike<number> }>;

/**
 * The share of one point that is voice, as Spleeter's own separation does it: the voice's energy
 * over the energy of both. Where both are silent it is a half.
 */
export function voiceShare(voice: number, music: number): number {
  const v = voice * voice;
  return (v + 5e-11) / (v + music * music + 1e-10);
}

export type Stereo = readonly [Float32Array, Float32Array];

/**
 * Finds the voice in a song at 44.1 kHz and hands it to `emit` from the start to the end, in
 * stretches that follow each other without a gap. What is left of the song without it is the music,
 * so the two always add up to the song. The song goes through the networks in pieces of 11.9
 * seconds; neighbours share 1.5 seconds, where the mask fades from one to the other, so no join is
 * heard. Above 11 kHz, which the networks do not see, a spectrum takes its mean share. Both sides
 * go through one transform, as the real and the imaginary part.
 */
export async function findVoice(
  [left, right]: Stereo,
  networks: Networks,
  emit: (voice: Stereo, start: number) => Promise<void> | void,
  onPiece?: (done: number, total: number) => Promise<void> | void,
): Promise<void> {
  const { size, hop, bins, frames: rows } = SPECTRUM;
  const length = left.length;
  const frames = frameCount(length);
  const pieces = pieceCount(frames);
  const tables = fourier();
  const { window } = tables;
  const specRe = new Float32Array(rows * size);
  const specIm = new Float32Array(rows * size);
  const loudness = new Float32Array(2 * rows * bins);
  const share = new Float32Array(2 * rows * bins);
  const tail = new Float32Array(2 * OVERLAP * bins);
  const re = new Float64Array(size);
  const im = new Float64Array(size);
  const sumLeft = new Float64Array(rows * hop + LEAD);
  const sumRight = new Float64Array(rows * hop + LEAD);

  for (let piece = 0; piece < pieces; piece++) {
    const first = piece * STRIDE;
    // The spectra shared with the last piece are already here.
    if (piece > 0) {
      specRe.copyWithin(0, STRIDE * size);
      specIm.copyWithin(0, STRIDE * size);
    }
    for (let row = piece > 0 ? OVERLAP : 0; row < rows; row++) {
      const at = (first + row) * hop - LEAD;
      if (first + row >= frames) {
        specRe.fill(0, row * size);
        specIm.fill(0, row * size);
        break;
      }
      for (let i = 0; i < size; i++) {
        const w = window[i] as number;
        re[i] = (left[at + i] ?? 0) * w;
        im[i] = (right[at + i] ?? 0) * w;
      }
      transform(tables, re, im, false);
      specRe.set(re, row * size);
      specIm.set(im, row * size);
    }

    for (let row = 0; row < rows; row++) {
      const from = row * size;
      for (let k = 0; k < bins; k++) {
        // The two real signals inside one complex transform: their sum and difference parts.
        const a = from + k;
        const b = from + ((size - k) % size);
        const ar = specRe[a] as number;
        const ai = specIm[a] as number;
        const br = specRe[b] as number;
        const bi = specIm[b] as number;
        loudness[row * bins + k] = Math.hypot(ar + br, ai - bi) / 2;
        loudness[(rows + row) * bins + k] = Math.hypot(ai + bi, br - ar) / 2;
      }
    }

    const found = await networks(loudness);
    for (let i = 0; i < share.length; i++) {
      share[i] = voiceShare(found.voice[i] ?? 0, found.music[i] ?? 0);
    }
    for (let side = 0; side < 2; side++) {
      const from = side * rows * bins;
      const kept = side * OVERLAP * bins;
      if (piece > 0) {
        for (let row = 0; row < OVERLAP; row++) {
          const now = (row + 0.5) / OVERLAP;
          for (let k = 0; k < bins; k++) {
            const i = from + row * bins + k;
            const before = tail[kept + row * bins + k] as number;
            share[i] = before * (1 - now) + (share[i] as number) * now;
          }
        }
      }
      tail.set(share.subarray(from + STRIDE * bins, from + rows * bins), kept);
    }

    const end = piece === pieces - 1 ? frames - first : STRIDE;
    for (let row = 0; row < end; row++) {
      const from = row * size;
      const l = row * bins;
      const r = (rows + row) * bins;
      let meanLeft = 0;
      let meanRight = 0;
      for (let k = 0; k < bins; k++) {
        meanLeft += share[l + k] as number;
        meanRight += share[r + k] as number;
      }
      meanLeft /= bins;
      meanRight /= bins;
      for (let k = 0; k <= size / 2; k++) {
        const j = (size - k) % size;
        const ar = specRe[from + k] as number;
        const ai = specIm[from + k] as number;
        const br = specRe[from + j] as number;
        const bi = specIm[from + j] as number;
        const gl = (k < bins ? (share[l + k] as number) : meanLeft) / 2;
        const gr = (k < bins ? (share[r + k] as number) : meanRight) / 2;
        // Left and right at this frequency, each times its share, put back as left + i · right.
        const lr = (ar + br) * gl;
        const li = (ai - bi) * gl;
        const rr = (ai + bi) * gr;
        const ri = (br - ar) * gr;
        re[k] = lr - ri;
        im[k] = li + rr;
        re[j] = lr + ri;
        im[j] = rr - li;
      }
      transform(tables, re, im, true);
      const at = row * hop;
      for (let i = 0; i < size; i++) {
        const w = (window[i] as number) / (1.5 * size);
        sumLeft[at + i] = (sumLeft[at + i] as number) + (re[i] as number) * w;
        sumRight[at + i] = (sumRight[at + i] as number) + (im[i] as number) * w;
      }
    }

    // Every sample before the next spectrum's start is finished.
    const start = first * hop - LEAD;
    const from = Math.max(0, -start);
    const to = Math.min(end * hop, length - start);
    await emit(
      [
        Float32Array.from(sumLeft.subarray(from, to)),
        Float32Array.from(sumRight.subarray(from, to)),
      ],
      start + from,
    );
    for (const sum of [sumLeft, sumRight]) {
      sum.copyWithin(0, end * hop, end * hop + LEAD);
      sum.fill(0, LEAD);
    }
    if (onPiece) await onPiece(piece + 1, pieces);
  }
}

/** The song without the voice, for a stretch that starts at `start`. */
export function without(song: Float32Array, voice: Float32Array, start: number): Float32Array {
  const out = new Float32Array(voice.length);
  for (let i = 0; i < voice.length; i++) {
    out[i] = (song[start + i] ?? 0) - (voice[i] as number);
  }
  return out;
}

/** The sum of the squares of every sample. */
export function energy(planes: readonly Float32Array[]): number {
  let sum = 0;
  for (const plane of planes) for (const value of plane) sum += value * value;
  return sum;
}

/** One energy beside another in dB, at least -120. */
export function decibels(part: number, whole: number): number {
  return whole > 0 ? 10 * Math.log10(Math.max(part / whole, 1e-12)) : -120;
}

/** The planes of a stretch of 16-bit WAV data, as pcm16 wrote it. */
export function planesOf(data: Uint8Array, channels: number): Float32Array[] {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const frames = Math.floor(data.length / 2 / channels);
  return Array.from({ length: channels }, (_, channel) => {
    const plane = new Float32Array(frames);
    for (let i = 0; i < frames; i++) {
      const value = view.getInt16((i * channels + channel) * 2, true);
      plane[i] = value / (value < 0 ? 0x8000 : 0x7fff);
    }
    return plane;
  });
}

/** `song.flac` becomes `song-music.mp3` or `song-voice.mp3`, in the format chosen. */
export function outputName(inputName: string, stem: StemId, output: OutputId): string {
  const base = inputName.replace(/\.[^.]+$/, "").trim() || "song";
  return `${base}-${STEMS[stem].suffix}.${OUTPUTS[output].extension}`;
}

/** Minutes and seconds, as a player shows them: 0:09, 3:45, 10:00. */
export function formatTime(seconds: number): string {
  const whole = Math.round(seconds);
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
}

export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} ${bytes === 1 ? "byte" : "bytes"}`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb < 10 ? kb.toFixed(1) : Math.round(kb)} KB`;
  const mb = kb / 1024;
  return `${mb < 10 ? mb.toFixed(1) : Math.round(mb)} MB`;
}
