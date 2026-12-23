import { describe, expect, it } from "vitest";
import { type Angle, FUNCTIONS, MAX_LENGTH, plainText, run, shownText } from "./logic";

const value = (expression: string, angle: Angle = "deg", ans = 0, mem = 0) => {
  const result = run({ expression, angle, ans, mem });
  if (!result.ok) throw new Error(`${expression}: ${result.error}`);
  return result.value;
};
const problem = (expression: string, angle: Angle = "deg") => {
  const result = run({ expression, angle, ans: 0, mem: 0 });
  return result.ok ? null : `${result.at}: ${result.error}`;
};

describe("order of operations", () => {
  it.each([
    ["2+3*4", 14],
    ["(2+3)×4", 20],
    ["10-4-3", 3],
    ["100÷10÷5", 2],
    ["2^3^2", 512],
    ["-2^2", -4],
    ["(-2)^2", 4],
    ["2^-2", 0.25],
    ["2**3", 8],
    ["--3", 3],
    ["2-−3", 5],
    ["3!^2", 36],
    ["2^3!", 64],
    ["-3²", -9],
    ["50%×80", 40],
    ["200+10%", 200.1],
    ["2(3+4)", 14],
    ["(1+2)(3+4)", 21],
    ["2√9", 6],
    ["√9^2", 9],
    ["2(3+4", 14],
    ["[1+2]*3", 9],
    ["1.5e3+.5", 1500.5],
  ])("%s", (expression, expected) => expect(value(expression)).toBe(expected));

  it("reads an unwritten multiplication from left to right", () => {
    expect(value("1/2π")).toBeCloseTo(Math.PI / 2, 14);
    expect(value("1/(2π)")).toBeCloseTo(1 / (2 * Math.PI), 14);
    expect(value("2e")).toBeCloseTo(2 * Math.E, 14);
  });
});

describe("functions", () => {
  it("is exact at the usual angles in degrees", () => {
    const row = (name: string) =>
      [0, 90, 180, 270, 360, -90].map((angle) => value(`${name}(${angle})`));
    expect(row("sin")).toEqual([0, 1, 0, -1, 0, -1]);
    expect(row("cos")).toEqual([1, 0, -1, 0, 1, 0]);
    expect(["sin(30)", "sin(210)", "cos(60)", "cos(120)"].map((text) => value(text))).toEqual([
      0.5, -0.5, 0.5, -0.5,
    ]);
    expect(plainText(value("tan(45)"))).toBe("1");
  });

  it("agrees with the platform at every other degree", () => {
    for (let angle = -720; angle <= 720; angle += 7) {
      const turn = (angle * Math.PI) / 180;
      expect(value(`sin(${angle})`)).toBeCloseTo(Math.sin(turn), 12);
      expect(value(`cos(${angle})`)).toBeCloseTo(Math.cos(turn), 12);
    }
  });

  it("works in radians, where a tail is not a value but a small sine is", () => {
    expect(value("sin(π)", "rad")).toBe(0);
    expect(value("cos(π/2)", "rad")).toBe(0);
    expect(value("sin(1e-9)", "rad")).toBe(1e-9);
    expect(value("atan(1)×4", "rad")).toBeCloseTo(Math.PI, 14);
    expect(value("atan(1)")).toBeCloseTo(45, 12);
  });

  it.each([
    ["ln(e)", 1],
    ["log(1000)", 3],
    ["log2(8)", 3],
    ["log(8,2)", 3],
    ["exp(0)", 1],
    ["sqrt(16)", 4],
    ["cbrt(-8)", -2],
    ["root(-32,5)", -2],
    ["ncr(52,5)", 2_598_960],
    ["nCr(3,5)", 0],
    ["npr(5,2)", 20],
    ["gcd(12,18)", 6],
    ["lcm(4,6)", 12],
    ["mod(-7,3)", 2],
    ["round(-2.5)", -3],
    ["floor(-2.5)", -3],
    ["ceil(2.1)", 3],
    ["abs(-4)", 4],
    ["min(3,1,2)", 1],
    ["max(3,1,2)", 3],
    ["asin(1)", 90],
    ["acos(0)", 90],
    ["sinh(0)+cosh(0)+tanh(0)", 1],
    ["asinh(0)+acosh(1)+atanh(0)", 0],
    ["0!", 1],
  ])("%s", (expression, expected) => expect(value(expression)).toBeCloseTo(expected, 12));

  it("knows every name it lists", () => {
    for (const name of FUNCTIONS) {
      const one = run({ expression: `${name}(1)`, angle: "deg", ans: 0, mem: 0 });
      const two = run({ expression: `${name}(1,2)`, angle: "deg", ans: 0, mem: 0 });
      const errors = [one, two].map((result) => (result.ok ? "" : result.error));
      expect(errors.join(), name).not.toContain("known name");
      expect(one.ok || two.ok || name === "atanh", name).toBe(true);
    }
  });

  it("uses the last answer and the memory", () => {
    expect(value("ans×2+mem", "deg", 21, 0.5)).toBe(42.5);
  });
});

