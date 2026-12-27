// Pure logic of "Auto Jump Cut": the pauses found in the sound, which of them are cut, and where
// every picture and every sample goes once they are, with no DOM, no network and no top-level
// statements (docs/tool-contract.md). Finding silence is shared with Audio Silence Remover and the
// video rules with the other video tools (ADR 0091); worker.ts decodes and encodes with Mediabunny
// and the browser's WebCodecs (ADR 0061).

import { dbToGain, type Span, spansToKeep, WINDOW } from "@networksinsights/tool-sdk/silence";
import { AUDIO_RATE, type Offer, type VideoProbe } from "@networksinsights/tool-sdk/video";

export const LIMITS = {
  /** 500 MB per video. The new file is built in memory. */
  maxInputBytes: 500 * 1024 * 1024,
  maxFiles: 1,
  maxSeconds: 600,
} as const;

export const RANGES = {
  /** Sound quieter than this, in dB below full scale, counts as a pause. */
  threshold: { min: -70, max: -10 },
  /** The shortest pause that is cut, in seconds. */
  pause: { min: 0.2, max: 10 },
  /** Kept at each side of a cut, in seconds, so no word is clipped. */
  padding: { min: 0, max: 1 },
} as const;

export const DEFAULTS = { threshold: -40, pause: 0.5, padding: 0.12 } as const;

/** Kept for the manifest's input schema: the choices a visitor makes. */
export interface Input {
  threshold: number;
  pause: number;
  padding: number;
}

/** What listening to the whole video gives: the loudest sample of every 10 ms. */
export interface Loudness {
  peaks: Float32Array;
}

export type Job =
  | { kind: "probe"; file: Blob }
  | { kind: "listen"; file: Blob }
  | {
      kind: "cut";
      file: Blob;
      keep: Span[];
      offer: Offer;
      width: number;
      height: number;
    };

export type JobResult =
  | { kind: "probe"; probe: VideoProbe }
  | { kind: "listen"; peaks: Float32Array }
  | { kind: "cut"; blob: Blob; durationSeconds: number; width: number; height: number };

export const MESSAGES = {
  noSound:
    "This video has no sound, so there are no pauses to find. Video Trimmer can cut it by hand.",
  silent:
    "The whole video is quieter than the pause level. Lower the level, for example to -60 dB.",
  noCuts:
    "No pause is long and quiet enough for a cut. Raise the pause level a little, or allow shorter pauses.",
  allKept: "Every cut is switched off, so the video would stay as it is. Tick at least one.",
  range: (min: number, max: number, unit: string) => `Type a number from ${min} to ${max} ${unit}.`,
  noCanvas:
    "Your browser cannot draw video pictures in the background, which this tool needs. A recent Chrome, Edge or Firefox on a computer can.",
  failed: "This video could not be cut.",
} as const;

export function checkSettings(input: Input) {
  const problems: Partial<Record<keyof Input, string>> = {};
  for (const key of ["threshold", "pause", "padding"] as const) {
    const { min, max } = RANGES[key];
    const value = input[key];
    if (!Number.isFinite(value) || value < min || value > max)
      problems[key] = MESSAGES.range(min, max, key === "threshold" ? "dB" : "seconds");
  }
  return problems;
}

/**
 * A pause level that suits this recording: a third of the way from its quietest moments to its
 * loud ones, so a steady hum still counts as silence, but always at least 20 dB under the loud
 * ones, so quiet words do not.
 */
export function suggestLevel(peaks: ArrayLike<number>): number {
  if (peaks.length === 0) return DEFAULTS.threshold;
  const sorted = Float32Array.from(peaks).sort();
  const db = (share: number) => {
    const value = sorted[Math.min(sorted.length - 1, Math.floor(share * sorted.length))] ?? 0;
    return Math.max(RANGES.threshold.min, 20 * Math.log10(Math.max(1e-6, value)));
  };
  const quiet = db(0.05);
  const loud = db(0.95);
  const level = Math.min(quiet + (loud - quiet) / 3, loud - 20);
  return Math.round(Math.max(-60, Math.min(-15, level)));
}

/** Cuts shorter than this, in seconds, would only make the picture jump. */
const MIN_CUT = 0.05;

/**
 * The stretches to cut out, in seconds: pauses inside the video without the padding at each side,
 * and the silence before the first and after the last sound. Null when everything is silent.
 */
export function findCuts(
  peaks: ArrayLike<number>,
  durationSeconds: number,
  { threshold, pause, padding }: Input,
): Span[] | null {
  const kept = spansToKeep(peaks, {
    level: dbToGain(threshold),
    minWindows: Math.round(pause / WINDOW),
    keep: padding,
    edge: padding,
    window: WINDOW,
    length: Math.max(durationSeconds, peaks.length * WINDOW),
  });
  if (kept.length === 0) return null;
  const cuts: Span[] = [];
  // Both ends follow the same rule as a pause inside: only a long enough silence is cut.
  let at = 0;
  if ((kept[0]?.start ?? 0) + padding < pause) at = kept[0]?.end ?? 0;
  for (const span of at === 0 ? kept : kept.slice(1)) {
    cuts.push({ start: at, end: span.start });
    at = span.end;
  }
  // The sound may end a moment before the picture: that is no pause.
  const soundEnd = peaks.length * WINDOW;
  if (soundEnd - at >= pause - padding || durationSeconds - at >= pause)
    cuts.push({ start: at, end: durationSeconds });
  return cuts.filter((cut) => cut.end - cut.start >= MIN_CUT);
}

