// The barcodes of "Barcode Generator": a text becomes the widths of the bars and spaces, checked
// against the rules of its type first. Written for this tool from the published tables: EAN and UPC
// (ISO/IEC 15420), Code 128 (ISO/IEC 15417), GS1-128 and ITF-14 (GS1 General Specifications),
// Interleaved 2 of 5 (ISO/IEC 16390) and Code 39 (ISO/IEC 16388). Pure.

export const TYPES = [
  "ean13",
  "ean8",
  "upca",
  "upce",
  "code128",
  "gs1-128",
  "code39",
  "itf14",
] as const;
export type BarcodeType = (typeof TYPES)[number];

export interface TypeInfo {
  label: string;
  /** What may be typed, in one line. */
  hint: string;
  example: string;
  /** The width of the narrowest bar and the height of the bars, in millimetres, offered first. */
  module: number;
  height: number;
}

/** The sizes for EAN, UPC, ITF-14 and GS1-128 are the ones GS1 recommends (ADR 0092). */
export const TYPE_INFO: Readonly<Record<BarcodeType, TypeInfo>> = {
  ean13: {
    label: "EAN-13 (products, books)",
    hint: "12 or 13 digits, or an ISBN. The last digit is checked, or added.",
    example: "8901234567890",
    module: 0.33,
    height: 22.85,
  },
  ean8: {
    label: "EAN-8 (small packs)",
    hint: "7 or 8 digits. The last digit is checked, or added.",
    example: "96385074",
    module: 0.33,
    height: 18.23,
  },
  upca: {
    label: "UPC-A (products in the US and Canada)",
    hint: "11 or 12 digits. The last digit is checked, or added.",
    example: "036000291452",
    module: 0.33,
    height: 22.85,
  },
  upce: {
    label: "UPC-E (short UPC)",
    hint: "6 to 8 digits. The last of 8 is checked, or added.",
    example: "04252614",
    module: 0.33,
    height: 22.85,
  },
  code128: {
    label: "Code 128 (any text, stock codes)",
    hint: "Letters, digits and signs of the English keyboard, up to 80.",
    example: "SHELF-A12-0042",
    module: 0.33,
    height: 15,
  },
  "gs1-128": {
    label: "GS1-128 (cartons and pallets)",
    hint: "Each field after its number in brackets: (01)09501101530003(17)271231(10)ABC123",
    example: "(01)09501101530003(17)271231(10)ABC123",
    module: 0.495,
    height: 31.75,
  },
  code39: {
    label: "Code 39 (capital letters and digits)",
    hint: "Capital letters, digits, spaces and - . $ / + %, up to 40.",
    example: "PART-7741",
    module: 0.33,
    height: 15,
  },
  itf14: {
    label: "ITF-14 (printed on cartons)",
    hint: "13 or 14 digits. The last digit is checked, or added.",
    example: "15400141288763",
    module: 0.495,
    height: 31.75,
  },
};

/** Readable text under the bars, centred between two places counted in modules from the first bar. */
export interface CodeText {
  text: string;
  from: number;
  to: number;
}

export interface Barcode {
  type: BarcodeType;
  /** The whole code, its check digit included. */
  value: string;
  /** True when the check digit was not typed. */
  added: boolean;
  /** Widths in modules: bar, space, bar … It starts and ends with a bar. */
  widths: number[];
  /** Modules of all the bars and spaces together. */
  modules: number;
  /** The clear space a scanner needs before and after the bars, in modules. */
  quiet: { left: number; right: number };
  /** Bars that reach down between the digits: the guards of EAN and UPC, by index in `widths`. */
  tall: ReadonlySet<number>;
  /** ITF-14 has a bar along the top and the bottom. */
  bearer: boolean;
  texts: CodeText[];
}

export type Encoded = { ok: true; code: Barcode } | { ok: false; error: string };

class CodeError extends Error {}

/** The GS1 check digit: from the right, digits count three times and once in turn. */
export function checkDigit(digits: string): string {
  let sum = 0;
  for (let index = 0; index < digits.length; index++)
    sum += Number(digits[digits.length - 1 - index]) * (index % 2 === 0 ? 3 : 1);
  return String((10 - (sum % 10)) % 10);
}

