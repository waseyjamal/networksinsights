// Coin Flip: fair flips, the running tally, "best of" matches and the exact odds.
//
// A flip is the top bit of a 32-bit value from crypto.getRandomValues, so both sides are exactly as
// likely. The odds are counted with whole numbers of any size (BigInt) over all 2^n ways that n
// flips can fall, and divided only at the end: nothing is simulated or approximated.

/** Most coins in one flip. */
export const MAX_FLIPS = 1000;
/** Longest name of a side. */
export const MAX_NAME = 24;
/** Rounds kept in the history of the visit. */
export const MAX_ROUNDS = 100;
/** The matches offered. */
export const MATCHES = [3, 5, 7] as const;

export type Side = "heads" | "tails";
export type Names = Readonly<Record<Side, string>>;

export interface Run {
  side: Side;
  length: number;
}

export interface Tally {
  heads: number;
  tails: number;
  /** The longest run of one side so far; the first one when several tie. */
  longest: Run | null;
  /** The run the last flip belongs to. */
  current: Run | null;
}

export const EMPTY_TALLY: Tally = { heads: 0, tails: 0, longest: null, current: null };

export function flip(count: number, next32: () => number): Side[] {
  return Array.from({ length: count }, () => (next32() >>> 31 === 1 ? "heads" : "tails"));
}

/** The tally after more flips; runs carry on from the flips before. */
export function addFlips(tally: Tally, flips: readonly Side[]): Tally {
  let { heads, tails, longest, current } = tally;
  for (const side of flips) {
    if (side === "heads") heads += 1;
    else tails += 1;
    current = { side, length: current?.side === side ? current.length + 1 : 1 };
    if (!longest || current.length > longest.length) longest = current;
  }
  return { heads, tails, longest, current };
}

/** Who has won a best-of match, or null while it goes on. */
export function matchWinner(tally: Tally, bestOf: number): Side | null {
  const needed = Math.floor(bestOf / 2) + 1;
  if (tally.heads >= needed) return "heads";
  return tally.tails >= needed ? "tails" : null;
}

/** The names of the sides as shown: trimmed, cut to length, and never empty or the same. */
export function sideNames(heads: string, tails: string): Names {
  const clean = (text: string, fallback: string) =>
    text.replace(/\s+/g, " ").trim().slice(0, MAX_NAME) || fallback;
  const names = { heads: clean(heads, "Heads"), tails: clean(tails, "Tails") };
  return names.heads === names.tails
    ? { heads: `${names.heads} (1)`, tails: `${names.tails} (2)` }
    : names;
}

/** a / b as a number, for whole numbers too large for one. Below 1 whenever a is below b. */
function ratio(a: bigint, b: bigint): number {
  if (a === 0n) return 0;
  if (a >= b) return 1;
  // Shift so that the quotient keeps at least 64 significant bits, then undo it in two steps,
  // because 2 ** 1024 is more than a number can hold.
  const shift = b.toString(2).length - a.toString(2).length + 64;
  const half = Math.floor(shift / 2);
  const value = Number((a << BigInt(shift)) / b) / 2 ** half / 2 ** (shift - half);
  return Math.min(value, 1 - Number.EPSILON);
}

/** How many ways n flips give each number of heads, from 0 to n: a row of Pascal's triangle. */
function ways(n: number): bigint[] {
  const row = [1n];
  for (let k = 1; k <= n; k += 1) {
    row.push(((row[k - 1] ?? 0n) * BigInt(n - k + 1)) / BigInt(k));
  }
  return row;
}

export interface HeadsOdds {
  exactly: number;
  atLeast: number;
  atMost: number;
}

/** The chance of exactly, at least and at most k heads in n fair flips. */
export function headsOdds(n: number, k: number): HeadsOdds {
  const row = ways(n);
  const all = 2n ** BigInt(n);
  const sum = (from: number, to: number) =>
    row.slice(Math.max(0, from), Math.max(0, to + 1)).reduce((total, w) => total + w, 0n);
  return {
    exactly: ratio(sum(k, k), all),
    atLeast: ratio(sum(k, n), all),
    atMost: ratio(sum(0, k), all),
  };
}

/** The chance that n flips split at least as unevenly as this many heads, toward either side. */
export function unevenOdds(n: number, heads: number): number {
  const distance = Math.abs(2 * heads - n);
  const total = ways(n).reduce(
    (sum, w, k) => (Math.abs(2 * k - n) >= distance ? sum + w : sum),
    0n,
  );
  return ratio(total, 2n ** BigInt(n));
}

/**
 * The chance that n flips hold a run of `length` or more of the same side. The sequences without
 * one are the ways to write n as an ordered sum of runs shorter than `length`, times two for the
 * side that starts.
 */
export function streakOdds(n: number, length: number): number {
  if (length <= 1) return 1;
  if (length > n) return 0;
  const sums = [1n];
  let window = 1n;
  for (let i = 1; i <= n; i += 1) {
    sums.push(window);
    window += window;
    const leaving = i - (length - 1);
    if (leaving >= 0) window -= sums[leaving] ?? 0n;
  }
  const all = 2n ** BigInt(n);
  return ratio(all - 2n * (sums[n] ?? 0n), all);
}

/** A chance as people read it: "17.19%", "less than 0.01%". */
export function percent(p: number): string {
  if (p >= 1) return "100%";
  if (p <= 0) return "0%";
  if (p < 0.0001) return "less than 0.01%";
  if (p > 0.9999) return "more than 99.99%";
  return `${(p * 100).toFixed(2)}%`;
}

export interface Round {
  id: number;
  flips: readonly Side[];
}

/** The rounds as a CSV file, oldest first, one line per flip. */
export function roundsCsv(rounds: readonly Round[], names: Names): string {
  const cell = (text: string) => (/[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text);
  const lines = rounds.flatMap((round) =>
    round.flips.map((side, index) => `${round.id},${index + 1},${cell(names[side])}`),
  );
  return `Round,Flip,Result\r\n${lines.join("\r\n")}\r\n`;
}

/** Reads a whole number in a range from what was typed, or null. */
export function wholeNumber(text: string, min: number, max: number): number | null {
  if (!/^\d+$/.test(text.trim())) return null;
  const value = Number(text);
  return value >= min && value <= max ? value : null;
}
