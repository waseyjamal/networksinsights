import { describe, expect, it } from "vitest";
import { gpaText, overall, type Row, readScale, SCALES, sumText, target, term } from "./logic";

const grades = (text: string) => {
  const scale = readScale(text);
  if (!scale.ok) throw new Error(scale.error);
  return scale.grades;
};
const row = (grade: string, credits: string, extra = 0): Row => ({
  name: "",
  grade,
  credits,
  extra,
});
const FOUR = grades(SCALES.four.text);
const EXAMPLE = [row("A", "3"), row("B+", "4"), row("B", "3")];

describe("readScale", () => {
  it("reads every scale the page offers", () => {
    expect(Object.values(SCALES).map(({ text }) => readScale(text))).toMatchObject([
      { ok: true, top: 4 },
      { ok: true, top: 4.3 },
      { ok: true, top: 10 },
    ]);
  });

  it("says which line is wrong", () => {
    expect(readScale("A 4\nB")).toMatchObject({
      ok: false,
      error: expect.stringMatching(/^Line 2/),
    });
    expect(readScale("A 4\n\nA 3")).toMatchObject({ error: "Line 3: A is there twice." });
    expect(readScale("A 101\nB 3").ok).toBe(false);
    expect(readScale("A 4").ok).toBe(false);
    expect(readScale("A 0\nB 0").ok).toBe(false);
    expect(readScale(Array.from({ length: 31 }, (_, i) => `G${i} 1`).join("\n")).ok).toBe(false);
  });
});

describe("term", () => {
  it("weighs grades by credits", () => {
    const result = term(EXAMPLE, FOUR, false);
    expect(result.credits).toBe(10);
    expect(result.points).toBeCloseTo(34.2, 9);
    expect(gpaText(result.gpa ?? 0)).toBe("3.42");
  });

  it("leaves out a course without a grade and counts a failed one", () => {
    expect(term([...EXAMPLE, row("", "5")], FOUR, false).credits).toBe(10);
    expect(term([row("A", "3"), row("F", "3")], FOUR, false).gpa).toBe(2);
    expect(term([row("", "")], FOUR, false)).toMatchObject({ gpa: null, errors: [null] });
    expect(term([row("A", "0")], FOUR, false).gpa).toBeNull();
  });

  it("adds extra points only when weighted, and never to a failed course", () => {
    expect(term([row("A", "3", 1)], FOUR, true).gpa).toBe(5);
    expect(term([row("A", "3", 1)], FOUR, false).gpa).toBe(4);
    expect(term([row("F", "3", 1)], FOUR, true).gpa).toBe(0);
  });

  it("reports bad credits", () => {
    expect(term([row("A", "x"), row("A", ""), row("A", "1001")], FOUR, false).errors).toEqual(
      Array(3).fill("Enter credits from 0 to 1000."),
    );
  });
});

describe("overall", () => {
  const now = term(EXAMPLE, FOUR, false);

  it("joins earlier terms by their credits", () => {
    const result = overall(now, { gpa: "3.2", credits: "30" });
    expect(result).toMatchObject({ ok: true, credits: 40 });
    expect(result.ok && gpaText(result.gpa)).toBe("3.26");
    expect(overall(now, { gpa: "", credits: "" })).toMatchObject({ ok: true, credits: 10 });
  });

  it("needs both boxes", () => {
    expect(overall(now, { gpa: "3", credits: "" })).toMatchObject({ field: "credits" });
    expect(overall(now, { gpa: "3", credits: "0" })).toMatchObject({ field: "credits" });
    expect(overall(now, { gpa: "", credits: "30" })).toMatchObject({ field: "gpa" });
    expect(overall(term([], FOUR, false), { gpa: "", credits: "" })).toMatchObject({ field: null });
  });
});

describe("target", () => {
  const input = { gpa: "3.2", credits: "60", target: "3.5", left: "60" };

  it("finds the average that ends on the target", () => {
    const result = target(input, 4);
    if (!result.ok) throw new Error(result.error);
    expect(result.needed).toBeCloseTo(3.8, 9);
    expect((3.2 * 60 + result.needed * 60) / 120).toBeCloseTo(3.5, 9);
    expect([result.lowest, result.highest].map(gpaText)).toEqual(["1.60", "3.60"]);
    expect(result.status).toBe("possible");
  });

  it("knows what is out of reach, exactly possible and already secured", () => {
    expect(target({ ...input, target: "3.7" }, 4)).toMatchObject({ status: "beyond" });
    expect(target({ ...input, target: "3.6" }, 4)).toMatchObject({ status: "possible" });
    expect(target({ ...input, target: "1.6" }, 4)).toMatchObject({ status: "secured" });
  });

  it("refuses what the scale does not have", () => {
    expect(target({ ...input, gpa: "4.1" }, 4)).toMatchObject({ field: "gpa" });
    expect(target({ ...input, target: "5" }, 4)).toMatchObject({ field: "target" });
    expect(target({ ...input, left: "0" }, 4)).toMatchObject({ field: "left" });
    expect(target({ ...input, credits: "" }, 4)).toMatchObject({ field: "credits" });
  });
});

it("rounds halves up, as transcripts do", () => {
  expect(gpaText(3.255)).toBe("3.26");
  expect(gpaText(1.005)).toBe("1.01");
  expect(sumText(34.2)).toBe("34.2");
});
