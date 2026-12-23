// Binary Translator: text to the bytes of its UTF-8 encoding, written in binary, octal, decimal or
// hexadecimal, and back. Reading is strict: a digit, a group or a byte that cannot be right is
// named with its place instead of being skipped or replaced.

/** Most characters of text. */
export const MAX_TEXT = 50_000;
/** Most characters of code to read. */
export const MAX_CODE = 1_000_000;
/** Characters listed in the table. */
export const MAX_ROWS = 200;

export const BASES = ["binary", "hexadecimal", "octal", "decimal"] as const;
export type Base = (typeof BASES)[number];

interface BaseInfo {
  radix: number;
  /** Digits of one full byte. */
  width: number;
  prefix: string;
  digits: RegExp;
}

export const BASE_INFO: Readonly<Record<Base, BaseInfo>> = {
  binary: { radix: 2, width: 8, prefix: "0b", digits: /[01]/ },
  hexadecimal: { radix: 16, width: 2, prefix: "0x", digits: /[0-9a-f]/i },
  octal: { radix: 8, width: 3, prefix: "0o", digits: /[0-7]/ },
  decimal: { radix: 10, width: 3, prefix: "", digits: /[0-9]/ },
};

export const SEPARATORS = { space: " ", comma: ", ", line: "\n", none: "" } as const;
export type Separator = keyof typeof SEPARATORS;

export interface Style {
  base: Base;
  separator: Separator;
  prefix: boolean;
}

export interface Char {
  char: string;
  codePoint: number;
  bytes: number[];
}

export type Encoded =
  | { ok: true; code: string; chars: Char[]; byteCount: number; replaced: number }
  | { ok: false; error: string };

export type Decoded =
  | { ok: true; text: string; chars: Char[]; byteCount: number }
  | { ok: false; error: string };

/** The UTF-8 bytes of one code point. */
export function utf8(codePoint: number): number[] {
  if (codePoint < 0x80) return [codePoint];
  const tail = (shift: number) => 0x80 | ((codePoint >> shift) & 0x3f);
  if (codePoint < 0x800) return [0xc0 | (codePoint >> 6), tail(0)];
  if (codePoint < 0x10000) return [0xe0 | (codePoint >> 12), tail(6), tail(0)];
  return [0xf0 | (codePoint >> 18), tail(12), tail(6), tail(0)];
}

/** One byte in a base. Decimal is padded only when nothing separates the bytes. */
export function byteText(byte: number, style: Style): string {
  const { radix, width, prefix } = BASE_INFO[style.base];
  const digits = byte.toString(radix).toUpperCase();
  const padded =
    style.base === "decimal" && style.separator !== "none" ? digits : digits.padStart(width, "0");
  return `${style.prefix ? prefix : ""}${padded}`;
}

export function encode(text: string, style: Style): Encoded {
  if (text.length > MAX_TEXT) {
    const max = MAX_TEXT.toLocaleString("en-US");
    return { ok: false, error: `That text is too long; the limit is ${max} characters.` };
  }
  let replaced = 0;
  const chars = Array.from(text, (char): Char => {
    let codePoint = char.codePointAt(0) ?? 0;
    // Half of a surrogate pair is not a character; UTF-8 writes the replacement character for it.
    if (codePoint >= 0xd800 && codePoint <= 0xdfff) {
      codePoint = 0xfffd;
      replaced += 1;
    }
    return { char: String.fromCodePoint(codePoint), codePoint, bytes: utf8(codePoint) };
  });
  const bytes = chars.flatMap((entry) => entry.bytes);
  const code = bytes.map((byte) => byteText(byte, style)).join(SEPARATORS[style.separator]);
  return { ok: true, code, chars, byteCount: bytes.length, replaced };
}

interface Group {
  digits: string;
  /** Where the group starts in the input, counted from 1. */
  at: number;
}

const digitName = (base: Base) => (base === "octal" ? "an octal" : `a ${base}`);

/** Cuts the input into groups of digits, or says which character does not belong. */
function readGroups(input: string, base: Base): Group[] | string {
  const { digits, prefix } = BASE_INFO[base];
  const groups: Group[] = [];
  let open: Group | null = null;
  for (let i = 0; i < input.length; i += 1) {
    const char = input[i] ?? "";
    const pair = input.slice(i, i + 2).toLowerCase();
    if ((prefix !== "" && pair === prefix) || (base === "hexadecimal" && pair === "\\x")) {
      open = null;
      i += 1;
    } else if (/[\s,;]/.test(char)) {
      open = null;
    } else if (digits.test(char)) {
      if (!open) {
        open = { digits: "", at: i + 1 };
        groups.push(open);
      }
      open.digits += char;
    } else {
      const shown = String.fromCodePoint(input.codePointAt(i) ?? 0);
      return `“${shown}” at character ${i + 1} is not ${digitName(base)} digit.`;
    }
  }
  return groups;
}

