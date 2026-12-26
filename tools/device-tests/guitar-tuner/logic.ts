// Pure logic of "Guitar and Ukulele Tuner": the tunings, notes and cents, the pitch of a block of
// samples (the McLeod pitch method, our own code), what to tell the player, and the sound of a
// plucked string. No DOM, no network and no top-level statements (docs/tool-contract.md). ui.tsx asks
// the browser for the microphone; the page may ask only because its manifest grants `microphone` for
// this page alone (ADR 0101).

/** The pitch of the A above middle C, in hertz: 440 unless the player tunes to something else. */
export const A4 = { min: 430, max: 450, usual: 440 } as const;

/** Strings are MIDI note numbers, from the one nearest the player's face to the one nearest the floor. */
export const TUNINGS = {
  guitar: { label: "Guitar, standard", strings: [40, 45, 50, 55, 59, 64], flats: false },
  dropD: { label: "Guitar, drop D", strings: [38, 45, 50, 55, 59, 64], flats: false },
  halfDown: { label: "Guitar, half step down", strings: [39, 44, 49, 54, 58, 63], flats: true },
  openG: { label: "Guitar, open G", strings: [38, 43, 50, 55, 59, 62], flats: false },
  dadgad: { label: "Guitar, DADGAD", strings: [38, 45, 50, 55, 57, 62], flats: false },
  bass4: { label: "Bass, 4 strings", strings: [28, 33, 38, 43], flats: false },
  bass5: { label: "Bass, 5 strings", strings: [23, 28, 33, 38, 43], flats: false },
  ukulele: { label: "Ukulele, high G", strings: [67, 60, 64, 69], flats: false },
  ukuleleLowG: { label: "Ukulele, low G", strings: [55, 60, 64, 69], flats: false },
  ukuleleBaritone: { label: "Ukulele, baritone", strings: [50, 55, 59, 64], flats: false },
  chromatic: { label: "Any note (chromatic)", strings: [], flats: false },
} as const satisfies Record<string, { label: string; strings: readonly number[]; flats: boolean }>;

export type TuningId = keyof typeof TUNINGS;

/** What the tool accepts. Keep it in step with `input` in tool.config.ts. */
export interface Input {
  tuning: TuningId;
  a4: number;
}

const SHARPS = ["C", "C♯", "D", "D♯", "E", "F", "F♯", "G", "G♯", "A", "A♯", "B"] as const;
const FLATS = ["C", "D♭", "D", "E♭", "E", "F", "G♭", "G", "A♭", "A", "B♭", "B"] as const;

/** `E2`, `B♭3`: a note with its octave. */
export function noteName(midi: number, flats = false): string {
  const names = flats ? FLATS : SHARPS;
  return `${names[((midi % 12) + 12) % 12]}${Math.floor(midi / 12) - 1}`;
}

export const hertzOf = (midi: number, a4: number): number => a4 * 2 ** ((midi - 69) / 12);

/** How far a pitch is from a note, in cents: 100 to a semitone, negative when it is too low. */
export const centsFrom = (hz: number, midi: number, a4: number): number =>
  1200 * Math.log2(hz / hertzOf(midi, a4));

/** A4 as typed, or null when it is not a number the tuner takes. */
export function readA4(text: string): number | null {
  const value = Number(text.trim().replace(",", "."));
  return text.trim() !== "" && value >= A4.min && value <= A4.max ? value : null;
}

/** The lowest and highest pitch looked for: under a bass's low B, over any fretted note. */
export const RANGE = { min: 27, max: 1300 } as const;

/** Quieter than this (root mean square, full scale 1) is the room, not a string. */
export const QUIETEST = 0.002;

/** How alike a string's sound is from one period to the next; noise and chords stay below it. */
export const CLEAREST = 0.85;

/** The samples the tuner listens to at a time: 171 ms at 48 kHz, five periods of a low B. */
export const BLOCK = 8192;

/** Samples with the running total of their energy, so a lag costs one multiplication a sample. */
interface Sound {
  samples: Float32Array;
  energy: Float64Array;
}

