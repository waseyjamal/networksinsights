// Pure logic of Scientific Calculator: reads a typed expression and works it out, with no eval. A
// small recursive reader handles precedence, functions, the constants, the last answer and the memory.
// Numbers are ordinary double precision; 14 digits are shown, so a rounding tail never appears.

export const MAX_LENGTH = 500;
const MAX_DEPTH = 100;
const DIGITS = 14;

export type Angle = "deg" | "rad";

export interface Context {
  angle: Angle;
  /** The last answer, for `ans`. */
  ans: number;
  /** The memory, for `mem`. */
  mem: number;
}

/** What the tool accepts. Keep it in step with `input` in tool.config.ts. */
export interface Input extends Context {
  expression: string;
}

export type Result =
  | { ok: true; value: number }
  /** `at` is the place of the problem in the text, counted from 0. */
  | { ok: false; error: string; at: number };

type Token =
  | { kind: "number"; value: number; at: number }
  | { kind: "name"; name: string; at: number }
  | { kind: "sign"; sign: string; at: number }
  | { kind: "end"; at: number };

/** Thrown inside this file only; `run` turns it into a result. */
class Problem extends Error {
  at: number;
  constructor(message: string, at: number) {
    super(message);
    this.at = at;
  }
}

const SIGNS: Readonly<Record<string, string>> = {
  "×": "*",
  "·": "*",
  "÷": "/",
  "−": "-",
  "–": "-",
  "[": "(",
  "]": ")",
};

