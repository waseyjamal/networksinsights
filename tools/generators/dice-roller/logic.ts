// Dice Roller: dice notation, fair rolls and the odds of every total.
//
// Notation is a sum of terms: dice such as 3d6, d20 or d% (a d100), with modifiers kh/kl (keep the
// highest or lowest n), dh/dl (drop them) and ! (explode: roll again on the highest face), and
// whole numbers such as +2 or -1. Rolls come from crypto.getRandomValues through rejection sampling,
// so every face is exactly as likely. The odds are worked out from every possible roll, by dynamic
// programming over the faces, not by simulation.

/** Most dice in one roll, across all terms. */
export const MAX_DICE = 100;
/** Most faces on one die. */
export const MAX_SIDES = 1000;
/** Most extra rolls one exploding die may add, so a roll always ends. */
export const MAX_EXPLOSIONS = 100;
/** Most work the odds may take, in inner steps; past it the page says the odds are too large. */
export const MAX_ODDS_STEPS = 40_000_000;
/** The dice offered as buttons. */
export const COMMON_DICE = [4, 6, 8, 10, 12, 20, 100] as const;

export type Keep = { kind: "kh" | "kl"; count: number };

export interface DiceTerm {
  kind: "dice";
  sign: 1 | -1;
  count: number;
  sides: number;
  /** Which dice count toward the total; absent keeps them all. */
  keep?: Keep | undefined;
  explode: boolean;
}

export interface NumberTerm {
  kind: "number";
  sign: 1 | -1;
  value: number;
}

export type Term = DiceTerm | NumberTerm;

export type Parsed = { ok: true; terms: Term[]; text: string } | { ok: false; error: string };

export interface Die {
  value: number;
  /** False for a die that a keep or drop modifier left out. */
  kept: boolean;
  /** True for an extra roll added by an exploding die. */
  extra: boolean;
}

export interface TermRoll {
  term: Term;
  dice: Die[];
  subtotal: number;
}

export interface Roll {
  text: string;
  terms: TermRoll[];
  total: number;
}

const TERM = /^([+-]?)(?:(\d*)d(\d+|%)((?:k[hl]?|d[hl]?)\d+)?(!)?|(\d+))$/;

/** Reads dice notation such as "4d6kh3", "2d20kl1+5" or "d% - 10". */
export function parseNotation(input: string): Parsed {
  const text = input.replace(/\s+/g, "").toLowerCase();
  if (text === "") return { ok: false, error: "Type a roll such as 2d6+3." };
  if (text.length > 120)
    return { ok: false, error: "That roll is too long; keep it under 120 characters." };
  const parts = text.match(/[+-]?[^+-]+/g);
  if (!parts || parts.join("") !== text)
    return { ok: false, error: `“${input.trim()}” is not dice notation.` };
  const terms: Term[] = [];
  let dice = 0;
  for (const part of parts) {
    const match = TERM.exec(part);
    if (!match)
      return { ok: false, error: `“${part.replace(/^\+/, "")}” is not a die or a number.` };
    const sign = match[1] === "-" ? -1 : 1;
    if (typeof match[6] === "string") {
      const value = Number(match[6]);
      if (value > 1_000_000) return { ok: false, error: "Numbers in a roll go up to 1,000,000." };
      terms.push({ kind: "number", sign, value });
      continue;
    }
    const count = match[2] ? Number(match[2]) : 1;
    const sides = match[3] === "%" ? 100 : Number(match[3]);
    if (count < 1) return { ok: false, error: "Roll at least one die." };
    if (sides < 2 || sides > MAX_SIDES)
      return { ok: false, error: `Dice have 2 to ${MAX_SIDES} sides.` };
    dice += count;
    if (dice > MAX_DICE) return { ok: false, error: `Roll at most ${MAX_DICE} dice at once.` };
    let keep: Keep | undefined;
    if (typeof match[4] === "string") {
      const modifier = /^(k[hl]?|d[hl]?)(\d+)$/.exec(match[4]);
      const name = modifier?.[1] ?? "";
      const n = Number(modifier?.[2]);
      if (n < 1 || n > count) {
        return {
          ok: false,
          error: `${part.replace(/^[+-]/, "")}: keep or drop between 1 and ${count} dice.`,
        };
      }
      if (name === "k" || name === "kh") keep = { kind: "kh", count: n };
      else if (name === "kl") keep = { kind: "kl", count: n };
      else if (name === "d" || name === "dl") keep = { kind: "kh", count: count - n };
      else keep = { kind: "kl", count: count - n };
      if (keep.count === 0)
        return { ok: false, error: "Dropping every die leaves nothing to add up." };
    }
    const explode = match[5] === "!";
    if (explode && keep)
      return {
        ok: false,
        error: "Use either exploding dice or keep and drop in one term, not both.",
      };
    terms.push({ kind: "dice", sign, count, sides, keep, explode });
  }
  return { ok: true, terms, text: formatTerms(terms) };
}