/** The bytes that the groups stand for, or what is wrong with the first bad one. */
function readBytes(groups: readonly Group[], base: Base): number[] | string {
  const { radix, width } = BASE_INFO[base];
  // Bytes written as two halves, "0100 1000": every group has four bits and they pair up.
  if (
    base === "binary" &&
    groups.length > 1 &&
    groups.length % 2 === 0 &&
    groups.every((group) => group.digits.length === 4)
  ) {
    return Array.from({ length: groups.length / 2 }, (_, i) =>
      Number.parseInt(`${groups[2 * i]?.digits}${groups[2 * i + 1]?.digits}`, 2),
    );
  }
  const bytes: number[] = [];
  for (const { digits, at } of groups) {
    if (digits.length > width && digits.length % width !== 0) {
      return `The group at character ${at} has ${digits.length} digits. A byte has ${width}, so a group without spaces needs a multiple of ${width}.`;
    }
    for (let i = 0; i < digits.length; i += width) {
      const part = digits.slice(i, i + width);
      const value = Number.parseInt(part, radix);
      if (value > 255)
        return `${part} at character ${at + i} is more than one byte can hold (255).`;
      bytes.push(value);
    }
  }
  return bytes;
}

const hex = (byte: number) => `0x${byte.toString(16).toUpperCase().padStart(2, "0")}`;

/** Reads UTF-8 strictly: no overlong forms, no surrogates, nothing cut short. */
export function readUtf8(bytes: readonly number[]): Char[] | string {
  const chars: Char[] = [];
  let i = 0;
  while (i < bytes.length) {
    const lead = bytes[i] ?? 0;
    const length =
      lead < 0x80 ? 1 : lead < 0xc2 ? 0 : lead < 0xe0 ? 2 : lead < 0xf0 ? 3 : lead < 0xf5 ? 4 : 0;
    if (length === 0) return `Byte ${i + 1} (${hex(lead)}) cannot start a UTF-8 character.`;
    let codePoint = length === 1 ? lead : lead & (0x7f >> length);
    for (let j = 1; j < length; j += 1) {
      const next = bytes[i + j];
      if (typeof next !== "number")
        return `The last character is cut short: byte ${i + 1} (${hex(lead)}) starts a character of ${length} bytes.`;
      if ((next & 0xc0) !== 0x80)
        return `Byte ${i + j + 1} (${hex(next)}) does not continue the character that byte ${i + 1} (${hex(lead)}) starts.`;
      codePoint = (codePoint << 6) | (next & 0x3f);
    }
    const least = [0, 0, 0x80, 0x800, 0x10000][length] ?? 0;
    if (codePoint < least || codePoint > 0x10ffff || (codePoint >= 0xd800 && codePoint <= 0xdfff))
      return `The ${length} bytes from byte ${i + 1} (${hex(lead)}) are not a valid UTF-8 character.`;
    chars.push({
      char: String.fromCodePoint(codePoint),
      codePoint,
      bytes: bytes.slice(i, i + length),
    });
    i += length;
  }
  return chars;
}

export function decode(input: string, base: Base): Decoded {
  if (input.length > MAX_CODE) {
    const max = MAX_CODE.toLocaleString("en-US");
    return { ok: false, error: `That is too long; the limit is ${max} characters.` };
  }
  const groups = readGroups(input, base);
  if (typeof groups === "string") return { ok: false, error: groups };
  const bytes = readBytes(groups, base);
  if (typeof bytes === "string") return { ok: false, error: bytes };
  const chars = readUtf8(bytes);
  if (typeof chars === "string") return { ok: false, error: chars };
  return { ok: true, text: chars.map((c) => c.char).join(""), chars, byteCount: bytes.length };
}

const NAMES: Readonly<Record<number, string>> = {
  0: "null",
  9: "tab",
  10: "line feed",
  13: "carriage return",
  27: "escape",
  32: "space",
  127: "delete",
  160: "no-break space",
  8203: "zero width space",
  8204: "zero width non-joiner",
  8205: "zero width joiner",
  65039: "variation selector 16",
  65279: "byte order mark",
};

/** A character as the table shows it: itself, or a name when it has nothing to see. */
export function charLabel(codePoint: number): string {
  const name = NAMES[codePoint];
  if (name) return `(${name})`;
  if (codePoint < 32 || (codePoint > 127 && codePoint < 160)) return "(control)";
  return String.fromCodePoint(codePoint);
}

export function codePointLabel(codePoint: number): string {
  return `U+${codePoint.toString(16).toUpperCase().padStart(4, "0")}`;
}
