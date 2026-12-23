import { describe, expect, it } from "vitest";
import { calories, type Input, milestones, plan, restingEnergy, weightText } from "./logic";
import { ACTIVITY, LEAST_INTAKE, PACES } from "./sources";

const form = (changes: Partial<Input> = {}): Input => ({
  system: "metric",
  sex: "female",
  age: "35",
  cm: "165",
  feet: "5",
  inches: "5",
  weight: "80",
  goal: "70",
  activity: "light",
  pace: 1,
  ...changes,
});
const ok = (changes: Partial<Input> = {}) => {
  const result = plan(form(changes));
  if (!result.ok) throw new Error(result.error);
  return result;
};
const refused = (changes: Partial<Input>) => {
  const result = plan(form(changes));
  return result.ok ? "accepted" : `${result.field}: ${result.error}`;
};

describe("plan", () => {
  it("follows the published equation", () => {
    // 10 × 80 + 6.25 × 165 − 5 × 35 − 161 = 1495.25; for a man + 5 instead.
    expect(restingEnergy("female", 80, 165, 35)).toBe(1495.25);
    expect(restingEnergy("male", 80, 165, 35)).toBe(1661.25);
    const result = ok();
    expect(result.resting).toBeCloseTo(1495.25, 9);
    expect(result.burn).toBeCloseTo(2317.6375, 9);
    expect(result.intake).toBeCloseTo(1817.6375, 9);
    expect(result.raised).toBe(false);
  });

  it("gives the same plan in pounds and inches", () => {
    const metric = ok({ cm: "165.1", weight: "80", goal: "70" });
    const imperial = ok({
      system: "imperial",
      weight: String(80 / 0.45359237),
      goal: String(70 / 0.45359237),
    });
    expect(imperial.burn).toBeCloseTo(metric.burn, 6);
    expect(imperial.reached).toBe(metric.reached);
  });

  it("slows down as the weight falls, so it takes longer than the simple rule", () => {
    const result = ok();
    const losses = result.weeks.slice(1, -1).map((w, i) => (result.weeks[i]?.kg ?? 0) - w.kg);
    expect(losses[0]).toBeCloseTo(0.45359237, 9);
    for (let i = 1; i < losses.length; i += 1) expect(losses[i]).toBeLessThan(losses[i - 1] ?? 0);
    expect(result.simple).toBe(23);
    expect(result.reached).toBeGreaterThan(23);
    expect(result.weeks.at(-1)?.kg).toBe(70);
  });

  it("never goes below the least intake, for any valid person", () => {
    const broken: string[] = [];
    for (const sex of ["female", "male"] as const)
      for (const age of ["19", "50", "78"])
        for (const weight of ["55", "80", "140"])
          for (const { id } of ACTIVITY)
            for (const pace of PACES) {
              const result = plan(form({ sex, age, weight, goal: "52", activity: id, pace }));
              if (result.ok && (result.intake < LEAST_INTAKE[sex] || result.deficit > 1000.0001))
                broken.push([sex, age, weight, id, pace].join(" "));
            }
    expect(broken).toEqual([]);
    const small = ok({ weight: "60", goal: "55", activity: "sitting", pace: 2 });
    expect(small).toMatchObject({ intake: 1200, raised: true, wanted: 1000 });
    expect(small.deficit).toBeLessThan(1000);
  });

  it("says when the weight levels off before the goal", () => {
    const result = ok({ weight: "120", goal: "60", pace: 0.5, activity: "sitting" });
    expect(result.reached).toBeNull();
    expect(result.weeks.at(-1)?.kg).toBeGreaterThan(60);
  });

  it("refuses what is unsafe or outside the equation", () => {
    expect(refused({ age: "18" })).toMatch(/^age: Enter an age from 19 to 78/);
    expect(refused({ age: "79" })).toMatch(/^age/);
    expect(refused({ cm: "100" })).toBe("cm: Enter 120 to 230 cm.");
    expect(refused({ system: "imperial", inches: "12" })).toMatch(/^inches/);
    expect(refused({ weight: "" })).toBe("weight: Enter 30 to 300 kg.");
    expect(refused({ goal: "80" })).toMatch(/^goal: The goal must be below/);
    // 18.5 × 1.65² = 50.37 kg.
    expect(refused({ goal: "50.3" })).toBe(
      "goal: For this height the lowest goal is 50.4 kg, a BMI of 18.5.",
    );
    expect(refused({ goal: "50.4" })).toBe("accepted");
    expect(refused({ weight: "50", goal: "45" })).toMatch(/^null: This weight is at or below/);
    expect(
      refused({ age: "78", cm: "150", weight: "45", goal: "42", activity: "sitting" }),
    ).toMatch(/^null: The estimated use/);
  });
});

it("writes figures no finer than the estimate", () => {
  expect(calories(2317.6)).toBe("2,320");
  expect(weightText(70, "imperial")).toBe("154.3 lb");
  expect(
    milestones(ok().weeks)
      .map((w) => w.week)
      .slice(0, 3),
  ).toEqual([0, 4, 8]);
  expect(milestones(ok().weeks).at(-1)?.kg).toBe(70);
});
