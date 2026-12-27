// Matching two sequences: which items of one are also in the other, in the same order (ADR 0090).
// Text Diff Checker compares lines with it, Compare Two Excel Files rows, and Compare Two PDFs words;
// each turns its items into numbers first, equal items to equal numbers.
//
// It is Myers' O(ND) difference algorithm in its linear-space form (find the middle snake, then
// compare each half). Before that, the items both sequences start and end with are set aside, and so
// are the items only one has, because they can never match. The search is a generator that pauses
// every so often, so a caller can stay responsive, and it stops at a fixed amount of work and says
// so. Pure: no DOM, no Node, no network.

/** How many units of work `diffInSteps` does between two pauses: a few milliseconds. */
export const STEP_WORK = 400_000;

/** The most work one comparison does before it settles for an approximate answer. */
export const MAX_WORK = 60_000_000;

/** The pairs of equal items, in order: item `a[i]` of the first is item `b[i]` of the second. */
export interface Matches {
  a: number[];
  b: number[];
  /** True when the work limit was reached: some items that match may be missing. */
  approximate: boolean;
}

/** The longest common run of items, in steps of about `stepWork` units of work. */
export function* matchSequences(
  oldIds: readonly number[],
  newIds: readonly number[],
  stepWork = STEP_WORK,
  maxWork = MAX_WORK,
): Generator<void, Matches> {
  let head = 0;
  while (head < oldIds.length && head < newIds.length && oldIds[head] === newIds[head]) head++;
  let oldEnd = oldIds.length;
  let newEnd = newIds.length;
  while (oldEnd > head && newEnd > head && oldIds[oldEnd - 1] === newIds[newEnd - 1]) {
    oldEnd--;
    newEnd--;
  }

  // Items only one sequence has cannot match, so they stay out of the search.
  const inOld = new Set<number>();
  const inNew = new Set<number>();
  for (let i = head; i < oldEnd; i++) inOld.add(oldIds[i] ?? 0);
  for (let i = head; i < newEnd; i++) inNew.add(newIds[i] ?? 0);
  const search = { a: [] as number[], b: [] as number[], aAt: [] as number[], bAt: [] as number[] };
  for (let i = head; i < oldEnd; i++) {
    const id = oldIds[i] ?? 0;
    if (inNew.has(id)) {
      search.a.push(id);
      search.aAt.push(i);
    }
  }
  for (let i = head; i < newEnd; i++) {
    const id = newIds[i] ?? 0;
    if (inOld.has(id)) {
      search.b.push(id);
      search.bAt.push(i);
    }
  }

  const context: Context = {
    a: search.a,
    b: search.b,
    matchA: [],
    matchB: [],
    work: 0,
    nextPause: stepWork,
    stepWork,
    maxWork,
    approximate: false,
  };
  yield* compare(context, 0, search.a.length, 0, search.b.length);

  const matches: Matches = { a: [], b: [], approximate: context.approximate };
  for (let i = 0; i < head; i++) {
    matches.a.push(i);
    matches.b.push(i);
  }
  for (const [index, at] of context.matchA.entries()) {
    matches.a.push(search.aAt[at] ?? 0);
    matches.b.push(search.bAt[context.matchB[index] ?? 0] ?? 0);
  }
  for (let i = 0; oldEnd + i < oldIds.length; i++) {
    matches.a.push(oldEnd + i);
    matches.b.push(newEnd + i);
  }
  return matches;
}

/** `matchSequences` run to its end at once. */
export function matchAll(
  oldIds: readonly number[],
  newIds: readonly number[],
  maxWork = MAX_WORK,
): Matches {
  const steps = matchSequences(oldIds, newIds, Number.POSITIVE_INFINITY, maxWork);
  let step = steps.next();
  while (!step.done) step = steps.next();
  return step.value;
}

/** The state of one comparison, shared by the steps of the search. */
interface Context {
  a: number[];
  b: number[];
  /** Positions in `a` and `b` of the lines that match, in order, one entry per matching pair. */
  matchA: number[];
  matchB: number[];
  work: number;
  nextPause: number;
  stepWork: number;
  maxWork: number;
  approximate: boolean;
}

