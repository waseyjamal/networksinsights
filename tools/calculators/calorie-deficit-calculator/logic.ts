// Calorie Deficit Calculator: the energy an adult uses in a day (Mifflin-St Jeor times an activity
// level), a daily intake for a chosen pace, and a week-by-week estimate that works the use out again
// as the weight falls. The published figures and their sources are in sources.ts.

import {
  ACTIVITY,
  type ActivityId,
  KCAL_PER_POUND,
  LEAST_BMI,
  LEAST_INTAKE,
  MAX_AGE,
  MIN_AGE,
} from "./sources";

export const KG_PER_POUND = 0.45359237;
export const CM_PER_INCH = 2.54;
/** Longest estimate, in weeks. */
export const MAX_WEEKS = 156;

export type System = "metric" | "imperial";
export type Sex = "female" | "male";

/** The form as typed. Keep it in step with `input` in tool.config.ts. */
export interface Input {
  system: System;
  sex: Sex;
  age: string;
  cm: string;
  feet: string;
  inches: string;
  weight: string;
  goal: string;
  activity: ActivityId;
  /** Pounds a week. */
  pace: number;
}

export type Field = "age" | "cm" | "feet" | "inches" | "weight" | "goal";

export interface Week {
  week: number;
  kg: number;
  /** Energy used in a day at this weight. */
  burn: number;
}

export interface Plan {
  ok: true;
  resting: number;
  burn: number;
  intake: number;
  deficit: number;
  /** The deficit that the chosen pace asks for; larger than `deficit` when the least intake cut it. */
  wanted: number;
  raised: boolean;
  weeks: Week[];
  /** Weeks to the goal, or null when the estimate levels off or runs out before it. */
  reached: number | null;
  /** Weeks to the goal by the simple 3,500-calorie rule, for comparison. */
  simple: number;
}

export type Result = Plan | { ok: false; field: Field | null; error: string };

const NUMBER = /^(\d+\.?\d*|\.\d+)$/;
const read = (text: string): number => (NUMBER.test(text.trim()) ? Number(text) : Number.NaN);

/** Energy used at rest in a day, by the simplified Mifflin-St Jeor equation. */
export function restingEnergy(sex: Sex, kg: number, cm: number, age: number): number {
  return 10 * kg + 6.25 * cm - 5 * age + (sex === "male" ? 5 : -161);
}

export const toUnits = (kg: number, system: System): number =>
  system === "metric" ? kg : kg / KG_PER_POUND;

export function weightText(kg: number, system: System): string {
  return `${toUnits(kg, system).toFixed(1)} ${system === "metric" ? "kg" : "lb"}`;
}

/** Calories to the nearest 10: the estimate is not finer than that. */
export const calories = (value: number): string =>
  (Math.round(value / 10) * 10).toLocaleString("en-US");

export function plan(input: Input): Result {
  const fail = (field: Field | null, error: string): Result => ({ ok: false, field, error });
  const age = /^\d{1,3}$/.test(input.age.trim()) ? Number(input.age) : 0;
  if (age < MIN_AGE || age > MAX_AGE)
    return fail("age", `Enter an age from ${MIN_AGE} to ${MAX_AGE}, the ages the equation covers.`);
  let cm = read(input.cm);
  if (input.system === "imperial") {
    const feet = read(input.feet);
    const inches = input.inches.trim() === "" ? 0 : read(input.inches);
    if (Number.isNaN(feet)) return fail("feet", "Enter the feet.");
    if (!(inches < 12)) return fail("inches", "Enter 0 to 11.9 inches.");
    cm = (feet * 12 + inches) * CM_PER_INCH;
  }
  if (!(cm >= 120 && cm <= 230))
    return fail(
      input.system === "metric" ? "cm" : "feet",
      input.system === "metric" ? "Enter 120 to 230 cm." : "Enter a height from 4 to 7.5 feet.",
    );
  const scale = input.system === "metric" ? 1 : KG_PER_POUND;
  const kg = read(input.weight) * scale;
  if (!(kg >= 30 && kg <= 300))
    return fail(
      "weight",
      input.system === "metric" ? "Enter 30 to 300 kg." : "Enter 67 to 661 lb.",
    );
  const least = LEAST_BMI * (cm / 100) ** 2;
  if (kg <= least)
    return fail(
      null,
      `This weight is at or below a BMI of ${LEAST_BMI} for this height, where adults count as underweight, so no deficit is shown. Please talk to a doctor.`,
    );
  const goal = read(input.goal) * scale;
  if (Number.isNaN(goal)) return fail("goal", "Enter the weight you want to reach.");
  if (goal < least) {
    // Rounded up, so that the weight shown is itself accepted.
    const shown = Math.ceil(toUnits(least, input.system) * 10) / 10;
    return fail(
      "goal",
      `For this height the lowest goal is ${shown} ${input.system === "metric" ? "kg" : "lb"}, a BMI of ${LEAST_BMI}.`,
    );
  }
  if (goal >= kg) return fail("goal", "The goal must be below the current weight.");

  const level = ACTIVITY.find((entry) => entry.id === input.activity)?.level ?? 1.4;
  const burnAt = (weight: number) => restingEnergy(input.sex, weight, cm, age) * level;
  const burn = burnAt(kg);
  const wanted = (input.pace * KCAL_PER_POUND) / 7;
  const floor = LEAST_INTAKE[input.sex];
  if (burn <= floor)
    return fail(
      null,
      `The estimated use, ${calories(burn)} calories a day, is not above the lowest intake this page shows, ${calories(floor)}. A deficit needs a doctor or a dietitian here.`,
    );
  const intake = Math.max(floor, burn - wanted);

  const weeks: Week[] = [{ week: 0, kg, burn }];
  let weight = kg;
  let reached: number | null = null;
  for (let week = 1; week <= MAX_WEEKS && reached === null; week += 1) {
    const lost = ((burnAt(weight) - intake) * 7 * KG_PER_POUND) / KCAL_PER_POUND;
    // Under 20 grams a week the weight has levelled off for any practical purpose.
    if (lost < 0.02) break;
    weight -= lost;
    if (weight <= goal) {
      weight = goal;
      reached = week;
    }
    weeks.push({ week, kg: weight, burn: burnAt(weight) });
  }
  const deficit = burn - intake;
  const simple = Math.ceil(((kg - goal) / KG_PER_POUND) * (KCAL_PER_POUND / (deficit * 7)) - 1e-9);
  return {
    ok: true,
    resting: burn / level,
    burn,
    intake,
    deficit,
    wanted,
    raised: burn - wanted < floor,
    weeks,
    reached,
    simple,
  };
}

/** The rows worth showing: the start, every fourth week and the last. */
export const milestones = (weeks: readonly Week[]): Week[] =>
  weeks.filter((entry, index) => entry.week % 4 === 0 || index === weeks.length - 1);