/** Digits of a full length, the check digit added when it is missing and compared when it is not. */
function withCheck(text: string, length: number, name: string) {
  const digits = text.replace(/[\s-]/g, "");
  if (!/^\d*$/.test(digits)) throw new CodeError(`${name} holds only digits.`);
  if (digits.length !== length && digits.length !== length - 1)
    throw new CodeError(
      `${name} has ${length} digits, or ${length - 1} without the check digit. This has ${digits.length}.`,
    );
  const body = digits.slice(0, length - 1);
  const check = checkDigit(body);
  if (digits.length === length && digits[length - 1] !== check)
    throw new CodeError(
      `The last digit is the check digit, and for ${body} it is ${check}, not ${digits[length - 1]}.`,
    );
  return { value: body + check, added: digits.length !== length };
}

// ---- EAN and UPC --------------------------------------------------------------------------------

/** The seven modules of each digit on the left, odd parity; the right side is its inverse. */
const LEFT = [
  "0001101",
  "0011001",
  "0010011",
  "0111101",
  "0100011",
  "0110001",
  "0101111",
  "0111011",
  "0110111",
  "0001011",
];
/** Which left digits have even parity (G), by the first digit of an EAN-13. */
const FIRST = [
  "LLLLLL",
  "LLGLGG",
  "LLGGLG",
  "LLGGGL",
  "LGLLGG",
  "LGGLLG",
  "LGGGLL",
  "LGLGLG",
  "LGLGGL",
  "LGGLGL",
];
/** The same for a UPC-E of number system 0, by its check digit; system 1 has the inverse. */
const SHORT = [
  "GGGLLL",
  "GGLGLL",
  "GGLLGL",
  "GGLLLG",
  "GLGGLL",
  "GLLGGL",
  "GLLLGG",
  "GLGLGL",
  "GLGLLG",
  "GLLGLG",
];

const inverse = (modules: string) => modules.replace(/[01]/g, (bit) => (bit === "0" ? "1" : "0"));
const left = (digit: string) => LEFT[Number(digit)] ?? "";
const right = (digit: string) => inverse(left(digit));
const even = (digit: string) => [...right(digit)].reverse().join("");
const parity = (digits: string, pattern: string) =>
  [...digits].map((digit, index) => (pattern[index] === "G" ? even(digit) : left(digit))).join("");

/** "1101" → [2, 1, 1]. */
function runs(modules: string): number[] {
  return (modules.match(/1+|0+/g) ?? []).map((run) => run.length);
}

/** The bars that lie in some ranges of modules, by index in the widths. */
function barsIn(widths: readonly number[], ranges: readonly (readonly [number, number])[]) {
  const found = new Set<number>();
  let at = 0;
  widths.forEach((width, index) => {
    const from = at;
    at += width;
    if (index % 2 === 0 && ranges.some(([start, end]) => from >= start && from < end))
      found.add(index);
  });
  return found;
}

/** Digits spread evenly over a stretch, one for each seven modules. */
const spread = (digits: string, from: number): CodeText[] =>
  [...digits].map((text, index) => ({
    text,
    from: from + index * 7,
    to: from + (index + 1) * 7,
  }));

type Built = Omit<Barcode, "type" | "modules">;

function retail(
  value: string,
  added: boolean,
  modules: string,
  quiet: Barcode["quiet"],
  guards: readonly (readonly [number, number])[],
  texts: CodeText[],
): Built {
  const widths = runs(modules);
  return { value, added, widths, quiet, tall: barsIn(widths, guards), bearer: false, texts };
}

/** The ISBN-13 of an ISBN-10 whose own check character is right, or null. */
export function isbn13(text: string): string | null {
  const plain = text.replace(/[\s-]/g, "").toUpperCase();
  if (!/^\d{9}[\dX]$/.test(plain)) return null;
  const sum = [...plain].reduce(
    (total, char, index) => total + (char === "X" ? 10 : Number(char)) * (10 - index),
    0,
  );
  if (sum % 11 !== 0) return null;
  const body = `978${plain.slice(0, 9)}`;
  return body + checkDigit(body);
}

