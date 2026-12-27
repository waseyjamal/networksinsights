// Pure logic of Mutual Fund Lumpsum Calculator: what one investment could grow to, the investment a
// goal needs, and the yearly return (CAGR) an investment earned. The return is an effective yearly
// one, compounded once a year: value = amount × (1 + r)^years. Figures are held at full precision
// and rounded only to show.

/** The limits of what the tool accepts. They are our own choice. */
export const MAX_AMOUNT = 1_000_000_000;
export const MIN_RATE = -50;
export const MAX_RATE = 30;
export const MAX_YEARS = 50;
export const MAX_COST = 5;
export const MAX_INFLATION = 20;

/** What each part of the tool accepts, as typed. Keep it in step with `input` in tool.config.ts. */
export interface GrowInput {
  amount: string;
  rate: string;
  years: string;
  /** Yearly inflation in percent; empty leaves it out. */
  inflation: string;
  /** The fund's yearly cost in percent, for a return stated before costs; empty leaves it out. */
  cost: string;
}

export interface GoalInput {
  goal: string;
  rate: string;
  years: string;
  inflation: string;
}

export interface ReturnInput {
  start: string;
  end: string;
  years: string;
  months: string;
}

export interface YearRow {
  year: number;
  value: number;
  gain: number;
  /** The value in today's money, or null without inflation. */
  real: number | null;
}

interface Problem<F> {
  ok: false;
  field: F;
  error: string;
}

export type GrowResult =
  | {
      ok: true;
      amount: number;
      years: number;
      value: number;
      gain: number;
      real: number | null;
      /** What the cost takes from the value at the end, or null without a cost. */
      costTaken: number | null;
      table: YearRow[];
      /** The value if the yearly return were lower or higher than typed. */
      scenarios: { rate: number; value: number }[];
    }
  | Problem<keyof GrowInput>;

export type GoalResult =
  | {
      ok: true;
      /** The amount to aim for: the goal, raised by inflation when one is given. */
      future: number;
      needed: number;
      growth: number;
      /** What must be invested if it has fewer or more years. */
      waits: { years: number; needed: number }[];
    }
  | Problem<keyof GoalInput>;

export type ReturnResult =
  | {
      ok: true;
      gain: number;
      /** The whole gain in percent of the start. */
      total: number;
      /** The yearly return in percent. */
      cagr: number;
      /** Under a year: a yearly figure then assumes that the rest of the year goes the same way. */
      short: boolean;
    }
  | Problem<keyof ReturnInput>;

/** Reads a number: digits with an optional sign and point, and commas between groups (1,00,000 or 100,000). */
export function parseNumber(text: string): number | null {
  const t = text.trim().replace(/^₹\s*/, "").replace(/^\+/, "").replace(/^−/, "-");
  const plain = /^-?(\d+\.?\d*|\.\d+)$/.test(t);
  const grouped = /^-?\d{1,3}(,\d{2,3})*,\d{3}(\.\d+)?$/.test(t);
  if (!plain && !grouped) return null;
  const value = Number(t.replaceAll(",", ""));
  return Number.isFinite(value) ? value : null;
}

/** Whole rupees with Indian grouping: ₹3,10,585. */
export function rupees(value: number): string {
  const whole = Math.round(value);
  return `${whole < 0 ? "−" : ""}₹${Math.abs(whole).toLocaleString("en-IN")}`;
}

/** The same amount in lakh or crore, for figures of at least one lakh; otherwise empty. */
export function inLakhs(value: number): string {
  const lakh = Math.round(value / 1000) / 100;
  if (lakh < 1) return "";
  return lakh < 100
    ? `${lakh.toFixed(2)} lakh`
    : `${(Math.round(value / 1e5) / 100).toLocaleString("en-IN", { minimumFractionDigits: 2 })} crore`;
}

/** A percentage with two decimals, never "-0.00%". */
export function percent(value: number): string {
  const rounded = Math.round(value * 100) / 100;
  return `${rounded < 0 ? "−" : ""}${Math.abs(rounded).toFixed(2)}%`;
}

interface Rule {
  name: string;
  min: number;
  max: number;
  /** Accept an empty box, read as null. */
  optional?: boolean;
  whole?: boolean;
  /** The message when it is outside the limits. */
  range: string;
}

function read(text: string, rule: Rule): { value: number | null } | { error: string } {
  if (text.trim() === "") {
    return rule.optional ? { value: null } : { error: `Enter ${rule.name}.` };
  }
  const value = parseNumber(text);
  if (value === null) return { error: "Use digits, such as 12.5 or 1,00,000." };
  if (value < rule.min || value > rule.max || (rule.whole && !Number.isInteger(value))) {
    return { error: rule.range };
  }
  return { value };
}

const money = (name: string): Rule => ({
  name,
  min: 1,
  max: MAX_AMOUNT,
  range: "Enter an amount from ₹1 to ₹100 crore.",
});

const RATE: Rule = {
  name: "the expected yearly return",
  min: MIN_RATE,
  max: MAX_RATE,
  range: `Enter a return from ${MIN_RATE} to ${MAX_RATE} percent.`,
};