function soundOf(samples: Float32Array): Sound {
  const energy = new Float64Array(samples.length + 1);
  let total = 0;
  for (let index = 0; index < samples.length; index += 1) {
    const value = samples[index] as number;
    total += value * value;
    energy[index + 1] = total;
  }
  return { samples, energy };
}

/** How alike the sound is to itself moved by `lag` samples: 1 is the same, 0 is unrelated. */
function likeness({ samples, energy }: Sound, lag: number, most = samples.length): number {
  const overlap = Math.min(most, samples.length - lag);
  let product = 0;
  for (let index = 0; index < overlap; index += 1) {
    product += (samples[index] as number) * (samples[index + lag] as number);
  }
  const both =
    (energy[overlap] as number) + (energy[lag + overlap] as number) - (energy[lag] as number);
  return both > 0 ? (2 * product) / both : 0;
}

/** The top of the parabola through three neighbours: how far it is from the middle one, and its height. */
function summit(left: number, middle: number, right: number): { shift: number; height: number } {
  const bend = left - 2 * middle + right;
  if (bend >= 0) return { shift: 0, height: middle };
  const shift = (left - right) / (2 * bend);
  return { shift, height: middle - ((left - right) * shift) / 4 };
}

/** The best lag within `spread` samples of `near`, between samples, or null when it is at an edge. */
function bestLag(sound: Sound, near: number, spread: number) {
  const from = Math.max(1, Math.round(near - spread) - 1);
  const to = Math.round(near + spread) + 1;
  const values: number[] = [];
  for (let lag = from; lag <= to; lag += 1) values.push(likeness(sound, lag));
  let top = 1;
  for (let index = 1; index < values.length - 1; index += 1) {
    if ((values[index] ?? 0) > (values[top] ?? 0)) top = index;
  }
  const [left = 0, middle = 0, right = 0] = values.slice(top - 1, top + 2);
  if (middle < left || middle < right) return null;
  const { shift, height } = summit(left, middle, right);
  return { lag: from + top + shift, height };
}

/** Every `factor` samples averaged into one, after a first smoothing, so high harmonics do not fold. */
function thinned(samples: Float32Array, factor: number): Float32Array {
  const result = new Float32Array(Math.floor(samples.length / factor));
  const reach = factor * 2;
  for (let index = 0; index < result.length; index += 1) {
    let sum = 0;
    let count = 0;
    for (let at = index * factor; at < index * factor + reach && at < samples.length; at += 1) {
      sum += samples[at] ?? 0;
      count += 1;
    }
    result[index] = sum / count;
  }
  return result;
}

/** The strength and phase of one frequency in a stretch of samples, faded in and out. */
function toneAt(samples: Float32Array, from: number, size: number, step: number) {
  const turnCos = Math.cos(step);
  const turnSin = Math.sin(step);
  const fadeCos = Math.cos((2 * Math.PI) / size);
  const fadeSin = Math.sin((2 * Math.PI) / size);
  let cos = 1;
  let sin = 0;
  let edgeCos = 1;
  let edgeSin = 0;
  let real = 0;
  let imaginary = 0;
  for (let index = 0; index < size; index += 1) {
    const value = (samples[from + index] as number) * (0.5 - 0.5 * edgeCos);
    real += value * cos;
    imaginary -= value * sin;
    const nextCos = cos * turnCos - sin * turnSin;
    sin = sin * turnCos + cos * turnSin;
    cos = nextCos;
    const nextEdge = edgeCos * fadeCos - edgeSin * fadeSin;
    edgeSin = edgeSin * fadeCos + edgeCos * fadeSin;
    edgeCos = nextEdge;
  }
  return { size: Math.hypot(real, imaginary), phase: Math.atan2(imaginary, real) };
}

/**
 * A pitch that is nearly right, made exact: how far the first harmonics have turned between two
 * moments, against how far they would have turned at that pitch. Fading each stretch in and out keeps
 * the harmonics apart, so this holds for a low string that rings only a few times in the block.
 */
