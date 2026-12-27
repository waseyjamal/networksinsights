// Fraction Calculator: exact arithmetic on fractions, mixed numbers and decimals with whole numbers
// of any size (BigInt), and the working as steps that a reader can follow on paper.

/** Most digits in one number. */
export const MAX_DIGITS = 30;
/** Most digits written after the decimal point. */
export const MAX_DECIMALS = 60;

export const OPERATIONS = ["add", "subtract", "multiply", "divide", "compare", "simplify"] as const;
export type Operation = (typeof OPERATIONS)[number];

/** n/d with d above 0; not always in lowest terms. */
export interface Fraction {
  n: bigint;
  d: bigint;
}

export interface Step {
  title: string;
  text: string;
}

export type Field = "first" | "second";

export type Result =
  | { ok: true; steps: Step[]; answer: Fraction; relation: null }
  | { ok: true; steps: Step[]; answer: null; relation: "<" | ">" | "=" }
  | { ok: false; field: Field; error: string };

const abs = (a: bigint) => (a < 0n ? -a : a);

export function gcd(a: bigint, b: bigint): bigint {
  let [x, y] = [abs(a), abs(b)];
  while (y !== 0n) [x, y] = [y, x % y];
  return x;
}

export function simplify({ n, d }: Fraction): Fraction {
  const by = gcd(n, d) || 1n;
  return { n: n / by, d: d / by };
}

export const fractionText = ({ n, d }: Fraction): string => (d === 1n ? `${n}` : `${n}/${d}`);

/** "2 3/4", "-1 1/2" or "5"; a proper fraction stays as it is. */
export function mixedText(value: Fraction): string {
  const { n, d } = simplify(value);
  const whole = abs(n) / d;
  const rest = abs(n) % d;
  if (rest === 0n || whole === 0n) return fractionText({ n, d });
  return `${n < 0n ? "-" : ""}${whole} ${rest}/${d}`;
}

/** The decimal form, with a repeating part in brackets: "0.(3)", "0.1(6)". */
export function decimalText(value: Fraction): string {
  const { n, d } = simplify(value);
  const sign = n < 0n ? "-" : "";
  const whole = `${sign}${abs(n) / d}`;
  let rest = abs(n) % d;
  if (rest === 0n) return whole;
  const seen = new Map<bigint, number>();
  let digits = "";
  while (rest !== 0n) {
    const start = seen.get(rest);
    if (typeof start === "number")
      return `${whole}.${digits.slice(0, start)}(${digits.slice(start)})`;
    if (digits.length === MAX_DECIMALS) return `${whole}.${digits}…`;
    seen.set(rest, digits.length);
    digits += String((rest * 10n) / d);
    rest = (rest * 10n) % d;
  }
  return `${whole}.${digits}`;
}

/** Fraction characters that keyboards and documents insert. */
const GLYPHS: Readonly<Record<string, string>> = {
  "½": "1/2",
  "⅓": "1/3",
  "⅔": "2/3",
  "¼": "1/4",
  "¾": "3/4",
  "⅕": "1/5",
  "⅛": "1/8",
  "⅜": "3/8",
  "⅝": "5/8",
  "⅞": "7/8",
};

export type Read = { ok: true; value: Fraction; steps: Step[] } | { ok: false; error: string };

/** Reads "3/4", "1 3/4", "-2", "0.75", and says how a mixed number or a decimal became a fraction. */
export function read(input: string): Read {
  const text = input
    .replace(/[½⅓⅔¼¾⅕⅛⅜⅝⅞]/g, (glyph) => ` ${GLYPHS[glyph]}`)
    .replace(/[\u2044\u2215]/g, "/")
    .replace(/\u2212/g, "-")
    .replace(/\s*\/\s*/g, "/")
    .replace(/^(\s*[-+])\s+/, "$1")
    .trim();
  if (text === "") return { ok: false, error: "Enter a number such as 3/4 or 1 1/2." };
  if ((text.match(/\d/g) ?? []).length > MAX_DIGITS)
    return { ok: false, error: `Use at most ${MAX_DIGITS} digits.` };
  const minus = text.startsWith("-");
  const body = text.replace(/^[-+]/, "");
  const signed = (n: bigint) => (minus ? -n : n);
  const sign = minus ? "-" : "";

  const mixed = /^(?:(\d+)\s+)?(\d+)\/(\d+)$/.exec(body);
  if (mixed) {
    const [n, d] = [BigInt(mixed[2] ?? "0"), BigInt(mixed[3] ?? "0")];
    if (d === 0n) return { ok: false, error: "The bottom number cannot be 0." };
    if (!mixed[1]) return { ok: true, value: { n: signed(n), d }, steps: [] };
    const whole = BigInt(mixed[1]);
    const value = { n: signed(whole * d + n), d };
    const title = "Turn the mixed number into a fraction";
    const working = `${sign}${whole} ${n}/${d} = ${sign}(${whole} × ${d} + ${n})/${d} = ${value.n}/${d}`;
    return { ok: true, value, steps: [{ title, text: working }] };
  }
  const decimal = /^(\d*)(?:\.(\d*))?$/.exec(body);
  if (decimal && (decimal[1] || decimal[2])) {
    const places = (decimal[2] ?? "").length;
    const value = {
      n: signed(BigInt(`${decimal[1] ?? ""}${decimal[2] ?? ""}`)),
      d: 10n ** BigInt(places),
    };
    if (places === 0) return { ok: true, value, steps: [] };
    const low = simplify(value);
    const same = low.d === value.d;
    return {
      ok: true,
      value: low,
      steps: [
        {
          title: "Turn the decimal into a fraction",
          text: `${text} = ${value.n}/${value.d}${same ? "" : ` = ${fractionText(low)}`}`,
        },
      ],
    };
  }
  return { ok: false, error: `“${input.trim().slice(0, 30)}” is not a fraction or a number.` };
}