/** The terms written back in a tidy form: "4d6kh3 + 2". */
export function formatTerms(terms: readonly Term[]): string {
  return terms
    .map((term, index) => {
      const body =
        term.kind === "number"
          ? String(term.value)
          : `${term.count}d${term.sides}${term.keep ? `${term.keep.kind}${term.keep.count}` : ""}${term.explode ? "!" : ""}`;
      if (index === 0) return term.sign < 0 ? `-${body}` : body;
      return `${term.sign < 0 ? " - " : " + "}${body}`;
    })
    .join("");
}

/** A uniform whole number in [0, bound), drawing again on the short tail of the 32-bit range. */
export function uniformBelow(bound: number, next32: () => number): number {
  const limit = 2 ** 32 - (2 ** 32 % bound);
  for (;;) {
    const value = next32() >>> 0;
    if (value < limit) return value % bound;
  }
}

/** Which dice a keep modifier keeps: the highest or lowest n, ties broken by position. */
function keptFlags(values: readonly number[], keep: Keep | undefined): boolean[] {
  if (!keep) return values.map(() => true);
  const order = values
    .map((value, index) => ({ value, index }))
    .sort(
      (a, b) => (keep.kind === "kh" ? b.value - a.value : a.value - b.value) || a.index - b.index,
    );
  const kept = new Set(order.slice(0, keep.count).map((entry) => entry.index));
  return values.map((_, index) => kept.has(index));
}

/** Rolls every term once. */
export function roll(parsed: Extract<Parsed, { ok: true }>, next32: () => number): Roll {
  const terms = parsed.terms.map((term): TermRoll => {
    if (term.kind === "number") return { term, dice: [], subtotal: term.sign * term.value };
    const dice: Die[] = [];
    const face = () => uniformBelow(term.sides, next32) + 1;
    const first = Array.from({ length: term.count }, face);
    const kept = keptFlags(first, term.keep);
    first.forEach((value, index) => {
      dice.push({ value, kept: kept[index] ?? true, extra: false });
      if (term.explode) {
        let last = value;
        for (let extra = 0; last === term.sides && extra < MAX_EXPLOSIONS; extra += 1) {
          last = face();
          dice.push({ value: last, kept: true, extra: true });
        }
      }
    });
    const sum = dice.reduce((total, die) => total + (die.kept ? die.value : 0), 0);
    return { term, dice, subtotal: term.sign * sum };
  });
  return {
    text: parsed.text,
    terms,
    total: terms.reduce((total, term) => total + term.subtotal, 0),
  };
}

/** A distribution of totals: probability by total, from `min`. */
export interface Distribution {
  min: number;
  /** probabilities[i] is the chance of the total min + i. */
  probabilities: number[];
}

const single = (value: number): Distribution => ({ min: value, probabilities: [1] });

function convolve(a: Distribution, b: Distribution): Distribution {
  const probabilities = new Array<number>(a.probabilities.length + b.probabilities.length - 1).fill(
    0,
  );
  a.probabilities.forEach((pa, i) => {
    if (pa === 0) return;
    b.probabilities.forEach((pb, j) => {
      probabilities[i + j] = (probabilities[i + j] ?? 0) + pa * pb;
    });
  });
  return { min: a.min + b.min, probabilities };
}

function negate(d: Distribution): Distribution {
  const probabilities = [...d.probabilities].reverse();
  return { min: -(d.min + d.probabilities.length - 1), probabilities };
}

/** log of n choose k, for the multinomial weights of the keep DP. */
function binomials(n: number): number[][] {
  const rows: number[][] = [[1]];
  for (let i = 1; i <= n; i += 1) {
    const row = [1];
    const previous = rows[i - 1] ?? [];
    for (let k = 1; k < i; k += 1) row.push((previous[k - 1] ?? 0) + (previous[k] ?? 0));
    row.push(1);
    rows.push(row);
  }
  return rows;
}

/**
 * The distribution of the kept sum of `count` dice with `sides` faces. Faces are visited from the
 * one a keep favours first; the state is (dice placed, sum kept so far), and placing j dice on a
 * face multiplies by C(dice left, j). Each roll is counted once, as its sorted multiset times the
 * orders it can come in.
 */
