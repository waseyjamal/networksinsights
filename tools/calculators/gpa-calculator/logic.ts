// Pure logic of GPA Calculator: grade points weighted by credits, over one term and together with
// earlier terms, and the average that is still needed to reach a target.
// GPA = Σ(credits × points) ÷ Σ credits.

export const MAX_ROWS = 40;
export const MAX_CREDITS = 1000;
const MAX_GRADES = 30;
const MAX_POINTS = 100;

export type ScaleId = "four" | "plus" | "ten";

/** Common scales as text, one grade and its points a line. A visitor can replace them. */
export const SCALES: Readonly<Record<ScaleId, { label: string; text: string }>> = {
  four: {
    label: "4.0 scale (A+ and A are 4.0)",
    text: "A+ 4.0\nA 4.0\nA- 3.7\nB+ 3.3\nB 3.0\nB- 2.7\nC+ 2.3\nC 2.0\nC- 1.7\nD+ 1.3\nD 1.0\nD- 0.7\nF 0",
  },
  plus: {
    label: "4.3 scale (A+ is 4.3)",
    text: "A+ 4.3\nA 4.0\nA- 3.7\nB+ 3.3\nB 3.0\nB- 2.7\nC+ 2.3\nC 2.0\nC- 1.7\nD+ 1.3\nD 1.0\nD- 0.7\nF 0",
  },
  ten: {
    label: "10-point scale (O, A+, A, B+)",
    text: "O 10\nA+ 9\nA 8\nB+ 7\nB 6\nC 5\nP 4\nF 0",
  },
};

export interface Grade {
  name: string;
  points: number;
}

export type Scale = { ok: true; grades: Grade[]; top: number } | { ok: false; error: string };

/** Reads a scale: a grade, a space and its points on every line. */
export function readScale(text: string): Scale {
  const grades: Grade[] = [];
  const lines = text.split("\n").map((line) => line.trim());
  for (const [index, line] of lines.entries()) {
    if (line === "") continue;
    const parts = /^(\S{1,12})\s+(\d+(?:\.\d+)?)$/.exec(line);
    const name = parts?.[1] ?? "";
    const points = Number(parts?.[2]);
    if (!parts || points > MAX_POINTS) {
      return {
        ok: false,
        error: `Line ${index + 1}: write a grade and its points, such as B+ 3.3.`,
      };
    }
    if (grades.some((grade) => grade.name === name)) {
      return { ok: false, error: `Line ${index + 1}: ${name} is there twice.` };
    }
    grades.push({ name, points });
  }
  if (grades.length < 2 || grades.length > MAX_GRADES) {
    return { ok: false, error: `Enter 2 to ${MAX_GRADES} grades.` };
  }
  const top = Math.max(...grades.map((grade) => grade.points));
  if (top === 0) return { ok: false, error: "At least one grade needs points above 0." };
  return { ok: true, grades, top };
}

export interface Row {
  name: string;
  /** The name of a grade on the scale, or empty for a course without one yet. */
  grade: string;
  credits: string;
  /** Points added for a harder course on a weighted scale. */
  extra: number;
}

const parse = (text: string): number | null =>
  /^\s*(\d+\.?\d*|\.\d+)\s*$/.test(text) ? Number(text) : null;

/** Two decimals, as transcripts show it; halves go up. */
export const gpaText = (value: number): string =>
  (Math.round((value + 1e-9) * 100) / 100).toFixed(2);

/** A sum of credits or points without needless decimals. */
export const sumText = (value: number): string => String(Math.round(value * 100) / 100);

export interface Term {
  credits: number;
  points: number;
  gpa: number | null;
  /** What is wrong with the credits of each row, or null. */
  errors: (string | null)[];
}

/** The GPA of one term. A row without a grade is left out; a failed course gets no extra points. */
export function term(rows: readonly Row[], grades: readonly Grade[], weighted: boolean): Term {
  let credits = 0;
  let points = 0;
  const errors = rows.map((row) => {
    const grade = grades.find((entry) => entry.name === row.grade);
    if (row.credits.trim() === "" && !grade) return null;
    const value = parse(row.credits);
    if (value === null || value > MAX_CREDITS) return `Enter credits from 0 to ${MAX_CREDITS}.`;
    if (!grade) return null;
    credits += value;
    points += value * (grade.points + (weighted && grade.points > 0 ? row.extra : 0));
    return null;
  });
  return { credits, points, gpa: credits > 0 ? points / credits : null, errors };
}

export interface Earlier {
  gpa: string;
  credits: string;
}

export type Overall =
  | { ok: true; gpa: number; credits: number }
  | { ok: false; field: keyof Earlier | null; error: string };

/** The GPA of earlier terms and this one together. Both boxes empty means that there were none. */
export function overall(now: Term, earlier: Earlier): Overall {
  if (earlier.gpa.trim() === "" && earlier.credits.trim() === "") {
    return now.gpa === null
      ? { ok: false, field: null, error: "" }
      : { ok: true, gpa: now.gpa, credits: now.credits };
  }
  const gpa = parse(earlier.gpa);
  if (gpa === null || gpa > MAX_POINTS) {
    return { ok: false, field: "gpa", error: "Enter the GPA before this term." };
  }
  const credits = parse(earlier.credits);
  if (credits === null || credits === 0 || credits > MAX_CREDITS) {
    return { ok: false, field: "credits", error: "Enter the credits behind that GPA." };
  }
  const all = credits + now.credits;
  return { ok: true, gpa: (gpa * credits + now.points) / all, credits: all };
}

export interface TargetInput {
  gpa: string;
  credits: string;
  target: string;
  left: string;
}

export type Target =
  | {
      ok: true;
      status: "secured" | "possible" | "beyond";
      needed: number;
      /** The GPA at the end with no points, and with full points, in every remaining credit. */
      lowest: number;
      highest: number;
      /** The GPA at the end for an average of `average` in what is left. */
      ends: { average: number; gpa: number }[];
    }
  | { ok: false; field: keyof TargetInput; error: string };

/** The average needed in the remaining credits to finish on a target. */
export function target(input: TargetInput, top: number): Target {
  const values = { gpa: 0, credits: 0, target: 0, left: 0 };
  const limits = { gpa: top, credits: MAX_CREDITS, target: top, left: MAX_CREDITS };
  for (const field of ["gpa", "credits", "target", "left"] as const) {
    const value = parse(input[field]);
    if (value === null || value > limits[field]) {
      return { ok: false, field, error: `Enter a number from 0 to ${limits[field]}.` };
    }
    values[field] = value;
  }
  if (values.left === 0)
    return { ok: false, field: "left", error: "Enter the credits still to come." };
  const all = values.credits + values.left;
  const end = (average: number) => (values.gpa * values.credits + average * values.left) / all;
  const needed = (values.target * all - values.gpa * values.credits) / values.left;
  return {
    ok: true,
    status: needed <= 1e-9 ? "secured" : needed > top + 1e-9 ? "beyond" : "possible",
    needed,
    lowest: end(0),
    highest: end(top),
    ends: [1, 0.9, 0.8, 0.7, 0.6, 0.5].map((part) => ({
      average: top * part,
      gpa: end(top * part),
    })),
  };
}