const YEARS: Rule = {
  name: "the number of years",
  min: 1,
  max: MAX_YEARS,
  whole: true,
  range: `Enter whole years, from 1 to ${MAX_YEARS}.`,
};

const INFLATION: Rule = {
  name: "inflation",
  min: 0,
  max: MAX_INFLATION,
  optional: true,
  range: `Enter inflation from 0 to ${MAX_INFLATION} percent, or leave it empty.`,
};

const COST: Rule = {
  name: "the yearly cost",
  min: 0,
  max: MAX_COST,
  optional: true,
  range: `Enter a cost from 0 to ${MAX_COST} percent, or leave it empty.`,
};

/** Reads every box by its rule; the first problem wins. */
function readAll<F extends string>(
  input: Record<F, string>,
  rules: Record<F, Rule>,
): { ok: true; values: Record<F, number | null> } | Problem<F> {
  const values = {} as Record<F, number | null>;
  for (const field of Object.keys(rules) as F[]) {
    const box = read(input[field], rules[field]);
    if ("error" in box) return { ok: false, field, error: box.error };
    values[field] = box.value;
  }
  return { ok: true, values };
}

/** What `amount` is worth after `years` at a yearly return of `rate` percent, less a yearly `cost`. */
export function futureValue(amount: number, rate: number, years: number, cost = 0): number {
  return amount * ((1 + rate / 100) * (1 - cost / 100)) ** years;
}

/** What one investment could grow to, year by year. */
export function grow(input: GrowInput): GrowResult {
  const box = readAll<keyof GrowInput>(input, {
    amount: money("the amount you invest"),
    rate: RATE,
    years: YEARS,
    inflation: INFLATION,
    cost: COST,
  });
  if (!box.ok) return box;
  const amount = box.values.amount ?? 0;
  const rate = box.values.rate ?? 0;
  const years = box.values.years ?? 0;
  const { inflation, cost } = box.values;

  const table: YearRow[] = [];
  for (let year = 1; year <= years; year += 1) {
    const value = futureValue(amount, rate, year, cost ?? 0);
    const real = inflation === null ? null : value / (1 + inflation / 100) ** year;
    table.push({ year, value, gain: value - amount, real });
  }
  const last = table[table.length - 1] as YearRow;
  return {
    ok: true,
    amount,
    years,
    value: last.value,
    gain: last.gain,
    real: last.real,
    costTaken: cost === null ? null : futureValue(amount, rate, years) - last.value,
    table,
    scenarios: [-6, -3, 0, 3]
      .map((step) => rate + step)
      .filter((other) => other >= MIN_RATE)
      .map((other) => ({ rate: other, value: futureValue(amount, other, years, cost ?? 0) })),
  };
}

/** What must be invested today to reach a goal. */
export function reach(input: GoalInput): GoalResult {
  const box = readAll<keyof GoalInput>(input, {
    goal: money("the amount you want"),
    rate: RATE,
    years: YEARS,
    inflation: INFLATION,
  });
  if (!box.ok) return box;
  const goal = box.values.goal ?? 0;
  const rate = box.values.rate ?? 0;
  const years = box.values.years ?? 0;
  const inflation = box.values.inflation ?? 0;
  const future = (after: number) => goal * (1 + inflation / 100) ** after;
  const needed = (after: number) => future(after) / futureValue(1, rate, after);
  return {
    ok: true,
    future: future(years),
    needed: needed(years),
    growth: future(years) - needed(years),
    waits: [-5, 0, 5, 10]
      .map((step) => years + step)
      .filter((other) => other >= 1 && other <= MAX_YEARS)
      .map((other) => ({ years: other, needed: needed(other) })),
  };
}

/** The yearly return an investment earned between two values. */
export function earned(input: ReturnInput): ReturnResult {
  const box = readAll<keyof ReturnInput>(input, {
    start: money("the amount you invested"),
    end: money("what it is worth now"),
    years: { ...YEARS, min: 0, range: `Enter whole years, from 0 to ${MAX_YEARS}.` },
    months: {
      name: "the months, or 0",
      min: 0,
      max: 11,
      whole: true,
      range: "Enter whole months, from 0 to 11.",
    },
  });
  if (!box.ok) return box;
  const start = box.values.start ?? 0;
  const end = box.values.end ?? 0;
  const time = (box.values.years ?? 0) + (box.values.months ?? 0) / 12;
  if (time === 0) return { ok: false, field: "months", error: "Enter at least one month." };
  return {
    ok: true,
    gain: end - start,
    total: (end / start - 1) * 100,
    cagr: ((end / start) ** (1 / time) - 1) * 100,
    short: time < 1,
  };
}

/** The year-by-year table as CSV, with plain numbers that a spreadsheet can add up. */
export function growthCsv(table: readonly YearRow[]): string {
  const real = table[0]?.real !== null;
  const head = ["Year", "Value (INR)", "Gain (INR)", ...(real ? ["In today's money (INR)"] : [])];
  const lines = table.map((row) =>
    [
      row.year,
      row.value.toFixed(2),
      row.gain.toFixed(2),
      ...(row.real === null ? [] : [row.real.toFixed(2)]),
    ].join(","),
  );
  return `${[head.join(","), ...lines].join("\r\n")}\r\n`;
}
