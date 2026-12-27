// Grade Calculator: a weighted course grade, and the final exam score a target needs. Marks are
// percentages; a mark typed as points, such as 18/20, is turned into one. Weights may add up to
// anything: the average divides by the weights of the rows that have a mark.

export const MAX_ROWS = 40;

export interface Row {
  name: string;
  mark: string;
  weight: string;
}

export interface Band {
  letter: string;
  from: number;
}

/** A common scale in the United States, offered as a start. Schools differ, so it can be edited. */
export const DEFAULT_SCALE = "A 90\nB 80\nC 70\nD 60\nF 0";

/** Two decimals, without the stray digits of binary fractions. */
export function round2(value: number): number {
  const rounded = Math.round((Math.abs(value) + 1e-9) * 100) / 100;
  return value < 0 && rounded !== 0 ? -rounded : rounded;
}

export const percentText = (value: number): string => `${round2(value)}%`;

/** Reads "85", "85.5%" or "18/20" as a percentage from 0 to 200; null when it is not a mark. */
export function readMark(text: string): number | null {
  const match = /^(\d+\.?\d*|\.\d+)\s*(?:%|\/\s*(\d+\.?\d*|\.\d+))?$/.exec(text.trim());
  if (!match) return null;
  const value = match[2] ? (Number(match[1]) / Number(match[2])) * 100 : Number(match[1]);
  return Number.isFinite(value) && value <= 200 ? value : null;
}

/** Reads a weight such as "20" or "20%", above 0 and up to 1,000; null otherwise. */
export function readWeight(text: string): number | null {
  const match = /^(\d+\.?\d*|\.\d+)\s*%?$/.exec(text.trim());
  const value = match ? Number(match[1]) : 0;
  return value > 0 && value <= 1000 ? value : null;
}

export interface RowErrors {
  mark?: string;
  weight?: string;
}

export interface Course {
  errors: RowErrors[];
  /** The weighted average of the marked rows; null when there is none or a row has an error. */
  average: number | null;
  /** The weights of the rows with a mark, and of every row. */
  marked: number;
  total: number;
}

export function course(rows: readonly Row[]): Course {
  let sum = 0;
  let marked = 0;
  let total = 0;
  const errors = rows.map((row): RowErrors => {
    const found: RowErrors = {};
    const hasMark = row.mark.trim() !== "";
    const hasWeight = row.weight.trim() !== "";
    const mark = readMark(row.mark);
    const weight = readWeight(row.weight);
    if (hasMark && mark === null) found.mark = "Enter a percentage or points such as 18/20.";
    if (hasWeight && weight === null) found.weight = "Enter a number above 0.";
    if (hasMark && !hasWeight) found.weight = "Enter the weight.";
    if (weight !== null) {
      total += weight;
      if (mark !== null) {
        marked += weight;
        sum += mark * weight;
      }
    }
    return found;
  });
  const bad = errors.some((e) => e.mark || e.weight);
  return { errors, average: bad || marked === 0 ? null : sum / marked, marked, total };
}

/** Reads a scale, one letter and its lowest percentage per line, or says which line is wrong. */
export function readScale(
  text: string,
): { ok: true; bands: Band[] } | { ok: false; error: string } {
  const bands: Band[] = [];
  for (const line of text.split("\n")) {
    if (line.trim() === "") continue;
    const match = /^(\S.{0,19}?)[\s:=]+(\d+\.?\d*)\s*%?$/.exec(line.trim());
    if (!match) return { ok: false, error: `“${line.trim().slice(0, 30)}” should look like: B 80` };
    bands.push({ letter: match[1] ?? "", from: Number(match[2]) });
  }
  if (bands.length === 0) return { ok: false, error: "Enter at least one line, such as A 90." };
  return { ok: true, bands: bands.sort((a, b) => b.from - a.from) };
}

/** The letter of a grade as shown, so 89.995 counts as the 90 that the page prints. */
export function letterOf(grade: number, bands: readonly Band[]): string {
  return bands.find((band) => round2(grade) >= band.from)?.letter ?? "";
}

export type FinalField = "current" | "weight" | "target";

export type Final =
  | {
      ok: true;
      /** The grade so far and the weight of the final, as read. */
      current: number;
      weight: number;
      /** The score needed on the final; may be below 0 or above 100. */
      needed: number;
      status: "secured" | "possible" | "beyond";
      /** The course grade with 0% and with 100% on the final. */
      lowest: number;
      highest: number;
    }
  | { ok: false; field: FinalField; error: string };

/** The course grade for a score on the final, whose weight is a percentage of the course. */
export const withFinal = (current: number, weight: number, score: number): number =>
  (current * (100 - weight) + score * weight) / 100;

export function finalNeeded(input: Record<FinalField, string>): Final {
  const current = readMark(input.current);
  if (current === null)
    return { ok: false, field: "current", error: "Enter your grade so far, such as 82." };
  const weight = readWeight(input.weight);
  if (weight === null || weight > 100)
    return { ok: false, field: "weight", error: "Enter a percentage above 0 and up to 100." };
  const target = readMark(input.target);
  if (target === null)
    return { ok: false, field: "target", error: "Enter the grade you want, such as 85." };
  const needed = (target * 100 - current * (100 - weight)) / weight;
  const shown = round2(needed);
  return {
    ok: true,
    current,
    weight,
    needed,
    status: shown <= 0 ? "secured" : shown > 100 ? "beyond" : "possible",
    lowest: withFinal(current, weight, 0),
    highest: withFinal(current, weight, 100),
  };
}
