// What Online Timer, Stopwatch and Alarm Clock share (ADR 0088): times as text, and the alarm
// sounds, made from sine waves here instead of shipped as audio files. Pure: a sound is an array
// of samples; the page's ringer (apps/web/src/lib/runtime/ringer.ts) plays it.

const pad = (value: number) => String(value).padStart(2, "0");

/** A countdown as "4:59" or "1:05:09". It rounds up, so 0:01 stays until the last moment. */
export function countdownText(ms: number): string {
  const total = Math.ceil(Math.max(0, ms) / 1000);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor(total / 60) % 60;
  const seconds = total % 60;
  return hours > 0 ? `${hours}:${pad(minutes)}:${pad(seconds)}` : `${minutes}:${pad(seconds)}`;
}

/** A length of time in words: "7 h 20 min", "1 min 30 s", "45 s". At most two units, cut down. */
export function lengthText(ms: number): string {
  const total = Math.floor(Math.max(0, ms) / 1000);
  const units: [number, string][] = [
    [Math.floor(total / 86_400), "d"],
    [Math.floor(total / 3600) % 24, "h"],
    [Math.floor(total / 60) % 60, "min"],
    [total % 60, "s"],
  ];
  const first = units.findIndex(([value]) => value > 0);
  if (first === -1) return "0 s";
  return units
    .slice(first, first + 2)
    .filter(([value]) => value > 0)
    .map(([value, unit]) => `${value} ${unit}`)
    .join(" ");
}

/** The sounds a visitor can choose. */
export const SOUNDS = [
  { id: "bell", name: "Bell" },
  { id: "beeps", name: "Digital beeps" },
  { id: "chime", name: "Chime" },
  { id: "soft", name: "Soft pulse" },
] as const;

export type SoundId = (typeof SOUNDS)[number]["id"];

export const isSoundId = (value: unknown): value is SoundId =>
  SOUNDS.some((sound) => sound.id === value);

/** How loud, as the volume of the samples: 1 is as loud as the device's own volume allows. */
export const VOLUMES = [
  { id: "quiet", name: "Quiet", gain: 0.15 },
  { id: "medium", name: "Medium", gain: 0.45 },
  { id: "loud", name: "Loud", gain: 1 },
] as const;

export type VolumeId = (typeof VOLUMES)[number]["id"];

export const isVolumeId = (value: unknown): value is VolumeId =>
  VOLUMES.some((volume) => volume.id === value);

export const gainOf = (id: VolumeId): number =>
  VOLUMES.find((volume) => volume.id === id)?.gain ?? 1;

/** One round of a sound lasts this long; the ringer repeats it without a gap. */
export const SOUND_SECONDS = 2;

interface Note {
  /** Seconds from the start of the round. */
  at: number;
  seconds: number;
  /** Frequencies in hertz with their strength. */
  waves: readonly (readonly [number, number])[];
  /** A struck note dies away; a held one keeps its strength. */
  shape: "struck" | "held";
}

function notesOf(sound: SoundId): Note[] {
  if (sound === "beeps") {
    return [0, 0.2, 0.4, 0.6].map((at) => ({
      at,
      seconds: 0.11,
      waves: [
        [2093, 1],
        [4186, 0.3],
      ],
      shape: "held",
    }));
  }
  if (sound === "chime") {
    return [523.25, 659.25, 783.99, 1046.5].map((hertz, index) => ({
      at: index * 0.22,
      seconds: 1.1,
      waves: [
        [hertz, 1],
        [hertz * 2, 0.35],
      ],
      shape: "struck",
    }));
  }
  if (sound === "soft") {
    return [0, 1].map((at) => ({
      at,
      seconds: 0.7,
      waves: [
        [440, 1],
        [554.37, 0.6],
      ],
      shape: "held",
    }));
  }
  return [0, 1].map((at) => ({
    at,
    seconds: 0.95,
    waves: [
      [880, 1],
      [1760, 0.6],
      [2637, 0.35],
      [3520, 0.2],
    ],
    shape: "struck",
  }));
}

/** One round of a sound: mono samples from -0.9 to 0.9, silent at both ends so it loops cleanly. */
export function soundSamples(sound: SoundId, sampleRate: number): Float32Array<ArrayBuffer> {
  const samples = new Float32Array(Math.round(SOUND_SECONDS * sampleRate));
  // A few milliseconds in and out, so no note starts or ends with a click; soft notes swell.
  const edge = sound === "soft" ? 0.25 : 0.006;
  for (const note of notesOf(sound)) {
    const from = Math.round(note.at * sampleRate);
    const length = Math.round(note.seconds * sampleRate);
    for (let i = 0; i < length && from + i < samples.length; i += 1) {
      const t = i / sampleRate;
      const fade = Math.min(1, t / edge, (note.seconds - t) / edge);
      const strength = note.shape === "struck" ? Math.exp((-4 * t) / note.seconds) : 1;
      let value = 0;
      for (const [hertz, part] of note.waves) value += part * Math.sin(2 * Math.PI * hertz * t);
      samples[from + i] = (samples[from + i] ?? 0) + value * fade * strength;
    }
  }
  let peak = 0;
  for (const value of samples) peak = Math.max(peak, Math.abs(value));
  return samples.map((value) => (value / peak) * 0.9);
}