function sharpened(samples: Float32Array, rate: number, near: number): number {
  const apart = Math.floor(samples.length / 4);
  const size = samples.length - apart;
  let sum = 0;
  let weight = 0;
  for (let harmonic = 1; harmonic <= 4 && harmonic * near < rate * 0.45; harmonic += 1) {
    const step = (2 * Math.PI * near * harmonic) / rate;
    const early = toneAt(samples, 0, size, step);
    const late = toneAt(samples, apart, size, step);
    let turned = late.phase - early.phase - step * apart;
    turned -= 2 * Math.PI * Math.round(turned / (2 * Math.PI));
    const counts = early.size * late.size * harmonic;
    sum += (counts * turned) / (apart * harmonic);
    weight += counts;
  }
  return weight > 0 ? near + ((sum / weight) * rate) / (2 * Math.PI) : near;
}

export interface Pitch {
  hz: number;
  /** 0 to 1: how steady the sound is. */
  clarity: number;
}

/**
 * The pitch of a block of samples, or null for silence, noise and chords. The first look is at a
 * thinned copy, which makes it cheap enough for a phone; the period found is then measured on the
 * samples themselves, and made exact from the phase of its harmonics.
 */
export function pitchOf(block: ArrayLike<number>, rate: number): Pitch | null {
  let mean = 0;
  for (let index = 0; index < block.length; index += 1) mean += (block[index] ?? 0) / block.length;
  const samples = new Float32Array(block.length);
  let energy = 0;
  for (let index = 0; index < block.length; index += 1) {
    const value = (block[index] ?? 0) - mean;
    samples[index] = value;
    energy += value * value;
  }
  if (!(Math.sqrt(energy / block.length) >= QUIETEST)) return null;

  const factor = Math.max(1, Math.round(rate / 12_000));
  const sound = soundOf(samples);
  const thin = soundOf(thinned(samples, factor));
  const longest = Math.min(
    Math.floor(thin.samples.length / 2),
    Math.ceil(rate / factor / RANGE.min),
  );
  const curve: number[] = [];
  for (let lag = 0; lag <= longest; lag += 1) curve.push(likeness(thin, lag, longest * 2));

  // The top of each hill between two crossings of zero; the first one nearly as high as the highest
  // is the period, and the later ones are its multiples.
  const tops: { lag: number; height: number }[] = [];
  let hill = 0;
  let started = false;
  for (let lag = 1; lag < longest; lag += 1) {
    const value = curve[lag] ?? 0;
    if (value <= 0) {
      started = true;
      if (hill > 0) tops.push({ lag: hill, height: curve[hill] ?? 0 });
      hill = 0;
    } else if (started && value >= (curve[lag + 1] ?? 0) && value > (curve[lag - 1] ?? 0)) {
      if (hill === 0 || value > (curve[hill] ?? 0)) hill = lag;
    }
  }
  if (hill > 0) tops.push({ lag: hill, height: curve[hill] ?? 0 });
  const highest = tops.reduce((most, top) => Math.max(most, top.height), 0);
  const first = tops.find((top) => top.height >= 0.9 * highest);
  if (!first || highest < CLEAREST * 0.9) return null;

  const start = bestLag(sound, first.lag * factor, factor + 1);
  if (!start || start.height < CLEAREST) return null;
  const hz = sharpened(samples, rate, rate / start.lag);
  return hz >= RANGE.min && hz <= RANGE.max ? { hz, clarity: Math.min(1, start.height) } : null;
}

/** One pitch heard, and when (ms). */
export interface Heard {
  time: number;
  hz: number;
}

/** A pitch stays on the page this long after the string has died away. */
export const HOLD_MS = 1500;
const STEADY_MS = 450;

/**
 * Adds a pitch to those of the last moment. A jump of more than a semitone is another string, so what
 * was heard before it is forgotten.
 */
export function addHeard(heard: readonly Heard[], next: Heard): Heard[] {
  const last = heard.at(-1);
  if (last && Math.abs(1200 * Math.log2(next.hz / last.hz)) > 100) return [next];
  return [...heard, next].filter((one) => next.time - one.time <= STEADY_MS);
}

/** The middle one of the pitches heard: one odd reading does not move the needle. */
export function steadyPitch(heard: readonly Heard[]): number | null {
  if (heard.length < 2) return null;
  const sorted = heard.map((one) => one.hz).sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  const high = sorted[middle] ?? 0;
  return sorted.length % 2 === 1 ? high : (high + (sorted[middle - 1] ?? 0)) / 2;
}