describe("problems, with their place", () => {
  it.each([
    ["1/0", "1: Division by zero."],
    ["0^-1", "1: Division by zero."],
    ["mod(5,0)", "0: Division by zero."],
    ["tan(90)", "0: The tangent has no value at this angle."],
    ["ln(0)", "0: Logarithms need a number above 0."],
    ["log(2,1)", "0: A logarithm cannot have the base 1."],
    ["asin(2)", "0: asin needs a number from -1 to 1."],
    ["171!", "3: Factorials above 170 are too large."],
    ["2.5!", "3: Factorials need a whole number from 0 up."],
    ["10^400", "2: The result is too large."],
    ["1e999", "0: This number is too large."],
    ["2+", "2: Something is missing at the end."],
    ["2+*3", '2: Something is missing before "*".'],
    ["2)", "1: This closing bracket has no opening one."],
    ["()", "0: These brackets are empty."],
    ["2 3", "2: There is no sign between these two numbers."],
    ["7.5.2", "0: This number has two decimal points."],
    ["1,000", "1: Commas only separate the values of a function. Write 1000, not 1,000."],
    ["sin 30", "0: Put brackets after sin, as in sin(2)."],
    ["sin()", "0: sin needs a value."],
    ["sin(1,2)", "0: sin takes fewer values."],
    ["1+ncr(5)", "2: ncr needs two values, with a comma between them."],
    ["foo(1)", '0: "foo" is not a known name.'],
    ["2$", '1: "$" is not something this calculator reads.'],
  ])("%s", (expression, expected) => expect(problem(expression)).toBe(expected));

  it("does not take a fractional power of a negative number", () => {
    expect(problem("(-8)^(1/3)")).toMatch(/^4: Not a real number/);
  });

  it("stays within its limits", () => {
    expect(problem("1".repeat(MAX_LENGTH + 1))).toMatch(/at most 500/);
    expect(problem("(".repeat(300))).toMatch(/Too many brackets/);
    expect(problem("√".repeat(300))).toMatch(/Too many roots/);
    expect(problem(`${"2^".repeat(200)}2`)).toMatch(/Too many powers|too large/);
    expect(problem("")).toBe("0: ");
  });
});

describe("text", () => {
  it("shows no rounding tail", () => {
    expect(plainText(value("0.1+0.2"))).toBe("0.3");
    expect(value("0.3-0.1-0.2")).toBe(0);
    expect(plainText(value("√(2)^2"))).toBe("2");
  });

  it("groups digits and writes powers of ten", () => {
    expect(shownText(1234567.25)).toBe("1,234,567.25");
    expect(shownText(-1234)).toBe("−1,234");
    expect(shownText(0.0001234)).toBe("0.0001234");
    expect(shownText(1.5e20)).toBe("1.5 × 10^20");
    expect(shownText(-1.2e-9)).toBe("−1.2 × 10^−9");
  });

  it("can be typed back in", () => {
    for (const number of [1 / 3, 6.02e23, 1.2e-9, -42]) {
      expect(value(plainText(number))).toBeCloseTo(
        number,
        12 - Math.max(0, Math.log10(Math.abs(number))),
      );
    }
  });
});
