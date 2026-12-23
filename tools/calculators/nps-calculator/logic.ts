// Pure logic of NPS Calculator: the corpus of monthly contributions, how the exit rules divide it
// and the monthly pension. The return is an effective yearly one, so a month grows by
// (1 + r)^(1/12) − 1; a contribution goes in at the start of its month, and rises once a year.

import {
  ALL_AS_LUMP,
  LAST_AGE,
  LEAST_ANNUITY,
  MIDDLE_LUMP,
  MIDDLE_TOP,
  NORMAL_AGE,
} from "./sources";

/** The limits of what the tool accepts. Apart from the last age, they are our own choice. */
export const MIN_AGE = 18;
export const MAX_MONTHLY = 10_000_000;
export const MAX_CORPUS = 1_000_000_000;
export const MAX_RATE = 20;
export const MAX_RISE = 25;

export type Sector = "other" | "government";

/** How the subscriber leaves: under the normal rules, before that, or having joined at 60 or later. */
export type Leaving = "normal" | "early" | "late";

/** What the tool accepts, as typed. Keep it in step with `input` in tool.config.ts. */
export interface Input {
  sector: Sector;
  leaving: Leaving;
  age: string;
  exit: string;
  corpus: string;
  monthly: string;
  /** How much the monthly contribution rises every year, in percent. */
  rise: string;
  rate: string;
  /** The share of the corpus that buys an annuity, in percent. */
  share: string;
  /** What the annuity pays in a year, in percent of its price. */
  annuityRate: string;
  inflation: string;
}

export type Field = Exclude<keyof Input, "sector">;

export interface YearRow {
  age: number;
  paid: number;
  corpus: number;
}

export interface Split {
  lump: number;
  annuity: number;
  /** The least that must buy an annuity; 0 when all of it can be taken. */
  least: number;
  /** The share asked for was below the least one. */
  raised: boolean;
  /** Which rule applies: all of it may be taken, the ₹8 to 12 lakh choices, or a least annuity. */
  rule: "all" | "middle" | "least";
}

export type Result =
  | {
      ok: true;
      years: number;
      corpus: number;
      paid: number;
      growth: number;
      split: Split;
      pension: number;
      /** What a rupee at exit is worth in today's money. */
      today: number;
      table: YearRow[];
    }
  | { ok: false; field: Field; error: string };

/** Reads a number: digits with an optional point, and commas between groups (1,00,000 or 100,000). */
export function parseNumber(text: string): number | null {
  const t = text.trim().replace(/^₹\s*/, "");
  if (!/^(\d+\.?\d*|\.\d+)$/.test(t) && !/^\d{1,3}(,\d{2,3})*,\d{3}(\.\d+)?$/.test(t)) return null;
  const value = Number(t.replaceAll(",", ""));
  return Number.isFinite(value) ? value : null;
}

/** Whole rupees with Indian grouping: ₹12,34,567. */
export const rupees = (value: number): string => `₹${Math.round(value).toLocaleString("en-IN")}`;

/** Lakh or crore for figures of at least one lakh, whole rupees below that. */
export function shortRupees(value: number): string {
  const lakh = Math.round(value / 1000) / 100;
  if (lakh < 1) return rupees(value);
  if (lakh < 100) return `₹${lakh.toFixed(2)} lakh`;
  return `₹${(Math.round(value / 1e5) / 100).toLocaleString("en-IN", { minimumFractionDigits: 2 })} crore`;
}

/** Divides a corpus at exit by the rules, with `share` percent asked for the annuity. */
export function divide(corpus: number, sector: Sector, leaving: Leaving, share: number): Split {
  const percent =
    leaving === "normal"
      ? LEAST_ANNUITY[sector]
      : leaving === "late"
        ? LEAST_ANNUITY.other
        : LEAST_ANNUITY.early;
  const wanted = (corpus * share) / 100;
  let least = (corpus * percent) / 100;
  let rule: Split["rule"] = "least";
  if (corpus <= ALL_AS_LUMP[leaving]) {
    least = 0;
    rule = "all";
  } else if (leaving === "normal" && corpus <= MIDDLE_TOP) {
    // Either the usual least share, or ₹6 lakh in hand and the rest as an annuity: the smaller one.
    least = Math.min(least, corpus - MIDDLE_LUMP);
    rule = "middle";
  }
  const annuity = Math.max(wanted, least);
  return { lump: corpus - annuity, annuity, least, raised: wanted < least - 0.005, rule };
}

