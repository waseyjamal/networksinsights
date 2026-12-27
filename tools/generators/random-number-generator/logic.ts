// Random Number Generator: fair draws from a range, exactly.
//
// Every number is held as a whole number of its last decimal place (BigInt), so 0.1 is exactly 0.1.
// The range becomes a list of positions 0 to n - 1; positions are drawn from 64-bit values of
// crypto.getRandomValues by rejection sampling, so each is exactly as likely. Without repeats, a
// partial Fisher-Yates shuffle draws them, which never has to try again however full the draw is.

/** Most numbers in one draw. */
export const MAX_COUNT = 10_000;
/** The range goes from minus to plus this number. */
export const MAX_ABS = 1_000_000_000_000;
/** Most decimal places. */
export const MAX_PLACES = 6;
/** Most entries in the list of numbers to leave out. */
export const MAX_EXCLUDED = 1000;

export const ORDERS = ["drawn", "ascending", "descending"] as const;
export type Order = (typeof ORDERS)[number];

/** The form as typed. Keep it in step with `input` in tool.config.ts. */
export interface Input {
  min: string;
  max: string;
  count: string;
  places: number;
  multiple: string;
  exclude: string;
  unique: boolean;
  order: Order;
}

export type FieldName = "min" | "max" | "count" | "multiple" | "exclude";

/** A span of positions to skip, both ends included. */
interface Span {
  from: bigint;
  to: bigint;
}

export interface Plan {
  ok: true;
  count: number;
  places: number;
  unique: boolean;
  order: Order;
  /** Numbers that can be drawn. */
  available: bigint;
  /** The number at position p is (first + p) * step, in units of the last decimal place. */
  first: bigint;
  step: bigint;
  skip: readonly Span[];
}

export type Planned = Plan | { ok: false; field: FieldName; error: string };

export interface Draw {
  numbers: string[];
  sum: string;
  average: string;
  lowest: string;
  highest: string;
}

/** Reads a decimal number into units of the last place; null when it is not one or does not fit. */
export function toUnits(text: string, places: number): bigint | null {
  const match = /^([+-]?)(\d*)(?:\.(\d*))?$/.exec(text.trim().replace(/\u2212/g, "-"));
  if (!match) return null;
  const whole = match[2] ?? "";
  const fraction = (match[3] ?? "").replace(/0+$/, "");
  if (whole === "" && !match[3]) return null;
  if (whole.length > 20 || fraction.length > places) return null;
  const units = BigInt(`${whole || "0"}${fraction.padEnd(places, "0")}`);
  return match[1] === "-" ? -units : units;
}

/** Writes units of the last place as a decimal number with all its places. */
export function fromUnits(units: bigint, places: number): string {
  const digits = (units < 0n ? -units : units).toString().padStart(places + 1, "0");
  const whole = digits.slice(0, digits.length - places);
  const sign = units < 0n ? "-" : "";
  return places === 0 ? `${sign}${whole}` : `${sign}${whole}.${digits.slice(-places)}`;
}

const floorDiv = (a: bigint, b: bigint) => (a < 0n && a % b !== 0n ? a / b - 1n : a / b);
const ceilDiv = (a: bigint, b: bigint) => -floorDiv(-a, b);

// Math.min and Math.max do not take a BigInt.
function smaller(a: bigint, b: bigint): bigint {
  if (a < b) return a;
  return b;
}
function larger(a: bigint, b: bigint): bigint {
  if (a > b) return a;
  return b;
}

const placesText = (places: number) =>
  places === 0 ? "a whole number" : `a number with up to ${places} decimal places`;

function fail(field: FieldName, error: string): Planned {
  return { ok: false, field, error };
}