function ean13(text: string): Built {
  const { value, added } = withCheck(isbn13(text) ?? text, 13, "EAN-13");
  const modules = `101${parity(value.slice(1, 7), FIRST[Number(value[0])] ?? "")}01010${[...value.slice(7)].map(right).join("")}101`;
  return retail(
    value,
    added,
    modules,
    { left: 11, right: 7 },
    [
      [0, 3],
      [45, 50],
      [92, 95],
    ],
    [
      { text: value[0] ?? "", from: -10, to: -3 },
      ...spread(value.slice(1, 7), 3),
      ...spread(value.slice(7), 50),
    ],
  );
}

function ean8(text: string): Built {
  const { value, added } = withCheck(text, 8, "EAN-8");
  const modules = `101${[...value.slice(0, 4)].map(left).join("")}01010${[...value.slice(4)].map(right).join("")}101`;
  return retail(
    value,
    added,
    modules,
    { left: 7, right: 7 },
    [
      [0, 3],
      [31, 36],
      [64, 67],
    ],
    [...spread(value.slice(0, 4), 3), ...spread(value.slice(4), 36)],
  );
}

function upca(text: string): Built {
  const { value, added } = withCheck(text, 12, "UPC-A");
  const modules = `101${[...value.slice(0, 6)].map(left).join("")}01010${[...value.slice(6)].map(right).join("")}101`;
  // The first and the last digit stand outside, and their bars reach down with the guards.
  return retail(
    value,
    added,
    modules,
    { left: 9, right: 9 },
    [
      [0, 10],
      [45, 50],
      [85, 95],
    ],
    [
      { text: value[0] ?? "", from: -8, to: -1 },
      ...spread(value.slice(1, 6), 10),
      ...spread(value.slice(6, 11), 50),
      { text: value[11] ?? "", from: 96, to: 103 },
    ],
  );
}

/** The UPC-A a UPC-E stands for, without its check digit. */
export function expandUpce(system: string, six: string): string {
  const last = Number(six[5]);
  const [a, b, c, d, e] = six;
  if (last <= 2) return `${system}${a}${b}${last}0000${c}${d}${e}`;
  if (last === 3) return `${system}${a}${b}${c}00000${d}${e}`;
  if (last === 4) return `${system}${a}${b}${c}${d}00000${e}`;
  return `${system}${a}${b}${c}${d}${e}0000${last}`;
}

function upce(text: string): Built {
  const digits = text.replace(/[\s-]/g, "");
  if (!/^\d*$/.test(digits)) throw new CodeError("UPC-E holds only digits.");
  if (digits.length < 6 || digits.length > 8)
    throw new CodeError(`UPC-E has 6, 7 or 8 digits. This has ${digits.length}.`);
  const system = digits.length === 6 ? "0" : (digits[0] ?? "0");
  if (system !== "0" && system !== "1")
    throw new CodeError("A UPC-E of 7 or 8 digits starts with 0 or 1.");
  const six = digits.length === 6 ? digits : digits.slice(1, 7);
  const check = checkDigit(expandUpce(system, six));
  if (digits.length === 8 && digits[7] !== check)
    throw new CodeError(
      `The last digit is the check digit, and for ${digits.slice(0, 7)} it is ${check}, not ${digits[7]}.`,
    );
  const pattern = SHORT[Number(check)] ?? "";
  const swapped = pattern.replace(/[LG]/g, (letter) => (letter === "L" ? "G" : "L"));
  const modules = `101${parity(six, system === "0" ? pattern : swapped)}010101`;
  return retail(
    system + six + check,
    digits.length !== 8,
    modules,
    { left: 9, right: 7 },
    [
      [0, 3],
      [45, 51],
    ],
    [{ text: system, from: -8, to: -1 }, ...spread(six, 3), { text: check, from: 51, to: 58 }],
  );
}