function keptSumDistribution(count: number, sides: number, keep: Keep | undefined): Distribution {
  const kept = keep?.count ?? count;
  const maxSum = kept * sides;
  const choose = binomials(count);
  // states[c][s]: probability weight with c dice placed and kept sum s (scaled by sides^-placed).
  let states: number[][] = Array.from({ length: count + 1 }, () =>
    new Array<number>(maxSum + 1).fill(0),
  );
  (states[0] as number[])[0] = 1;
  const faces = Array.from({ length: sides }, (_, i) => (keep?.kind === "kl" ? i + 1 : sides - i));
  for (const face of faces) {
    const next: number[][] = Array.from({ length: count + 1 }, () =>
      new Array<number>(maxSum + 1).fill(0),
    );
    for (let placed = 0; placed <= count; placed += 1) {
      const row = states[placed] as number[];
      for (let sum = 0; sum <= maxSum; sum += 1) {
        const weight = row[sum] ?? 0;
        if (weight === 0) continue;
        const left = count - placed;
        for (let j = 0; j <= left; j += 1) {
          const keptHere = Math.max(0, Math.min(j, kept - placed));
          const target = next[placed + j] as number[];
          const s = sum + keptHere * face;
          target[s] = (target[s] ?? 0) + weight * (choose[left]?.[j] ?? 0);
        }
      }
    }
    states = next;
  }
  const total = sides ** count;
  const row = states[count] as number[];
  const probabilities = row.map((weight) => weight / total);
  const first = probabilities.findIndex((p) => p > 0);
  return { min: first, probabilities: probabilities.slice(first) };
}

/** How many inner steps the odds of a term take, to refuse what would freeze the page. */
function oddsSteps(term: DiceTerm): number {
  if (!term.keep) return term.count * term.count * term.sides;
  const sumRange = term.keep.count * term.sides;
  return term.sides * (term.count + 1) * (term.count + 1) * sumRange;
}

/**
 * The plain sum of n dice. Adding one fair die is a moving average over `sides` totals, so each die
 * costs one pass with a running sum instead of a full convolution.
 */
function plainSum(count: number, sides: number): Distribution {
  let probabilities = [1];
  for (let die = 0; die < count; die += 1) {
    const next = new Array<number>(probabilities.length + sides - 1).fill(0);
    let window = 0;
    for (let k = 0; k < next.length; k += 1) {
      window += probabilities[k] ?? 0;
      if (k - sides >= 0) window -= probabilities[k - sides] ?? 0;
      next[k] = window / sides;
    }
    probabilities = next;
  }
  return { min: count, probabilities };
}

export type Odds =
  | { ok: true; distribution: Distribution; mean: number }
  | { ok: false; reason: string };

/** The chance of every total of a roll, or why it is not shown. */
export function odds(parsed: Extract<Parsed, { ok: true }>): Odds {
  if (parsed.terms.some((term) => term.kind === "dice" && term.explode)) {
    return {
      ok: false,
      reason: "Exploding dice have no highest total, so the odds are not shown.",
    };
  }
  const steps = parsed.terms.reduce(
    (sum, term) => sum + (term.kind === "dice" ? oddsSteps(term) : 0),
    0,
  );
  if (steps > MAX_ODDS_STEPS) {
    return {
      ok: false,
      reason: "This roll has too many outcomes to work out the odds in the page.",
    };
  }
  let result = single(0);
  for (const term of parsed.terms) {
    let part =
      term.kind === "number"
        ? single(term.value)
        : term.keep
          ? keptSumDistribution(term.count, term.sides, term.keep)
          : plainSum(term.count, term.sides);
    if (term.sign < 0) part = negate(part);
    result = convolve(result, part);
  }
  const mean = result.probabilities.reduce((sum, p, i) => sum + p * (result.min + i), 0);
  return { ok: true, distribution: result, mean };
}

/** The chance of a total of at least `value`. */
export function chanceAtLeast(distribution: Distribution, value: number): number {
  const from = Math.max(0, value - distribution.min);
  let sum = 0;
  for (let i = from; i < distribution.probabilities.length; i += 1)
    sum += distribution.probabilities[i] ?? 0;
  return Math.min(1, sum);
}

/** The highest total a distribution reaches. */
export function maxOf(distribution: Distribution): number {
  return distribution.min + distribution.probabilities.length - 1;
}

/** A chance as people read it: "9.3%", "<0.01%", "100%". */
export function percent(p: number): string {
  if (p >= 0.99995) return "100%";
  if (p <= 0) return "0%";
  if (p < 0.0001) return "<0.01%";
  const value = p * 100;
  return `${value >= 1 ? value.toFixed(1) : value.toFixed(2)}%`;
}

/** Notation for the dice buttons: "2d20". */
export function quickNotation(count: number, sides: number): string {
  return `${count}d${sides}`;
}
