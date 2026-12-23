import { describe, expect, it } from "vitest";
import { calculate, decimalText, fractionText, mixedText, type Operation, read } from "./logic";

const answer = (a: string, b: string, operation: Operation) => {
  const result = calculate(a, b, operation);
  if (!result.ok) return `${result.field}: ${result.error}`;
  return result.answer ? fractionText(result.answer) : result.relation;
};

describe("calculate", () => {
  it("gives the known answers", () => {
    expect(answer("1/2", "1/3", "add")).toBe("5/6");
    expect(answer("1/2", "1/3", "subtract")).toBe("1/6");
    expect(answer("1/3", "1/2", "subtract")).toBe("-1/6");
    expect(answer("2/3", "3/4", "multiply")).toBe("1/2");
    expect(answer("1 1/2", "3/4", "divide")).toBe("2");
    expect(answer("1/2", "-3/4", "divide")).toBe("-2/3");
    expect(answer("0.1", "0.2", "add")).toBe("3/10");
    expect(answer("6/8", "", "simplify")).toBe("3/4");
    expect(answer("1/3", "0.33", "compare")).toBe(">");
    expect(answer("-1/2", "-2/4", "compare")).toBe("=");
    expect(answer("0/5", "1/3", "multiply")).toBe("0");
  });

  it("agrees with cross multiplication for every small pair", () => {
    const wrong: string[] = [];
    for (let a = -5; a <= 5; a += 1)
      for (let b = 1; b <= 5; b += 1)
        for (let c = -5; c <= 5; c += 1)
          for (let d = 1; d <= 5; d += 1) {
            const checks: [Operation, number, number][] = [
              ["add", a * d + c * b, b * d],
              ["subtract", a * d - c * b, b * d],
              ["multiply", a * c, b * d],
              ["divide", a * d, b * c],
            ];
            for (const [operation, n, down] of checks) {
              if (down === 0) continue;
              const result = calculate(`${a}/${b}`, `${c}/${d}`, operation);
              if (!result.ok || !result.answer) wrong.push(`${a}/${b} ${operation} ${c}/${d}`);
              else if (result.answer.n * BigInt(down) !== result.answer.d * BigInt(n))
                wrong.push(`${a}/${b} ${operation} ${c}/${d} value`);
              else if (result.answer.d <= 0n) wrong.push("sign");
            }
          }
    expect(wrong).toEqual([]);
  });

  it("shows the working", () => {
    const result = calculate("1 1/2", "2/3", "add");
    expect(result.ok && result.steps.map((s) => s.text)).toEqual([
      "1 1/2 = (1 × 2 + 1)/2 = 3/2",
      "3/2 = 9/6 and 2/3 = 4/6",
      "9/6 + 4/6 = 13/6",
      "13/6 = 2 1/6",
    ]);
    const divided = calculate("-3/4", "3/8", "divide");
    expect(divided.ok && divided.steps.map((s) => s.text)).toEqual([
      "(-3/4) ÷ 3/8 = (-3/4) × 8/3",
      "((-3) × 8)/(4 × 3) = -24/12",
      "-24/12 = -2",
    ]);
    const plain = calculate("3/4", "", "simplify");
    expect(plain.ok && plain.steps).toEqual([{ title: "Already in lowest terms", text: "3/4" }]);
  });

  it("refuses with the box and the reason", () => {
    expect(answer("1/0", "1", "add")).toBe("first: The bottom number cannot be 0.");
    expect(answer("1", "0/3", "divide")).toBe("second: Dividing by 0 has no answer.");
    expect(answer("1", "", "add")).toMatch(/^second: Enter a number/);
    expect(answer("1/2/3", "1", "add")).toBe("first: “1/2/3” is not a fraction or a number.");
    expect(answer("9".repeat(31), "1", "add")).toBe("first: Use at most 30 digits.");
    for (const text of ["x", ".", "1.5/2", "1 2", "--1", "1e3"])
      expect(answer(text, "1", "add")).toMatch(/is not a fraction/);
  });
});

describe("reading and writing", () => {
  it("reads other ways of writing it", () => {
    const value = (text: string) => {
      const result = read(text);
      return result.ok ? fractionText(result.value) : result.error;
    };
    expect(["1½", "¾", "- 1 / 2", "\u22123", "3\u20444", "+2", ".5", "2.50"].map(value)).toEqual([
      "3/2",
      "3/4",
      "-1/2",
      "-3",
      "3/4",
      "2",
      "1/2",
      "5/2",
    ]);
  });

  it("writes mixed numbers and repeating decimals", () => {
    expect([mixedText({ n: 11n, d: 4n }), mixedText({ n: -3n, d: 2n })]).toEqual([
      "2 3/4",
      "-1 1/2",
    ]);
    const decimals: [bigint, bigint, string][] = [
      [1n, 3n, "0.(3)"],
      [1n, 6n, "0.1(6)"],
      [22n, 7n, "3.(142857)"],
      [-1n, 8n, "-0.125"],
      [4n, 2n, "2"],
      [1n, 97n, `0.${"010309278350515463917525773195876288659793814432989690721649"}…`],
    ];
    for (const [n, d, text] of decimals) expect(decimalText({ n, d })).toBe(text);
  });
});
