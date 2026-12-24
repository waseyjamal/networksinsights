// How high the bars stand (ADR 0091): the strength of the sound in bands from low to high, for
// every picture of the video. A plain radix-2 Fourier transform, written for this tool. Pure.

import { AUDIO_RATE } from "@networksinsights/tool-sdk/video";

/** Pictures a second in the new video. */
export const FPS = 30;
export const BANDS = 40;
/** Samples looked at for one picture: 43 ms. */
const WINDOW = 2048;
const LOWEST = 60;
const HIGHEST = 12_000;

/** The strength of each frequency in `WINDOW` samples, from 0 Hz to half the sample rate. */
export function createTransform(size: number) {
  const bits = Math.log2(size);
  const reversed = Uint32Array.from({ length: size }, (_, i) => {
    let out = 0;
    for (let b = 0; b < bits; b++) if (i & (1 << b)) out |= 1 << (bits - 1 - b);
    return out;
  });
  const cos = Float64Array.from({ length: size / 2 }, (_, i) => Math.cos((2 * Math.PI * i) / size));
  const sin = Float64Array.from({ length: size / 2 }, (_, i) => Math.sin((2 * Math.PI * i) / size));
  // A Hann window, so a steady tone does not spill into every band.
  const shape = Float64Array.from(
    { length: size },
    (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / size),
  );
  const real = new Float64Array(size);
  const imaginary = new Float64Array(size);
  /** `sampleAt(i)` gives the i-th sample. The result is 1 for a tone at full scale. */
  return (sampleAt: (index: number) => number, out: Float64Array) => {
    for (let i = 0; i < size; i++) {
      const from = reversed[i] ?? 0;
      real[i] = sampleAt(from) * (shape[from] ?? 0);
      imaginary[i] = 0;
    }
    for (let half = 1; half < size; half *= 2) {
      const step = size / (2 * half);
      for (let start = 0; start < size; start += 2 * half) {
        for (let k = 0; k < half; k++) {
          const a = start + k;
          const b = a + half;
          const c = cos[k * step] ?? 0;
          const s = sin[k * step] ?? 0;
          const br = real[b] ?? 0;
          const bi = imaginary[b] ?? 0;
          const tr = br * c + bi * s;
          const ti = bi * c - br * s;
          real[b] = (real[a] ?? 0) - tr;
          imaginary[b] = (imaginary[a] ?? 0) - ti;
          real[a] = (real[a] ?? 0) + tr;
          imaginary[a] = (imaginary[a] ?? 0) + ti;
        }
      }
    }
    for (let i = 0; i < size / 2; i++)
      out[i] = (4 / size) * Math.hypot(real[i] ?? 0, imaginary[i] ?? 0);
  };
}

/** The first and the last transform place of each band; the bands widen like musical notes. */
export function bandEdges(bands: number, rate = AUDIO_RATE, size = WINDOW): [number, number][] {
  const place = (hertz: number) => (hertz * size) / rate;
  let from = Math.round(place(LOWEST));
  return Array.from({ length: bands }, (_, band) => {
    const top = LOWEST * (HIGHEST / LOWEST) ** ((band + 1) / bands);
    const to = Math.max(from + 1, Math.round(place(top)));
    const edge: [number, number] = [from, to];
    from = to;
    return edge;
  });
}

/**
 * Listens to 48 kHz stereo sound piece by piece and gives one row of BANDS heights, 0 to 255, for
 * every picture. Bars jump up at once and sink slowly, as a level meter does.
 */
export function createSpectrum() {
  const transform = createTransform(WINDOW);
  const edges = bandEdges(BANDS);
  const strength = new Float64Array(WINDOW / 2);
  const ring = new Float32Array(WINDOW);
  const rows: number[] = [];
  const level = new Float64Array(BANDS);
  let heard = 0;
  const row = () => {
    transform((i) => ring[(heard + i) % WINDOW] ?? 0, strength);
    for (const [band, [from, to]] of edges.entries()) {
      let peak = 0;
      for (let i = from; i < to; i++) peak = Math.max(peak, strength[i] ?? 0);
      // High notes are naturally weaker: about 3 dB more for each octave evens the bars out.
      const octave = Math.log2((from + to) / 2 / ((edges[0]?.[0] ?? 1) + 0.5));
      const db = 20 * Math.log10(Math.max(1e-6, peak)) + 3 * octave;
      const height = Math.max(0, Math.min(1, (db + 62) / 56));
      level[band] = Math.max(height, (level[band] ?? 0) * 0.86);
      rows.push(Math.round((level[band] ?? 0) * 255));
    }
  };
  const every = AUDIO_RATE / FPS;
  return {
    add(left: Float32Array, right: Float32Array) {
      for (let i = 0; i < left.length; i++) {
        if (heard % every === 0) row();
        ring[heard % WINDOW] = ((left[i] ?? 0) + (right[i] ?? 0)) / 2;
        heard++;
      }
    },
    rows: () => Uint8Array.from(rows),
  };
}