/** A number inside a sum: a negative one goes in brackets. */
const term = (value: Fraction): string => {
  const text = `${value.n}/${value.d}`;
  return value.n < 0n ? `(${text})` : text;
};
const factor = (n: bigint): string => (n < 0n ? `(${n})` : `${n}`);

const SIGNS = { add: "+", subtract: "−", multiply: "×", divide: "÷" } as const;

export function calculate(first: string, second: string, operation: Operation): Result {
  const one = read(first);
  if (!one.ok) return { ok: false, field: "first", error: one.error };
  const steps = [...one.steps];
  const a = one.value;
  let raw = a;
  if (operation !== "simplify") {
    const two = read(second);
    if (!two.ok) return { ok: false, field: "second", error: two.error };
    steps.push(...two.steps);
    const b = two.value;
    if (operation === "divide" && b.n === 0n)
      return { ok: false, field: "second", error: "Dividing by 0 has no answer." };

    if (operation === "multiply" || operation === "divide") {
      let by = b;
      if (operation === "divide") {
        // The sign moves to the top, so the bottom number stays above 0.
        by = b.n < 0n ? { n: -b.d, d: -b.n } : { n: b.d, d: b.n };
        steps.push({
          title: "Turn the second fraction over and multiply",
          text: `${term(a)} ÷ ${term(b)} = ${term(a)} × ${term(by)}`,
        });
      }
      raw = { n: a.n * by.n, d: a.d * by.d };
      steps.push({
        title: "Multiply the top numbers and the bottom numbers",
        text: `(${factor(a.n)} × ${factor(by.n)})/(${a.d} × ${by.d}) = ${raw.n}/${raw.d}`,
      });
    } else {
      const d = (a.d / gcd(a.d, b.d)) * b.d;
      const left = { n: a.n * (d / a.d), d };
      const right = { n: b.n * (d / b.d), d };
      if (a.d !== b.d) {
        steps.push({
          title: `Write both with the common bottom number ${d}`,
          text: `${a.n}/${a.d} = ${left.n}/${d} and ${b.n}/${b.d} = ${right.n}/${d}`,
        });
      }
      if (operation === "compare") {
        const relation = left.n < right.n ? "<" : left.n > right.n ? ">" : "=";
        steps.push({
          title: "Compare the top numbers",
          text: `${left.n} ${relation} ${right.n}`,
        });
        return { ok: true, steps, answer: null, relation };
      }
      const adding = operation === "add";
      raw = { n: adding ? left.n + right.n : left.n - right.n, d };
      steps.push({
        title: adding ? "Add the top numbers" : "Subtract the top numbers",
        text: `${term(left)} ${SIGNS[operation]} ${term(right)} = ${raw.n}/${d}`,
      });
    }
  }
  const answer = simplify(raw);
  const by = gcd(raw.n, raw.d);
  if (by > 1n) {
    steps.push({
      title: `Divide top and bottom by ${by}, their greatest common factor`,
      text: `${raw.n}/${raw.d} = ${fractionText(answer)}`,
    });
  }
  if (mixedText(answer) !== fractionText(answer)) {
    steps.push({
      title: "Write it as a mixed number",
      text: `${fractionText(answer)} = ${mixedText(answer)}`,
    });
  }
  if (steps.length === 0)
    steps.push({ title: "Already in lowest terms", text: fractionText(answer) });
  return { ok: true, steps, answer, relation: null };
}