function tokens(text: string): Token[] {
  const list: Token[] = [];
  let at = 0;
  while (at < text.length) {
    const rest = text.slice(at);
    const space = /^\s+/.exec(rest);
    if (space) {
      at += space[0].length;
      continue;
    }
    const number = /^(\d+\.?\d*|\.\d+)(e[+\-−]?\d+)?/i.exec(rest);
    if (number) {
      const value = Number(number[0].replace("−", "-"));
      if (!Number.isFinite(value)) throw new Problem("This number is too large.", at);
      if (/^\.\d/.test(rest.slice(number[0].length))) {
        throw new Problem("This number has two decimal points.", at);
      }
      list.push({ kind: "number", value, at });
      at += number[0].length;
      continue;
    }
    const name = /^[a-z]+(2(?=\s*\())?/i.exec(rest);
    if (name) {
      list.push({ kind: "name", name: name[0].toLowerCase(), at });
      at += name[0].length;
      continue;
    }
    const char = rest[0] as string;
    const sign = SIGNS[char] ?? char;
    if (sign === "π") list.push({ kind: "name", name: "pi", at });
    else if (rest.startsWith("**")) {
      list.push({ kind: "sign", sign: "^", at });
      at += 1;
    } else if ("+-*/^()!%,√²³".includes(sign)) list.push({ kind: "sign", sign, at });
    else
      throw new Problem(
        `"${String.fromCodePoint(rest.codePointAt(0) ?? 0)}" is not something this calculator reads.`,
        at,
      );
    at += 1;
  }
  list.push({ kind: "end", at: text.length });
  return list;
}

/** A difference far below the size of its parts is a rounding tail, not a value. */
function add(a: number, b: number): number {
  const sum = a + b;
  return Math.abs(sum) < 4e-16 * Math.max(Math.abs(a), Math.abs(b)) ? 0 : sum;
}

/** Sine and cosine that are exact at the angles people check: multiples of 30 and 90 degrees. */
function sine(x: number, angle: Angle): number {
  if (angle === "deg") {
    const turn = ((x % 360) + 360) % 360;
    if (turn % 180 === 0) return 0;
    if (turn === 30 || turn === 150) return 0.5;
    if (turn === 210 || turn === 330) return -0.5;
    return Math.sin((turn * Math.PI) / 180);
  }
  const value = Math.sin(x);
  return Math.abs(x) > 1 && Math.abs(value) < 4e-16 * Math.abs(x) ? 0 : value;
}

function cosine(x: number, angle: Angle): number {
  if (angle === "deg") return sine((x % 360) + 90, angle);
  const value = Math.cos(x);
  return Math.abs(value) < 4e-16 * Math.max(1, Math.abs(x)) ? 0 : value;
}

function factorial(n: number): number {
  if (!Number.isInteger(n) || n < 0) throw new Error("Factorials need a whole number from 0 up.");
  if (n > 170) throw new Error("Factorials above 170 are too large.");
  let value = 1;
  for (let i = 2; i <= n; i += 1) value *= i;
  return value;
}

function counting(n: number, r: number): void {
  if (!Number.isInteger(n) || !Number.isInteger(r) || n < 0 || r < 0) {
    throw new Error("nCr and nPr need whole numbers from 0 up.");
  }
}

function permutations(n: number, r: number): number {
  counting(n, r);
  if (r > n) return 0;
  let value = 1;
  for (let i = 0; i < r && Number.isFinite(value); i += 1) value *= n - i;
  return value;
}

function combinations(n: number, r: number): number {
  counting(n, r);
  if (r > n) return 0;
  const few = Math.min(r, n - r);
  let value = 1;
  for (let i = 1; i <= few && Number.isFinite(value); i += 1) {
    value = (value * (n - few + i)) / i;
    // Every step is a whole number, so a small one can be put back exactly.
    if (value < 2 ** 53) value = Math.round(value);
  }
  return value;
}

function logarithm(x: number): number {
  if (x <= 0) throw new Error("Logarithms need a number above 0.");
  return x;
}

function within(x: number, low: number, high: number, name: string): number {
  if (x < low || x > high) {
    throw new Error(
      high === Number.POSITIVE_INFINITY
        ? `${name} needs a number of at least ${low}.`
        : `${name} needs a number from ${low} to ${high}.`,
    );
  }
  return x;
}

/** The real nth root: an odd root of a negative number is negative. */
function root(x: number, n: number): number {
  if (n === 0) throw new Error("There is no 0th root.");
  if (n === 2) return Math.sqrt(within(x, 0, Number.POSITIVE_INFINITY, "A square root"));
  if (n === 3) return Math.cbrt(x);
  if (x < 0 && Math.abs(n % 2) === 1) return -((-x) ** (1 / n));
  if (x < 0) throw new Error("This root of a negative number is not a real number.");
  return x ** (1 / n);
}

function power(base: number, exponent: number): number {
  if (base === 0 && exponent < 0) throw new Error("Division by zero.");
  const value = base ** exponent;
  if (Number.isNaN(value)) {
    throw new Error("Not a real number. For an odd root of a negative number use cbrt or root.");
  }
  return value;
}

function commonDivisor(a: number, b: number): number {
  if (!Number.isSafeInteger(a) || !Number.isSafeInteger(b)) {
    throw new Error("gcd and lcm need whole numbers.");
  }
  let [x, y] = [Math.abs(a), Math.abs(b)];
  while (y > 0) [x, y] = [y, x % y];
  return x;
}

/** Works out a function, or returns null when it does not take this many values. */
function apply(name: string, values: readonly number[], angle: Angle): number | null {
  const [x = 0, y = 0] = values;
  const turn = angle === "deg" ? 180 / Math.PI : 1;
  if (name === "min") return Math.min(...values);
  if (name === "max") return Math.max(...values);
  if (values.length === 2) {
    if (name === "log") {
      if (y === 1) throw new Error("A logarithm cannot have the base 1.");
      return Math.log(logarithm(x)) / Math.log(logarithm(y));
    }
    if (name === "root") return root(x, y);
    if (name === "ncr") return combinations(x, y);
    if (name === "npr") return permutations(x, y);
    if (name === "gcd") return commonDivisor(x, y);
    if (name === "lcm") return x === 0 || y === 0 ? 0 : Math.abs(x * y) / commonDivisor(x, y);
    if (name === "mod") {
      if (y === 0) throw new Error("Division by zero.");
      return x - y * Math.floor(x / y);
    }
  }
  if (values.length !== 1) return null;
  switch (name) {
    case "sin":
      return sine(x, angle);
    case "cos":
      return cosine(x, angle);
    case "tan": {
      const below = cosine(x, angle);
      if (below === 0) throw new Error("The tangent has no value at this angle.");
      return sine(x, angle) / below;
    }
    case "asin":
      return Math.asin(within(x, -1, 1, "asin")) * turn;
    case "acos":
      return Math.acos(within(x, -1, 1, "acos")) * turn;
    case "atan":
      return Math.atan(x) * turn;
    case "sinh":
      return Math.sinh(x);
    case "cosh":
      return Math.cosh(x);
    case "tanh":
      return Math.tanh(x);
    case "asinh":
      return Math.asinh(x);
    case "acosh":
      return Math.acosh(within(x, 1, Number.POSITIVE_INFINITY, "acosh"));
    case "atanh":
      if (Math.abs(x) >= 1) throw new Error("atanh needs a number between −1 and 1.");
      return Math.atanh(x);
    case "ln":
      return Math.log(logarithm(x));
    case "log":
      return Math.log10(logarithm(x));
    case "log2":
      return Math.log2(logarithm(x));
    case "exp":
      return Math.exp(x);
    case "sqrt":
      return root(x, 2);
    case "cbrt":
      return Math.cbrt(x);
    case "abs":
      return Math.abs(x);
    case "floor":
      return Math.floor(x);
    case "ceil":
      return Math.ceil(x);
    case "round":
      return Math.sign(x) * Math.round(Math.abs(x));
    default:
      return null;
  }
}

/** Every function the calculator knows, in the order the page lists them. */
export const FUNCTIONS: readonly string[] = [
  "sin",
  "cos",
  "tan",
  "asin",
  "acos",
  "atan",
  "sinh",
  "cosh",
  "tanh",
  "asinh",
  "acosh",
  "atanh",
  "ln",
  "log",
  "log2",
  "exp",
  "sqrt",
  "cbrt",
  "root",
  "ncr",
  "npr",
  "gcd",
  "lcm",
  "mod",
  "abs",
  "round",
  "floor",
  "ceil",
  "min",
  "max",
];

/**
 * Works out an expression. From loose to tight: + and −; × ÷ and a multiplication that is not
 * written, as in 2π; a minus sign in front; powers, from the right; then ! % ² ³ behind a value.
 */
export function run({ expression, angle, ans, mem }: Input): Result {
  if (expression.length > MAX_LENGTH) {
    return { ok: false, error: `Use at most ${MAX_LENGTH} characters.`, at: MAX_LENGTH };
  }
  let list: Token[] = [];
  let next = 0;
  let depth = 0;
  const peek = () => list[next] as Token;
  const isSign = (...signs: string[]) => {
    const token = peek();
    return token.kind === "sign" && signs.includes(token.sign);
  };
  /** Runs a step and gives its problem the place `at`. */
  const guard = (at: number, step: () => number): number => {
    let value: number;
    try {
      value = step();
    } catch (error) {
      if (error instanceof Problem) throw error;
      throw new Problem(error instanceof Error ? error.message : "This cannot be worked out.", at);
    }
    if (Number.isNaN(value)) throw new Problem("This has no value.", at);
    if (!Number.isFinite(value)) throw new Problem("The result is too large.", at);
    return value;
  };

  const sum = (): number => {
    depth += 1;
    if (depth > MAX_DEPTH) throw new Problem("Too many brackets inside each other.", peek().at);
    let value = product();
    while (isSign("+", "-")) {
      const { at } = peek();
      const minus = isSign("-");
      next += 1;
      const other = product();
      value = guard(at, () => add(value, minus ? -other : other));
    }
    depth -= 1;
    return value;
  };

  const product = (): number => {
    let value = signed();
    for (;;) {
      const token = peek();
      if (isSign("*", "/")) {
        const divide = isSign("/");
        next += 1;
        const other = signed();
        value = guard(token.at, () => {
          if (divide && other === 0) throw new Error("Division by zero.");
          return divide ? value / other : value * other;
        });
      } else if (token.kind === "number" || token.kind === "name" || isSign("(", "√")) {
        const before = list[next - 1];
        if (token.kind === "number" && before?.kind === "number") {
          throw new Problem("There is no sign between these two numbers.", token.at);
        }
        const other = powered();
        value = guard(token.at, () => value * other);
      } else return value;
    }
  };

  const signed = (): number => {
    let minus = false;
    while (isSign("+", "-")) {
      if (isSign("-")) minus = !minus;
      next += 1;
    }
    const value = powered();
    return minus ? -value : value;
  };

  const powered = (): number => {
    const base = behind();
    if (!isSign("^")) return base;
    const { at } = peek();
    next += 1;
    depth += 1;
    if (depth > MAX_DEPTH) throw new Problem("Too many powers inside each other.", at);
    const exponent = signed();
    depth -= 1;
    return guard(at, () => power(base, exponent));
  };

  const behind = (): number => {
    let value = single();
    while (isSign("!", "%", "²", "³")) {
      const token = peek();
      next += 1;
      value = guard(token.at, () => {
        if (token.kind !== "sign") return value;
        if (token.sign === "!") return factorial(value);
        if (token.sign === "%") return value / 100;
        return value ** (token.sign === "²" ? 2 : 3);
      });
    }
    return value;
  };

  /** Closes a bracket; one that is missing at the very end is taken as written. */
  const close = () => {
    if (isSign(")")) next += 1;
    else if (peek().kind !== "end")
      throw new Problem("A closing bracket is missing here.", peek().at);
  };

  const single = (): number => {
    const token = peek();
    next += 1;
    if (token.kind === "number") return token.value;
    if (token.kind === "sign" && token.sign === "(") {
      if (isSign(")")) throw new Problem("These brackets are empty.", token.at);
      const value = sum();
      if (isSign(",")) {
        throw new Problem(
          "Commas only separate the values of a function. Write 1000, not 1,000.",
          peek().at,
        );
      }
      close();
      return value;
    }
    if (token.kind === "sign" && token.sign === "√") {
      depth += 1;
      if (depth > MAX_DEPTH) throw new Problem("Too many roots inside each other.", token.at);
      const value = single();
      depth -= 1;
      return guard(token.at, () => root(value, 2));
    }
    if (token.kind === "name") return named(token.name, token.at);
    if (token.kind === "end") {
      throw new Problem(next === 1 ? "" : "Something is missing at the end.", token.at);
    }
    throw new Problem(`Something is missing before "${token.sign}".`, token.at);
  };

  const named = (name: string, at: number): number => {
    if (name === "pi") return Math.PI;
    if (name === "e") return Math.E;
    if (name === "ans") return ans;
    if (name === "mem") return mem;
    if (!FUNCTIONS.includes(name)) throw new Problem(`"${name}" is not a known name.`, at);
    if (!isSign("(")) throw new Problem(`Put brackets after ${name}, as in ${name}(2).`, at);
    next += 1;
    if (isSign(")") || peek().kind === "end") throw new Problem(`${name} needs a value.`, at);
    const values = [sum()];
    while (isSign(",")) {
      next += 1;
      values.push(sum());
    }
    close();
    return guard(at, () => {
      const value = apply(name, values, angle);
      if (value === null) {
        throw new Error(
          values.length === 1
            ? `${name} needs two values, with a comma between them.`
            : `${name} takes fewer values.`,
        );
      }
      return value;
    });
  };

  try {
    list = tokens(expression);
    const value = sum();
    const token = peek();
    if (token.kind !== "end") {
      const text = token.kind === "sign" ? token.sign : "";
      throw new Problem(
        text === ")"
          ? "This closing bracket has no opening one."
          : text === ","
            ? "Commas only separate the values of a function. Write 1000, not 1,000."
            : "This cannot be read here.",
        token.at,
      );
    }
    return { ok: true, value: value === 0 ? 0 : value };
  } catch (error) {
    if (error instanceof Problem) return { ok: false, error: error.message, at: error.at };
    throw error;
  }
}

/** The value as plain text that can be typed back in: 14 digits, "1.5e+20" outside the plain range. */
export function plainText(value: number): string {
  const rounded = Number(value.toPrecision(DIGITS));
  const size = Math.abs(rounded);
  if (size !== 0 && (size >= 1e15 || size < 1e-6)) return rounded.toExponential();
  return String(rounded);
}

/** The value as the page shows it: groups of three digits, and "1.5 × 10^20" outside the plain range. */
export function shownText(value: number): string {
  const text = plainText(value).replace("-", "−");
  const [digits = "", exponent] = text.split("e");
  if (exponent) return `${digits} × 10^${exponent.replace("+", "").replace("-", "−")}`;
  const [whole = "", part] = digits.split(".");
  const grouped = whole.replace(/\B(?=(\d{3})+$)/g, ",");
  return part ? `${grouped}.${part}` : grouped;
}
