// Sound held as samples: another sample rate, and 16-bit WAV files (ADR 0083, ADR 0102). Shared by
// Audio Noise Remover and Vocal Remover. Pure: it imports nothing and touches no DOM, network or
// Node API, so a tool's logic.ts may use it.

/** The resampler lets the worker hear Cancel after every this many output samples (one second). */
export const RESAMPLE_CHUNK = 48_000;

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

/** The 44-byte header of a 16-bit PCM WAV file that holds `frames` samples a channel. */
export function wavHeader(frames: number, channels: number, sampleRate: number): Uint8Array {
  const dataBytes = frames * channels * 2;
  const bytes = new Uint8Array(44);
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
  return bytes;
}

/** The planes as the data of a 16-bit WAV: interleaved, little-endian, cut off at full scale. */
export function pcm16(planes: readonly Float32Array[]): Uint8Array {
  const frames = planes[0]?.length ?? 0;
  const bytes = new Uint8Array(frames * planes.length * 2);
  const view = new DataView(bytes.buffer);
  let at = 0;
  for (let frame = 0; frame < frames; frame++) {
    for (const plane of planes) {
      const value = Math.max(-1, Math.min(1, plane[frame] ?? 0));
      view.setInt16(at, Math.round(value < 0 ? value * 0x8000 : value * 0x7fff), true);
      at += 2;
    }
  }
  return bytes;
}

/** A 16-bit PCM WAV file of the planes. */
export function wavBytes(planes: readonly Float32Array[], sampleRate: number): Uint8Array {
  const header = wavHeader(planes[0]?.length ?? 0, planes.length, sampleRate);
  const data = pcm16(planes);
  const bytes = new Uint8Array(header.length + data.length);
  bytes.set(header);
  bytes.set(data, header.length);
  return bytes;
}