/** Checks the form and works out what can be drawn, or says what is wrong and in which box. */
export function plan(input: Input): Planned {
  const { places } = input;
  const limit = BigInt(MAX_ABS) * 10n ** BigInt(places);
  const ends: bigint[] = [];
  for (const field of ["min", "max"] as const) {
    const value = toUnits(input[field], places);
    if (value === null) {
      const name = field === "min" ? "Lowest" : "Highest";
      return fail(field, `${name}: enter ${placesText(places)}.`);
    }
    if (value > limit || value < -limit)
      return fail(field, "Numbers go from minus 1 trillion to 1 trillion.");
    ends.push(value);
  }
  const [min = 0n, max = 0n] = ends;
  if (min > max) return fail("max", "The highest number must not be below the lowest.");
  const count = /^\d{1,6}$/.test(input.count.trim()) ? Number(input.count) : 0;
  if (count < 1 || count > MAX_COUNT)
    return fail("count", `Enter a whole number from 1 to ${MAX_COUNT.toLocaleString("en-US")}.`);

  const step = input.multiple.trim() === "" ? 1n : toUnits(input.multiple, places);
  if (step === null || step <= 0n)
    return fail("multiple", `Enter ${placesText(places)} above 0, or leave this empty.`);
  const first = ceilDiv(min, step);
  const last = floorDiv(max, step);
  if (last < first)
    return fail("multiple", `No multiple of ${input.multiple.trim()} lies in this range.`);

  const spans: Span[] = [];
  const entries = input.exclude
    .split(/[,;\n]+/)
    .map((entry) => entry.trim())
    .filter((entry) => entry !== "");
  if (entries.length > MAX_EXCLUDED)
    return fail("exclude", `Leave out at most ${MAX_EXCLUDED} entries.`);
  for (const entry of entries) {
    const parts = entry.split(/\s+to\s+/i);
    const from = toUnits(parts[0] ?? "", places);
    const to = parts.length === 1 ? from : toUnits(parts[1] ?? "", places);
    if (parts.length > 2 || from === null || to === null)
      return fail(
        "exclude",
        `“${entry.slice(0, 40)}” is not a number or a range such as 20 to 29.`,
      );
    const low = ceilDiv(smaller(from, to), step);
    const high = floorDiv(larger(from, to), step);
    const start = larger(low, first);
    const end = smaller(high, last);
    if (start <= end) spans.push({ from: start - first, to: end - first });
  }
  spans.sort((a, b) => (a.from < b.from ? -1 : a.from > b.from ? 1 : 0));
  const skip: Span[] = [];
  for (const span of spans) {
    const previous = skip.at(-1);
    if (previous && span.from <= previous.to + 1n) {
      if (span.to > previous.to) previous.to = span.to;
    } else skip.push({ ...span });
  }

  const available = skip.reduce(
    (left, span) => left - (span.to - span.from + 1n),
    last - first + 1n,
  );
  if (available === 0n) return fail("exclude", "Every number in the range is left out.");
  if (input.unique && BigInt(count) > available) {
    const only = Number(available).toLocaleString("en-US");
    return fail(
      "count",
      `Only ${only} different ${available === 1n ? "number fits" : "numbers fit"} these settings. Draw fewer, widen the range or allow repeats.`,
    );
  }
  return {
    ok: true,
    count,
    places,
    unique: input.unique,
    order: input.order,
    available,
    first,
    step,
    skip,
  };
}

/** A uniform whole number in [0, bound), for a bound up to 2^64. */
export function uniformBelow(bound: bigint, next32: () => number): bigint {
  const space = 2n ** 64n;
  const limit = space - (space % bound);
  for (;;) {
    const value = (BigInt(next32() >>> 0) << 32n) | BigInt(next32() >>> 0);
    if (value < limit) return value % bound;
  }
}

/** The position in the range of the nth number that is not skipped. */
function skipped(nth: bigint, skip: readonly Span[]): bigint {
  let position = nth;
  for (const span of skip) {
    if (position < span.from) break;
    position += span.to - span.from + 1n;
  }
  return position;
}

/** Draws the numbers of a plan. */
export function draw(planned: Plan, next32: () => number): Draw {
  const { count, places, available, first, step } = planned;
  const picks: bigint[] = [];
  if (planned.unique) {
    // Fisher-Yates over 0 to available - 1, keeping only the places that have been swapped.
    const moved = new Map<bigint, bigint>();
    for (let i = 0n; i < BigInt(count); i += 1n) {
      const j = i + uniformBelow(available - i, next32);
      picks.push(moved.get(j) ?? j);
      moved.set(j, moved.get(i) ?? i);
    }
  } else {
    for (let i = 0; i < count; i += 1) picks.push(uniformBelow(available, next32));
  }
  const values = picks.map((nth) => (first + skipped(nth, planned.skip)) * step);
  const sorted = [...values].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const sum = values.reduce((total, value) => total + value, 0n);
  const shown =
    planned.order === "drawn"
      ? values
      : planned.order === "ascending"
        ? sorted
        : [...sorted].reverse();
  return {
    numbers: shown.map((value) => fromUnits(value, places)),
    sum: fromUnits(sum, places),
    average: average(sum, count, places),
    lowest: fromUnits(sorted[0] ?? 0n, places),
    highest: fromUnits(sorted.at(-1) ?? 0n, places),
  };
}

/** The average with two more places than the numbers, rounded half away from zero, no spare zeros. */
function average(sum: bigint, count: number, places: number): string {
  const n = BigInt(count);
  const scaled = (sum < 0n ? -sum : sum) * 100n;
  const rounded = (2n * scaled + n) / (2n * n);
  const text = fromUnits(sum < 0n ? -rounded : rounded, places + 2);
  return text.replace(/\.?0+$/, "");
}

/** The draw as a CSV file: its place in the list and the number. */
export function toCsv(numbers: readonly string[]): string {
  return `Position,Number\r\n${numbers.map((n, i) => `${i + 1},${n}`).join("\r\n")}\r\n`;
}
