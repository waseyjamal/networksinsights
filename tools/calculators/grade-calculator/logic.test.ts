import { describe, expect, it } from "vitest";
import {
  course,
  DEFAULT_SCALE,
  finalNeeded,
  letterOf,
  percentText,
  readMark,
  readScale,
  readWeight,
  withFinal,
} from "./logic";

const row = (mark: string, weight: string) => ({ name: "", mark, weight });

describe("reading", () => {
  it("takes percentages and points", () => {
    expect(["85", " 85.5% ", "18/20", "0", ".5", "22 / 20"].map(readMark)).toEqual([
      85, 85.5, 90, 0, 0.5, 110.00000000000001,
    ]);
    for (const text of ["", "A", "-5", "5/0", "201", "1/2/3", "1e2"])
      expect(readMark(text)).toBeNull();
    expect(["20", "20%", "0", "-1", "1001", ""].map(readWeight)).toEqual([
      20,
      20,
      null,
      null,
      null,
      null,
    ]);
  });
});

describe("course", () => {
  it("weights the marks it has and leaves empty rows out", () => {
    const result = course([row("18/20", "20"), row("76", "30"), row("", "50"), row("", "")]);
    expect(result).toMatchObject({ average: 81.6, marked: 50, total: 100 });
    expect(course([row("", "50")]).average).toBeNull();
  });

  it("does not need weights that add up to 100", () => {
    expect(course([row("80", "1"), row("90", "3")]).average).toBe(87.5);
  });

  it("marks the box that is wrong and gives no average", () => {
    const result = course([row("abc", "20"), row("80", ""), row("80", "0")]);
    expect(result.average).toBeNull();
    expect(result.errors).toEqual([
      { mark: "Enter a percentage or points such as 18/20." },
      { weight: "Enter the weight." },
      { weight: "Enter a number above 0." },
    ]);
  });
});

describe("letters", () => {
  it("sorts the scale and uses the grade as printed", () => {
    const scale = readScale("F 0\nB+: 87\n\nA- = 90%\nB 83");
    if (!scale.ok) throw new Error(scale.error);
    expect(scale.bands.map((b) => b.letter)).toEqual(["A-", "B+", "B", "F"]);
    expect([90, 89.996, 89.99, 83, 82.9].map((g) => letterOf(g, scale.bands))).toEqual([
      "A-",
      "A-",
      "B+",
      "B",
      "F",
    ]);
    expect(readScale(DEFAULT_SCALE).ok).toBe(true);
    expect(letterOf(10, [{ letter: "A", from: 90 }])).toBe("");
  });

  it("names a wrong line", () => {
    expect(readScale("A 90\nB")).toEqual({ ok: false, error: "“B” should look like: B 80" });
    expect(readScale(" \n").ok).toBe(false);
  });
});

describe("finalNeeded", () => {
  const need = (current: string, weight: string, target: string) => {
    const result = finalNeeded({ current, weight, target });
    return result.ok ? `${result.status} ${percentText(result.needed)}` : result.field;
  };

  it("finds the score, and says when it is certain or out of reach", () => {
    expect(need("82", "30", "85")).toBe("possible 92%");
    expect(need("95", "20", "70")).toBe("secured -30%");
    expect(need("60", "20", "80")).toBe("beyond 160%");
    expect(need("50", "50", "75")).toBe("possible 100%");
    expect(need("70", "100", "65")).toBe("possible 65%");
  });

  it("gives the range, and the needed score leads back to the target", () => {
    const result = finalNeeded({ current: "82", weight: "30", target: "85" });
    if (!result.ok) throw new Error(result.error);
    expect(result.lowest).toBeCloseTo(57.4, 9);
    expect(result.highest).toBeCloseTo(87.4, 9);
    expect(withFinal(82, 30, result.needed)).toBeCloseTo(85, 9);
  });

  it("names the wrong box", () => {
    expect(need("", "30", "85")).toBe("current");
    expect(need("82", "101", "85")).toBe("weight");
    expect(need("82", "30", "x")).toBe("target");
  });
});

it("prints two decimals at most", () => {
  expect([1.005, 66.666, 90, -0.001].map(percentText)).toEqual(["1.01%", "66.67%", "90%", "0%"]);
});
