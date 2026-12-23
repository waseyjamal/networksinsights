import { describe, expect, it } from "vitest";
import {
  BASES,
  charLabel,
  codePointLabel,
  decode,
  encode,
  MAX_TEXT,
  readUtf8,
  SEPARATORS,
  type Separator,
  type Style,
} from "./logic";

const style = (changes: Partial<Style> = {}): Style => ({
  base: "binary",
  separator: "space",
  prefix: false,
  ...changes,
});

const code = (text: string, changes: Partial<Style> = {}) => {
  const result = encode(text, style(changes));
  if (!result.ok) throw new Error(result.error);
  return result.code;
};

const text = (input: string, base: Style["base"] = "binary") => {
  const result = decode(input, base);
  return result.ok ? result.text : `Error: ${result.error}`;
};

describe("encode", () => {
  it("writes the known bytes of Hi in every base", () => {
    expect(code("Hi")).toBe("01001000 01101001");
    expect(code("Hi", { base: "hexadecimal" })).toBe("48 69");
    expect(code("Hi", { base: "octal" })).toBe("110 151");
    expect(code("Hi", { base: "decimal" })).toBe("72 105");
  });

  it("writes separators and prefixes", () => {
    expect(code("Hi", { base: "hexadecimal", separator: "comma", prefix: true })).toBe(
      "0x48, 0x69",
    );
    expect(code("Hi", { separator: "none" })).toBe("0100100001101001");
    expect(code("Hi", { base: "decimal", separator: "none" })).toBe("072105");
    expect(code("Hi", { base: "octal", separator: "line", prefix: true })).toBe("0o110\n0o151");
  });

  it("uses UTF-8 beyond ASCII, as the platform encoder does", () => {
    expect(code("é", { base: "hexadecimal" })).toBe("C3 A9");
    expect(code("न", { base: "hexadecimal" })).toBe("E0 A4 A8");
    expect(code("😀", { base: "hexadecimal" })).toBe("F0 9F 98 80");
    const sample = "\u0000\u007f\u0080\u07ff\u0800\uffff\u{10000}\u{10ffff}नमस्ते 👩‍💻";
    const result = encode(sample, style());
    expect(result.ok && result.chars.flatMap((c) => c.bytes)).toEqual([
      ...new TextEncoder().encode(sample),
    ]);
  });

  it("counts broken characters it had to replace, and refuses long text", () => {
    expect(encode("a\ud83d", style({ base: "hexadecimal" }))).toMatchObject({
      code: "61 EF BF BD",
      replaced: 1,
    });
    expect(encode("a".repeat(MAX_TEXT), style()).ok).toBe(true);
    expect(encode("a".repeat(MAX_TEXT + 1), style()).ok).toBe(false);
  });
});

describe("decode", () => {
  it("reads back everything encode writes", () => {
    const sample = "Hello, नमस्ते 😀\nLine 2\t\u0000";
    for (const base of BASES)
      for (const separator of Object.keys(SEPARATORS) as Separator[])
        for (const prefix of [false, true])
          expect(text(code(sample, { base, separator, prefix }), base)).toBe(sample);
  });

  it("reads other ways of writing it", () => {
    expect(text("1001000 1101001")).toBe("Hi");
    expect(text("0100 1000 0110 1001")).toBe("Hi");
    expect(text("0B01001000;0b01101001")).toBe("Hi");
    expect(text("\\x48\\x69", "hexadecimal")).toBe("Hi");
    expect(text("4869", "hexadecimal")).toBe("Hi");
    expect(text("0b", "hexadecimal")).toBe("\u000b");
    expect(text("  \n ")).toBe("");
  });

  it("names the digit, the group or the byte that is wrong", () => {
    expect(text("01001000 0110 2001")).toBe("Error: “2” at character 15 is not a binary digit.");
    expect(text("48 6😀", "hexadecimal")).toBe(
      "Error: “😀” at character 5 is not a hexadecimal digit.",
    );
    expect(text("01001000 011010010")).toBe(
      "Error: The group at character 10 has 9 digits. A byte has 8, so a group without spaces needs a multiple of 8.",
    );
    expect(text("72 300", "decimal")).toBe(
      "Error: 300 at character 4 is more than one byte can hold (255).",
    );
    expect(text("110777", "octal")).toBe(
      "Error: 777 at character 4 is more than one byte can hold (255).",
    );
    expect(text("48 A9", "hexadecimal")).toBe(
      "Error: Byte 2 (0xA9) cannot start a UTF-8 character.",
    );
    expect(text("C3 28", "hexadecimal")).toBe(
      "Error: Byte 2 (0x28) does not continue the character that byte 1 (0xC3) starts.",
    );
    expect(text("48 E0 A4", "hexadecimal")).toMatch(/cut short: byte 2 \(0xE0\) starts/);
  });

  it("agrees with the platform decoder on what is valid UTF-8", () => {
    const strict = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
    const edges = [0x00, 0x7f, 0x80, 0x8f, 0x90, 0x9f, 0xa0, 0xbf, 0xc0, 0xc1, 0xc2, 0xdf, 0xe0];
    edges.push(0xed, 0xef, 0xf0, 0xf4, 0xf5, 0xff);
    const mismatches: string[] = [];
    for (const a of edges)
      for (const b of edges)
        for (const c of edges)
          for (const tail of [[], [0x80]]) {
            const bytes = [a, b, c, ...tail];
            let expected: string | null = null;
            try {
              expected = strict.decode(new Uint8Array(bytes));
            } catch {
              // Not valid UTF-8.
            }
            const mine = readUtf8(bytes);
            const actual = typeof mine === "string" ? null : mine.map((m) => m.char).join("");
            if (actual !== expected) mismatches.push(bytes.join(" "));
          }
    expect(mismatches).toEqual([]);
  });
});

it("labels characters for the table", () => {
  expect([65, 32, 10, 7, 0x1f600].map(charLabel)).toEqual([
    "A",
    "(space)",
    "(line feed)",
    "(control)",
    "😀",
  ]);
  expect(codePointLabel(65)).toBe("U+0041");
  expect(codePointLabel(0x1f600)).toBe("U+1F600");
});
