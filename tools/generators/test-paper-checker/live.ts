// The camera sees the same sheet many times. This decides when a sheet has been read well enough to
// count, and that it counts once. Pure.

import { differences, packBits } from "./marking";
import type { Reading } from "./reader";
import { sameSpec } from "./sheet";

export interface Live {
  last: Reading | null;
  /** Pictures of the sheet that is seen now. */
  seen: number;
  /** The sheet that was counted and is still in front of the camera. */
  done: Reading | null;
  /** Pictures without a sheet since then. */
  gone: number;
}

export const startLive = (): Live => ({ last: null, seen: 0, done: null, gone: 0 });

/** Pictures without a sheet after which it is taken to have left. */
const GONE = 3;
/** Pictures after which a sheet counts though a few answers waver; those go to the teacher. */
const ENOUGH = 6;

const apart = (a: Reading, b: Reading) => differences(packBits(a.answers), packBits(b.answers));

/** Two readings of one sheet, though not every mark was read alike. */
const isSame = (a: Reading, b: Reading) =>
  sameSpec(a.spec, b.spec) &&
  (a.roll === b.roll || a.roll.includes("?") || b.roll.includes("?")) &&
  apart(a, b) <= Math.max(2, a.spec.questions * 0.1);

/** What one more picture says: `ready` is a sheet that counts now. */
export function look(live: Live, reading: Reading | null): { live: Live; ready: Reading | null } {
  if (!reading) {
    const gone = live.gone + 1;
    return {
      live: gone >= GONE ? { ...startLive(), gone } : { ...live, gone },
      ready: null,
    };
  }
  if (live.done && isSame(live.done, reading)) return { live: { ...live, gone: 0 }, ready: null };
  const before = live.last && isSame(live.last, reading) ? live.last : null;
  const seen = before ? live.seen + 1 : 1;
  const next = { last: reading, seen, done: null, gone: 0 };
  if (!before) return { live: next, ready: null };
  const alike =
    before.roll === reading.roll && before.set === reading.set && apart(before, reading) === 0;
  if (!alike && seen < ENOUGH) return { live: next, ready: null };
  const wavers = reading.answers.flatMap((bits, question) =>
    bits !== before.answers[question] ? [question] : [],
  );
  const ready: Reading = {
    ...reading,
    roll: [...reading.roll].map((digit, i) => (digit === before.roll[i] ? digit : "?")).join(""),
    set: reading.set === before.set ? reading.set : -1,
    doubts: [...new Set([...reading.doubts, ...before.doubts, ...wavers])].sort((a, b) => a - b),
  };
  return { live: { last: null, seen: 0, done: ready, gone: 0 }, ready };
}