// ---- Code 128 -----------------------------------------------------------------------------------

/** The widths of symbol characters 0 to 105, six digits each. */
const CODE128 =
  "212222222122222221121223121322131222122213122312132212221213221312231212112232122132122231113222" +
  "123122123221223211221132221231213212223112312131311222321122321221312212322112322211212123212321" +
  "232121111323131123131321112313132113132311211313231113231311112133112331132131113123113321133121" +
  "313121211331231131213113213311213131311123311321331121312113312311332111314111221411431111111224" +
  "111422121124121421141122141221112214112412122114122411142112142211241211221114413111241112134111" +
  "111242121142121241114212124112124211411212421112421211212141214121412121111143111341131141114113" +
  "114311411113411311113141114131311141411131211412211214211232";
const STOP = [2, 3, 3, 1, 1, 1, 2];

/** Function 1, which marks a GS1-128 and ends its fields of open length. */
const FNC1 = -1;
type Set128 = "A" | "B" | "C";
const SETS: readonly Set128[] = ["C", "B", "A"];
const START = { A: 103, B: 104, C: 105 } as const;
const SWITCH = { A: 101, B: 100, C: 99 } as const;

/** The symbol for the next characters in a set, and how many of them it takes; null when none. */
function symbolIn(set: Set128, data: readonly number[], at: number): [number, number] | null {
  const code = data[at] ?? 0;
  if (code === FNC1) return [102, 1];
  if (set === "C") {
    const next = data[at + 1] ?? 0;
    const digits = code >= 48 && code <= 57 && next >= 48 && next <= 57;
    return digits ? [(code - 48) * 10 + next - 48, 2] : null;
  }
  if (set === "A") return code < 32 ? [code + 64, 1] : code < 96 ? [code - 32, 1] : null;
  return code >= 32 && code < 128 ? [code - 32, 1] : null;
}

/** The shortest row of symbol characters, start and check character included. */
export function code128Symbols(data: readonly number[]): number[] {
  // The fewest symbols from each place to the end, in each set, worked out from the end.
  const cost = Array.from({ length: data.length + 1 }, () => ({ A: 0, B: 0, C: 0 }));
  const stay = (set: Set128, at: number) => {
    const symbol = symbolIn(set, data, at);
    return symbol ? 1 + (cost[at + symbol[1]]?.[set] ?? Number.POSITIVE_INFINITY) : Infinity;
  };
  for (let at = data.length - 1; at >= 0; at--) {
    const own = { A: stay("A", at), B: stay("B", at), C: stay("C", at) };
    const best = Math.min(own.A, own.B, own.C);
    for (const set of SETS) (cost[at] ?? own)[set] = Math.min(own[set], best + 1);
  }
  const first = cost[0] ?? { A: 0, B: 0, C: 0 };
  let set = SETS.reduce((best, one) => (first[one] < first[best] ? one : best));
  const symbols: number[] = [START[set]];
  for (let at = 0; at < data.length; ) {
    if (stay(set, at) > (cost[at]?.[set] ?? 0)) {
      const own = set;
      set = SETS.reduce((best, one) =>
        one !== own && stay(one, at) < stay(best, at) ? one : best,
      );
      symbols.push(SWITCH[set]);
    }
    const [symbol, taken] = symbolIn(set, data, at) ?? [0, 1];
    symbols.push(symbol);
    at += taken;
  }
  const sum = symbols.reduce((total, symbol, index) => total + symbol * Math.max(1, index), 0);
  return [...symbols, sum % 103];
}

function code128Widths(data: readonly number[]): number[] {
  const widths = code128Symbols(data).flatMap((symbol) =>
    [...CODE128.slice(symbol * 6, symbol * 6 + 6)].map(Number),
  );
  return [...widths, ...STOP];
}

const total = (widths: readonly number[]) => widths.reduce((sum, width) => sum + width, 0);

const plain = (value: string, widths: number[], bearer = false): Built => ({
  value,
  added: false,
  widths,
  quiet: { left: 10, right: 10 },
  tall: new Set(),
  bearer,
  texts: [{ text: value, from: 0, to: total(widths) }],
});

