// Finding silence in sound (ADR 0091), shared by Audio Silence Remover and Auto Jump Cut: the
// loudest sample of every 10 ms, the parts worth keeping, and what is cut between them. Pure.

/** Silence is judged in windows of this many seconds. */
export const WINDOW = 0.01;

export const dbToGain = (db: number) => 10 ** (db / 20);

/** A stretch from `start` up to but not including `end`: samples, or seconds, as the caller says. */
export interface Span {
  start: number;
  end: number;
}

/**
 * Collects the loudest sample of every window while the sound streams by, so a long recording is
 * never held in memory. `add` takes pieces of any length, one array a channel; `peaks` gives one
 * number from 0 to 1 a window.
 */
export function createPeakMeter(sampleRate: number) {
  const window = Math.max(1, Math.round(sampleRate * WINDOW));
  const peaks: number[] = [];
  let filled = 0;
  let peak = 0;
  return {
    /** Samples in a window. */
    window,
    add(planes: readonly Float32Array[]) {
      const length = planes[0]?.length ?? 0;
      let at = 0;
      while (at < length) {
        const end = Math.min(length, at + window - filled);
        for (const plane of planes) {
          for (let i = at; i < end; i++) {
            const value = Math.abs(plane[i] ?? 0);
            if (value > peak) peak = value;
          }
        }
        filled += end - at;
        at = end;
        if (filled === window) {
          peaks.push(peak);
          filled = 0;
          peak = 0;
        }
      }
    },
    /** Every window, the last and shorter one included. */
    peaks(): Float32Array {
      return Float32Array.from(filled > 0 ? [...peaks, peak] : peaks);
    },
  };
}

export interface KeepRules {
  /** The loudest sample a silent window may hold, from 0 to 1. */
  level: number;
  /** A silent run inside at least this many windows long is cut. */
  minWindows: number;
  /** How much of a cut run is kept at each side of it, in the unit of `window`. */
  keep: number;
  /** The length of one window, and of the whole sound, in samples or seconds. */
  window: number;
  length: number;
  /** Kept before the first sound and after the last one. 0 cuts right up to them. */
  edge?: number;
}

/** The parts to keep, in order. None when every window is silent. */
export function spansToKeep(peaks: ArrayLike<number>, rules: KeepRules): Span[] {
  const { level, minWindows, keep, window, length, edge = 0 } = rules;
  const loud = (index: number) => (peaks[index] ?? 0) > level;
  let first = 0;
  while (first < peaks.length && !loud(first)) first++;
  if (first === peaks.length) return [];
  let last = peaks.length - 1;
  while (!loud(last)) last--;
  const spans: Span[] = [];
  let spanStart = Math.max(0, first * window - edge);
  let index = first;
  while (index <= last) {
    if (loud(index)) {
      index++;
      continue;
    }
    let runEnd = index;
    while (runEnd <= last && !loud(runEnd)) runEnd++;
    // Kept sides that would meet leave nothing to cut.
    if (runEnd - index >= minWindows && (runEnd - index) * window > 2 * keep) {
      spans.push({ start: spanStart, end: index * window + keep });
      spanStart = runEnd * window - keep;
    }
    index = runEnd;
  }
  spans.push({ start: spanStart, end: Math.min(length, (last + 1) * window + edge) });
  return spans;
}