/** The corpus at the end of every year. */
export function build(
  start: number,
  monthly: number,
  rise: number,
  rate: number,
  age: number,
  exit: number,
): YearRow[] {
  const step = (1 + rate / 100) ** (1 / 12);
  const rows: YearRow[] = [];
  let corpus = start;
  let paid = 0;
  let each = monthly;
  for (let at = age + 1; at <= exit; at += 1) {
    for (let month = 0; month < 12; month += 1) {
      corpus = (corpus + each) * step;
      paid += each;
    }
    rows.push({ age: at, paid, corpus });
    each *= 1 + rise / 100;
  }
  return rows;
}

interface Rule {
  name: string;
  min: number;
  max: number;
  whole?: boolean;
  range: string;
}

const upTo = (name: string, max: number): Rule => ({
  name,
  min: 0,
  max,
  range: `Enter a percentage from 0 to ${max}.`,
});

const RULES: Readonly<Record<Exclude<Field, "leaving">, Rule>> = {
  age: {
    name: "your age",
    min: MIN_AGE,
    max: LAST_AGE - 1,
    whole: true,
    range: `Enter a whole age from ${MIN_AGE} to ${LAST_AGE - 1}.`,
  },
  exit: {
    name: "the age you leave",
    min: MIN_AGE + 1,
    max: LAST_AGE,
    whole: true,
    range: `Enter a whole age, at most ${LAST_AGE}.`,
  },
  corpus: {
    name: "what is in the account, or 0",
    min: 0,
    max: MAX_CORPUS,
    range: "Enter an amount from ₹0 to ₹100 crore.",
  },
  monthly: {
    name: "the monthly contribution, or 0",
    min: 0,
    max: MAX_MONTHLY,
    range: "Enter an amount from ₹0 to ₹1 crore.",
  },
  rise: upTo("the yearly rise, or 0", MAX_RISE),
  rate: upTo("the expected return", MAX_RATE),
  share: upTo("the share for the annuity", 100),
  annuityRate: upTo("the annuity rate", MAX_RATE),
  inflation: upTo("inflation, or 0", MAX_RATE),
};

/** The corpus, its division and the pension, or what is wrong with the inputs. */
export function plan(input: Input): Result {
  const values = {} as Record<Exclude<Field, "leaving">, number>;
  for (const field of Object.keys(RULES) as Exclude<Field, "leaving">[]) {
    const rule = RULES[field];
    if (input[field].trim() === "") return { ok: false, field, error: `Enter ${rule.name}.` };
    const value = parseNumber(input[field]);
    if (value === null) return { ok: false, field, error: "Use digits, such as 8.5 or 1,00,000." };
    if (value < rule.min || value > rule.max || (rule.whole && !Number.isInteger(value))) {
      return { ok: false, field, error: rule.range };
    }
    values[field] = value;
  }
  const { age, exit } = values;
  if (exit <= age) {
    return { ok: false, field: "exit", error: "The age you leave must be above your age now." };
  }
  if (input.leaving === "late" && input.sector === "government") {
    return {
      ok: false,
      field: "leaving",
      error: "The rules for joining at 60 or later are for other subscribers.",
    };
  }
  if (input.leaving === "late" && age < NORMAL_AGE) {
    return { ok: false, field: "leaving", error: "This is for people who are 60 or older now." };
  }
  if (input.leaving === "early" && input.sector === "other" && exit >= NORMAL_AGE) {
    return { ok: false, field: "leaving", error: "From age 60 the normal exit rules apply." };
  }

  const table = build(values.corpus, values.monthly, values.rise, values.rate, age, exit);
  const last = table[table.length - 1] as YearRow;
  if (last.corpus === 0) {
    return { ok: false, field: "monthly", error: "Enter a contribution or a starting amount." };
  }
  const split = divide(last.corpus, input.sector, input.leaving, values.share);
  const years = exit - age;
  return {
    ok: true,
    years,
    corpus: last.corpus,
    paid: last.paid,
    growth: last.corpus - values.corpus - last.paid,
    split,
    pension: (split.annuity * values.annuityRate) / 1200,
    today: 1 / (1 + values.inflation / 100) ** years,
    table,
  };
}

/** The year-by-year table as CSV, with plain numbers that a spreadsheet can add up. */
export function tableCsv(table: readonly YearRow[]): string {
  const lines = table.map((row) => `${row.age},${row.paid.toFixed(2)},${row.corpus.toFixed(2)}`);
  return `${["Age,Paid in from now (INR),Corpus (INR)", ...lines].join("\r\n")}\r\n`;
}