function code128(text: string): Built {
  if (text.length > 80)
    throw new CodeError(`Code 128 takes up to 80 characters here. This has ${text.length}.`);
  const wrong = [...text].find((char) => (char.codePointAt(0) ?? 0) > 126 || char < " ");
  if (wrong !== undefined)
    throw new CodeError(
      `Code 128 cannot hold “${wrong}”. It holds English letters, digits and signs.`,
    );
  return plain(text, code128Widths([...text].map((char) => char.charCodeAt(0))));
}

// ---- GS1-128 ------------------------------------------------------------------------------------

/**
 * How long a field is, for the numbers whose length GS1 fixes: only these need no Function 1 after
 * them. From GS1's Barcode Syntax Dictionary (read 2026-12-24).
 */
function fixedLength(number: string): number | null {
  if (number === "00") return 18;
  if (/^0[123]$/.test(number)) return 14;
  if (/^1[123567]$/.test(number)) return 6;
  if (number === "20") return 2;
  if (/^3[1-6]\d\d$/.test(number)) return 6;
  if (/^41[0-7]$/.test(number)) return 13;
  return null;
}
/** The fields whose last digit is a check digit. */
const CHECKED = /^(?:00|01|02|03|41[0-7])$/;
const DATED = /^1[123567]$/;
/** The signs a GS1 field may hold, besides letters and digits (character set 82). */
const FIELD = /^[A-Za-z0-9!"%&'()*+,\-./:;<=>?_]+$/;

function gs1(text: string): Built {
  const clean = text.replace(/\s+/g, "");
  const parts = [...clean.matchAll(/\((\d{2,4})\)(.*?)(?=\(\d{2,4}\)|$)/g)];
  if (parts.length === 0 || parts[0]?.index !== 0)
    throw new CodeError("Start each field with its number in brackets, such as (01) or (10).");
  const data: number[] = [FNC1];
  let count = 0;
  parts.forEach(([, number = "", field = ""], index) => {
    const length = fixedLength(number);
    if (field === "") throw new CodeError(`There is nothing after (${number}).`);
    if (length !== null) {
      if (!/^\d+$/.test(field) || field.length !== length)
        throw new CodeError(`(${number}) is followed by exactly ${length} digits.`);
    } else if (!FIELD.test(field) || field.length > 90)
      throw new CodeError(`(${number}) holds a character GS1 does not allow, or is too long.`);
    if (CHECKED.test(number)) {
      const check = checkDigit(field.slice(0, -1));
      if (field.at(-1) !== check)
        throw new CodeError(
          `The last digit after (${number}) should be ${check}, its check digit.`,
        );
    }
    if (DATED.test(number) && !/^\d\d(?:0[1-9]|1[0-2])(?:[0-2]\d|3[01])$/.test(field))
      throw new CodeError(`(${number}) is followed by a date as year, month and day: 271231.`);
    for (const char of number + field) data.push(char.charCodeAt(0));
    count += number.length + field.length;
    if (length === null && index < parts.length - 1) {
      data.push(FNC1);
      count++;
    }
  });
  if (count > 48) throw new CodeError(`GS1-128 holds up to 48 characters. This has ${count}.`);
  return plain(clean, code128Widths(data));
}

// ---- Code 39 and ITF-14 -------------------------------------------------------------------------

/** Nine bars and spaces a character; w is wide. The asterisk starts and ends the code. */
const CODE39: Readonly<Record<string, string>> = {
  "0": "nnnwwnwnn",
  "1": "wnnwnnnnw",
  "2": "nnwwnnnnw",
  "3": "wnwwnnnnn",
  "4": "nnnwwnnnw",
  "5": "wnnwwnnnn",
  "6": "nnwwwnnnn",
  "7": "nnnwnnwnw",
  "8": "wnnwnnwnn",
  "9": "nnwwnnwnn",
  A: "wnnnnwnnw",
  B: "nnwnnwnnw",
  C: "wnwnnwnnn",
  D: "nnnnwwnnw",
  E: "wnnnwwnnn",
  F: "nnwnwwnnn",
  G: "nnnnnwwnw",
  H: "wnnnnwwnn",
  I: "nnwnnwwnn",
  J: "nnnnwwwnn",
  K: "wnnnnnnww",
  L: "nnwnnnnww",
  M: "wnwnnnnwn",
  N: "nnnnwnnww",
  O: "wnnnwnnwn",
  P: "nnwnwnnwn",
  Q: "nnnnnnwww",
  R: "wnnnnnwwn",
  S: "nnwnnnwwn",
  T: "nnnnwnwwn",
  U: "wwnnnnnnw",
  V: "nwwnnnnnw",
  W: "wwwnnnnnn",
  X: "nwnnwnnnw",
  Y: "wwnnwnnnn",
  Z: "nwwnwnnnn",
  "-": "nwnnnnwnw",
  ".": "wwnnnnwnn",
  " ": "nwwnnnwnn",
  $: "nwnwnwnnn",
  "/": "nwnwnnnwn",
  "+": "nwnnnwnwn",
  "%": "nnnwnwnwn",
  "*": "nwnnwnwnn",
};
/** Wide bars are three times the narrow ones: inside the range of both standards, and whole. */
const WIDE = 3;
const wide = (pattern: string) => [...pattern].map((letter) => (letter === "w" ? WIDE : 1));

function code39(text: string): Built {
  if (text.length > 40)
    throw new CodeError(`Code 39 takes up to 40 characters here. This has ${text.length}.`);
  const wrong = [...text].find((char) => char === "*" || !(char in CODE39));
  if (wrong !== undefined)
    throw new CodeError(
      /[a-z]/.test(wrong)
        ? `Code 39 has only capital letters, and this has “${wrong}”. Code 128 holds small ones.`
        : `Code 39 cannot hold “${wrong}”.`,
    );
  const widths = [...`*${text}*`].flatMap((char, index) => [
    // A narrow space between the characters.
    ...(index > 0 ? [1] : []),
    ...wide(CODE39[char] ?? ""),
  ]);
  return plain(text, widths);
}

/** Five elements a digit, two of them wide. */
const ITF = [
  "nnwwn",
  "wnnnw",
  "nwnnw",
  "wwnnn",
  "nnwnw",
  "wnwnn",
  "nwwnn",
  "nnnww",
  "wnnwn",
  "nwnwn",
];

function itf14(text: string): Built {
  const { value, added } = withCheck(text, 14, "ITF-14");
  const widths = [1, 1, 1, 1];
  for (let at = 0; at < value.length; at += 2) {
    // The first digit of each pair is in the bars, the second in the spaces between them.
    const bars = wide(ITF[Number(value[at])] ?? "");
    const spaces = wide(ITF[Number(value[at + 1])] ?? "");
    for (const [index, bar] of bars.entries()) widths.push(bar, spaces[index] ?? 1);
  }
  widths.push(WIDE, 1, 1);
  const built = plain(value, widths, true);
  // The way the number is written under the bars: 1 54 00141 28876 3.
  const shown = value.replace(/^(\d)(\d\d)(\d{5})(\d{5})(\d)$/, "$1 $2 $3 $4 $5");
  return { ...built, added, texts: [{ text: shown, from: 0, to: total(widths) }] };
}

const ENCODERS: Readonly<Record<BarcodeType, (text: string) => Built>> = {
  ean13,
  ean8,
  upca,
  upce,
  code128,
  "gs1-128": gs1,
  code39,
  itf14,
};

/** The bars of a text, or what is wrong with it. */
export function encode(type: BarcodeType, text: string): Encoded {
  const trimmed = text.trim();
  if (trimmed === "") return { ok: false, error: "Type the text or number of the barcode." };
  try {
    const built = ENCODERS[type](trimmed);
    return { ok: true, code: { ...built, type, modules: total(built.widths) } };
  } catch (caught) {
    if (caught instanceof CodeError) return { ok: false, error: caught.message };
    throw caught;
  }
}
