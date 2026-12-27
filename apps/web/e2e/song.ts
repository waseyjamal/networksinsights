import { readFileSync } from "node:fs";

// A short "song" whose parts are known, for Vocal Remover (ADR 0102): the public domain speech
// fixture as the voice, over music made here from plucked chords, a bass and a hi-hat. A spec mixes
// the two, lets the tool take them apart, and compares each result with the part it should be.

export const SONG_RATE = 44_100;
export type Planes = [Float32Array, Float32Array];

/** The speech fixture (24 kHz mono, 16-bit) at 44.1 kHz, by straight lines between its samples. */
function speech(length: number): Float32Array {
  const wav = readFileSync(new URL("./fixtures/speech-13s.wav", import.meta.url));
  const at = (i: number) =>
    44 + i * 2 + 2 <= wav.length ? wav.readInt16LE(44 + i * 2) / 32768 : 0;
  const step = wav.readUInt32LE(24) / SONG_RATE;
  return Float32Array.from({ length }, (_, i) => {
    const place = i * step;
    const whole = Math.floor(place);
    return at(whole) + (at(whole + 1) - at(whole)) * (place - whole);
  });
}

/** Four chords, two seconds each: every half second plucked again, with a bass and a hi-hat. */
function band(length: number): Planes {
  const chords = [
    [220, 261.63, 329.63],
    [174.61, 220, 261.63],
    [261.63, 329.63, 392],
    [196, 246.94, 293.66],
  ];
  const out: Planes = [new Float32Array(length), new Float32Array(length)];
  let state = 7;
  for (let i = 0; i < length; i++) {
    const time = i / SONG_RATE;
    const chord = chords[Math.floor(time / 2) % chords.length] ?? [];
    const beat = time % 0.5;
    const pluck = Math.min(1, beat * 200) * Math.exp(-beat * 5);
    let left = 0;
    let right = 0;
    for (const [n, hz] of chord.entries()) {
      let tone = 0;
      for (let h = 1; h <= 8; h++) tone += Math.sin(2 * Math.PI * hz * h * time) / h ** 1.5;
      left += tone * (1 - n * 0.25);
      right += tone * (0.5 + n * 0.25);
    }
    const bass = Math.sin((Math.PI * (chord[0] ?? 0) * time) / 1) * Math.exp(-beat * 3);
    state = (Math.imul(state, 1103515245) + 12345) >>> 0;
    const hat = ((state / 2 ** 32) * 2 - 1) * Math.exp(-(time % 0.25) * 60);
    out[0][i] = 0.07 * left * pluck + 0.12 * bass + 0.05 * hat;
    out[1][i] = 0.07 * right * pluck + 0.12 * bass + 0.05 * hat;
  }
  return out;
}

/** The parts and their sum. */
export function makeSong(seconds: number): { voice: Planes; music: Planes; mix: Planes } {
  const length = Math.round(seconds * SONG_RATE);
  const voice = speech(length);
  const music = band(length);
  const sum = (plane: Float32Array) => plane.map((value, i) => value + (voice[i] ?? 0));
  return { voice: [voice, voice], music, mix: [sum(music[0]), sum(music[1])] };
}

/** How far `found` is from `truth`, in dB: the part's energy over the energy of the difference. */
export function closeness(found: ArrayLike<number>, truth: ArrayLike<number>): number {
  let kept = 0;
  let off = 0;
  for (let i = 0; i < truth.length; i++) {
    const value = truth[i] ?? 0;
    kept += value ** 2;
    off += ((found[i] ?? 0) - value) ** 2;
  }
  return 10 * Math.log10(kept / (off || 1e-30));
}