/** Within this many cents of its note a string is in tune: closer than most ears can tell. */
export const IN_TUNE = 5;

export interface Advice {
  /** The string's place in the tuning, or null for a chromatic note. */
  string: number | null;
  midi: number;
  note: string;
  cents: number;
  state: "in-tune" | "low" | "high";
  text: string;
}

/** What to do with the string heard. `chosen` is the string the player picked, or null for the nearest. */
export function adviceFor(hz: number, { tuning, a4 }: Input, chosen: number | null): Advice {
  const { strings, flats }: { strings: readonly number[]; flats: boolean } = TUNINGS[tuning];
  let string: number | null = null;
  let midi = Math.round(69 + 12 * Math.log2(hz / a4));
  if (strings.length > 0) {
    const nearest = strings.reduce(
      (best, one, index) =>
        Math.abs(centsFrom(hz, one, a4)) < Math.abs(centsFrom(hz, strings[best] ?? 0, a4))
          ? index
          : best,
      0,
    );
    string = chosen !== null && chosen < strings.length ? chosen : nearest;
    midi = strings[string] ?? midi;
  }
  const cents = centsFrom(hz, midi, a4);
  const note = noteName(midi, flats);
  const state = Math.abs(cents) <= IN_TUNE ? "in-tune" : cents < 0 ? "low" : "high";
  const turn = state === "low" ? "Tighten the string." : "Loosen the string.";
  const away = Math.round(Math.abs(cents));
  const distance =
    away >= 100
      ? `about ${Math.round(away / 100)} ${Math.round(away / 100) === 1 ? "semitone" : "semitones"}`
      : `${away} ${away === 1 ? "cent" : "cents"}`;
  const text =
    state === "in-tune"
      ? `${note} is in tune.`
      : `${distance} too ${state} for ${note}. ${turn}`.replace(/^a/, "A");
  return { string, midi, note, cents, state, text };
}

/** Where the needle stands, 0 to 100: 50 cents low at the left, in tune in the middle. */
export const needleAt = (cents: number): number => Math.min(100, Math.max(0, 50 + cents));

/** `-12`, `0`, `+7`: the cents shown, whole. */
export function centsText(cents: number): string {
  const whole = Math.round(cents);
  return whole > 0 ? `+${whole}` : whole < 0 ? `−${-whole}` : "0";
}

/** `String 6, E2`: guitar strings are counted from the thinnest, which is the last in the list. */
export const stringLabel = (tuning: TuningId, index: number): string => {
  const { strings, flats }: { strings: readonly number[]; flats: boolean } = TUNINGS[tuning];
  return `String ${strings.length - index}, ${noteName(strings[index] ?? 0, flats)}`;
};

/** How long the sound of a string is played, in seconds. */
export const PLUCK_SECONDS = 2.5;

/** The sound of a plucked string: harmonics that fade, the high ones first. No recording, no file. */
export function pluck(hz: number, rate: number, seconds: number): Float32Array<ArrayBuffer> {
  const samples = new Float32Array(Math.round(rate * seconds));
  const fadeIn = rate * 0.004;
  const fadeOut = rate * 0.05;
  for (let harmonic = 1; harmonic <= 8 && harmonic * hz < rate / 2; harmonic += 1) {
    // Each sample of a fading sine follows from the two before it, which costs no sine at all.
    const step = (2 * Math.PI * hz * harmonic) / rate;
    const fall = Math.exp(-(0.8 + 0.5 * harmonic) / rate);
    const turn = 2 * fall * Math.cos(step);
    const fade = fall * fall;
    let before = 0;
    let now = (0.32 / harmonic) * fall * Math.sin(step);
    for (let index = 1; index < samples.length; index += 1) {
      samples[index] = (samples[index] as number) + now;
      const next = turn * now - fade * before;
      before = now;
      now = next;
    }
  }
  for (let index = 0; index < samples.length; index += 1) {
    const edge = Math.min(1, index / fadeIn, (samples.length - index) / fadeOut);
    samples[index] = (samples[index] ?? 0) * edge;
  }
  return samples;
}

/** What the browser is asked for: the sound as it is, since processing made for speech bends a note. */
export const LISTEN = {
  video: false,
  audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
} as const;