/** Finds the matching lines of a[aLo, aHi) and b[bLo, bHi) and records them in order. */
function* compare(
  context: Context,
  aLo: number,
  aHi: number,
  bLo: number,
  bHi: number,
): Generator<void, void> {
  const { a, b, matchA, matchB } = context;
  while (aLo < aHi && bLo < bHi && a[aLo] === b[bLo]) {
    matchA.push(aLo++);
    matchB.push(bLo++);
  }
  let tail = 0;
  while (aLo < aHi && bLo < bHi && a[aHi - 1] === b[bHi - 1]) {
    aHi--;
    bHi--;
    tail++;
  }
  if (aLo < aHi && bLo < bHi) {
    const split = yield* middle(context, aLo, aHi, bLo, bHi);
    if (split) {
      yield* compare(context, aLo, aLo + split.x, bLo, bLo + split.y);
      yield* compare(context, aLo + split.x, aHi, bLo + split.y, bHi);
    }
  }
  for (let i = 0; i < tail; i++) {
    matchA.push(aHi + i);
    matchB.push(bHi + i);
  }
}

/**
 * The middle snake of a[aLo, aHi) and b[bLo, bHi): a point, relative to the start of each, that a
 * shortest edit path passes through. Two searches run at once, one forward from the start and one
 * backward from the end, until they meet. Nothing when the ranges share no line or the work limit
 * is reached.
 */
function* middle(
  context: Context,
  aLo: number,
  aHi: number,
  bLo: number,
  bHi: number,
): Generator<void, { x: number; y: number } | null> {
  if (context.work > context.maxWork) {
    context.approximate = true;
    return null;
  }
  const { a, b } = context;
  const n = aHi - aLo;
  const m = bHi - bLo;
  const maxD = Math.ceil((n + m) / 2);
  const offset = maxD;
  const size = 2 * maxD;
  const forward = new Int32Array(size).fill(-1);
  const backward = new Int32Array(size).fill(-1);
  forward[offset + 1] = 0;
  backward[offset + 1] = 0;
  const delta = n - m;
  // With an odd delta the paths can only meet while the forward search moves.
  const front = delta % 2 !== 0;
  let forwardStart = 0;
  let forwardEnd = 0;
  let backwardStart = 0;
  let backwardEnd = 0;

  for (let d = 0; d < maxD; d++) {
    if (context.work > context.maxWork) {
      context.approximate = true;
      return null;
    }
    for (let k = -d + forwardStart; k <= d - forwardEnd; k += 2) {
      const at = offset + k;
      let x: number;
      if (k === -d || (k !== d && (forward[at - 1] ?? -1) < (forward[at + 1] ?? -1))) {
        x = forward[at + 1] ?? 0;
      } else {
        x = (forward[at - 1] ?? 0) + 1;
      }
      let y = x - k;
      const from = x;
      while (x < n && y < m && a[aLo + x] === b[bLo + y]) {
        x++;
        y++;
      }
      context.work += x - from + 1;
      forward[at] = x;
      if (x > n) {
        forwardEnd += 2;
      } else if (y > m) {
        forwardStart += 2;
      } else if (front) {
        const other = offset + delta - k;
        if (other >= 0 && other < size && (backward[other] ?? -1) !== -1) {
          if (x >= n - (backward[other] ?? 0)) return { x, y };
        }
      }
    }
    for (let k = -d + backwardStart; k <= d - backwardEnd; k += 2) {
      const at = offset + k;
      let x: number;
      if (k === -d || (k !== d && (backward[at - 1] ?? -1) < (backward[at + 1] ?? -1))) {
        x = backward[at + 1] ?? 0;
      } else {
        x = (backward[at - 1] ?? 0) + 1;
      }
      let y = x - k;
      const from = x;
      while (x < n && y < m && a[aLo + n - x - 1] === b[bLo + m - y - 1]) {
        x++;
        y++;
      }
      context.work += x - from + 1;
      backward[at] = x;
      if (x > n) {
        backwardEnd += 2;
      } else if (y > m) {
        backwardStart += 2;
      } else if (!front) {
        const other = offset + delta - k;
        if (other >= 0 && other < size && (forward[other] ?? -1) !== -1) {
          const forwardX = forward[other] ?? 0;
          if (forwardX >= n - x) return { x: forwardX, y: forwardX - (other - offset) };
        }
      }
    }
    if (context.work >= context.nextPause) {
      context.nextPause = context.work + context.stepWork;
      yield;
    }
  }
  return null;
}