/** What stays when these stretches, in order, are cut out. */
export function keptParts(cuts: readonly Span[], durationSeconds: number): Span[] {
  const out: Span[] = [];
  let at = 0;
  for (const cut of cuts) {
    if (cut.start > at) out.push({ start: at, end: cut.start });
    at = Math.max(at, cut.end);
  }
  if (durationSeconds > at) out.push({ start: at, end: durationSeconds });
  return out;
}

export const totalOf = (spans: readonly Span[]) =>
  spans.reduce((sum, span) => sum + span.end - span.start, 0);

/** Where to go on playing: the end of the cut `seconds` is in, or null outside every cut. */
export function skipTo(cuts: readonly Span[], seconds: number): number | null {
  const cut = cuts.find((one) => seconds >= one.start && seconds < one.end - 0.02);
  return cut ? cut.end : null;
}

export interface Placed {
  /** Where the picture goes in the new video, and for how long, in seconds. */
  at: number;
  duration: number;
}

/** Shorter than this a picture is not seen, and some players stumble over it. */
const MIN_PICTURE = 0.004;

/**
 * Tells where a picture shown from `from` to `to` goes in the new video. Usually one place; none
 * inside a cut; two when a cut is shorter than the picture. Ask in the order of the pictures.
 */
export function createPlacer(keep: readonly Span[]) {
  const starts: number[] = [];
  let total = 0;
  for (const span of keep) {
    starts.push(total);
    total += span.end - span.start;
  }
  let index = 0;
  return (from: number, to: number): Placed[] => {
    while (index < keep.length && (keep[index]?.end ?? 0) <= from) index++;
    const out: Placed[] = [];
    for (let i = index; i < keep.length; i++) {
      const span = keep[i];
      if (!span || span.start >= to) break;
      const start = Math.max(from, span.start);
      const duration = Math.min(to, span.end) - start;
      const at = (starts[i] ?? 0) + start - span.start;
      // What is skipped here stays covered by the picture before it.
      if (duration >= MIN_PICTURE || at === 0) out.push({ at, duration });
    }
    return out;
  };
}

/** The sound fades out before a cut and in after it over this many samples: 5 ms, no click. */
export const FADE = AUDIO_RATE / 200;

/**
 * Cuts 48 kHz stereo sound the same way as the pictures. Pieces go in one after the other from
 * time 0; what comes back is the kept sound, to be joined without a gap.
 */
export function createSoundCutter(keep: readonly Span[]) {
  // Rounding the places in the new video, not the lengths, keeps picture and sound together
  // however many cuts there are.
  let total = 0;
  const spans = keep.map((span) => {
    const start = Math.round(span.start * AUDIO_RATE);
    const before = Math.round(total * AUDIO_RATE);
    total += span.end - span.start;
    return { start, end: start + Math.round(total * AUDIO_RATE) - before };
  });
  let position = 0;
  let index = 0;
  return (left: Float32Array, right: Float32Array): [Float32Array, Float32Array][] => {
    const from = position;
    const to = from + left.length;
    position = to;
    const out: [Float32Array, Float32Array][] = [];
    while (index < spans.length && (spans[index]?.end ?? 0) <= from) index++;
    for (let i = index; i < spans.length; i++) {
      const span = spans[i];
      if (!span || span.start >= to) break;
      const start = Math.max(from, span.start);
      const end = Math.min(to, span.end);
      if (end <= start) continue;
      const pair: [Float32Array, Float32Array] = [
        left.slice(start - from, end - from),
        right.slice(start - from, end - from),
      ];
      const fadesIn = span.start > 0;
      const fadesOut = i < spans.length - 1;
      for (let at = start; at < end; at++) {
        const inside = Math.min(
          fadesIn ? at - span.start : FADE,
          fadesOut ? span.end - 1 - at : FADE,
        );
        if (inside >= FADE) {
          // Straight to the fade at the end, if there is one.
          if (!fadesOut || end <= span.end - FADE) break;
          at = Math.max(at, span.end - FADE - 1);
          continue;
        }
        const gain = Math.max(0, inside) / FADE;
        for (const plane of pair) plane[at - start] = (plane[at - start] ?? 0) * gain;
      }
      out.push(pair);
    }
    return out;
  };
}

/** The loudest of the peaks in each of `columns` equal parts, for drawing the waveform. */
export function columnsOf(peaks: ArrayLike<number>, columns: number): number[] {
  return Array.from({ length: columns }, (_, column) => {
    const from = Math.floor((column * peaks.length) / columns);
    const to = Math.max(from + 1, Math.floor(((column + 1) * peaks.length) / columns));
    let peak = 0;
    for (let i = from; i < to; i++) peak = Math.max(peak, peaks[i] ?? 0);
    return Math.min(1, peak);
  });
}
