import { FIRST_CHOICE } from "@networksinsights/tool-sdk/backdrop";
import hljs from "highlight.js/lib/core";
import python from "highlight.js/lib/languages/python";
import typescript from "highlight.js/lib/languages/typescript";
import xml from "highlight.js/lib/languages/xml";
import { describe, expect, it } from "vitest";
import {
  checkSettings,
  cleanCode,
  codeBox,
  LANGUAGE_IDS,
  LIMITS,
  MESSAGES,
  markedLines,
  readPieces,
  rowsOf,
  type Settings,
} from "./logic";
import { inkOf, THEME_IDS, THEMES } from "./themes";

const settings: Settings = {
  code: "one\ntwo\nthree",
  language: "auto",
  theme: "midnight",
  size: "normal",
  numbers: true,
  marked: "",
  wrap: null,
  tab: 2,
  backdrop: FIRST_CHOICE,
};
const textOf = (lines: ReturnType<typeof readPieces>) =>
  lines.map((pieces) => pieces.map(({ text }) => text).join("")).join("\n");

describe("the code", () => {
  it("is cleaned of what a picture does not need", () => {
    expect(cleanCode("\r\n\n  a \r\n\n b\r\n\n", 2)).toBe("  a\n\n b");
    // A tab goes to the next stop, as an editor shows it.
    expect(cleanCode("\tx\na\tb\nabcd\te", 4)).toBe("    x\na   b\nabcd    e");
  });

  it("has a limit in letters and in lines", () => {
    expect(checkSettings(settings)).toEqual({});
    expect(checkSettings({ ...settings, code: " \n " })).toEqual({ code: MESSAGES.empty });
    expect(checkSettings({ ...settings, code: "x".repeat(LIMITS.maxCharacters + 1) }).code).toBe(
      "This is 20,001 characters; the most is 20,000.",
    );
    expect(checkSettings({ ...settings, code: "x\n".repeat(401) }).code).toContain("401 lines");
    expect(checkSettings({ ...settings, wrap: 10 }).wrap).toBe(MESSAGES.wrap);
    expect(checkSettings({ ...settings, wrap: Number.NaN }).wrap).toBe(MESSAGES.wrap);
  });
});

describe("lines to mark", () => {
  it("are read as numbers and ranges", () => {
    const read = markedLines("2, 4-6 8 – 9", 10);
    expect(read.ok && [...read.lines]).toEqual([2, 4, 5, 6, 8, 9]);
    expect(markedLines("", 3)).toEqual({ ok: true, lines: new Set() });
  });

  it("are refused when there is no such line", () => {
    expect(markedLines("4", 3)).toEqual({
      ok: false,
      error: "There is no line 4: the code has 3 lines.",
    });
    expect(markedLines("2", 1)).toEqual({
      ok: false,
      error: "There is no line 2: the code has 1 line.",
    });
    for (const text of ["0", "3-2", "two", "1-", "1--2"])
      expect(markedLines(text, 5)).toEqual({ ok: false, error: MESSAGES.marked });
  });
});

describe("what highlight.js writes", () => {
  hljs.registerLanguage("typescript", typescript);
  hljs.registerLanguage("python", python);
  hljs.registerLanguage("xml", xml);
  const samples = {
    typescript:
      "const a: string = `x $" +
      '{b < 1 && "y"}`; // <b>&amp;</b>\nfunction go() {}\n/* two\nlines */',
    python: 'def go(x):\n    """Text\n    more"""\n    return f"{x!r} \'q\'" # <!-- no -->',
    xml: '<a href="?x=1&amp;y=2">&lt;script&gt;</a>\n<!-- <span class="hljs-x"> -->',
  } as const;

  it("comes back letter for letter, line by line", () => {
    for (const [language, code] of Object.entries(samples))
      expect(textOf(readPieces(hljs.highlight(code, { language }).value))).toBe(code);
  });

  it("keeps its colours across lines", () => {
    const lines = readPieces(hljs.highlight(samples.typescript, { language: "typescript" }).value);
    expect(lines[0]?.[0]).toEqual({ text: "const", ink: "keyword" });
    expect(lines[2]).toEqual([{ text: "/* two", ink: "comment" }]);
    expect(lines[3]).toEqual([{ text: "lines */", ink: "comment" }]);
  });

  it("is never taken for markup when it is not highlight.js's own", () => {
    expect(textOf(readPieces("<img src=x> & &unknown; </b>"))).toBe("<img src=x> & &unknown; </b>");
    expect(readPieces("</span></span>a")).toEqual([[{ text: "a", ink: "text" }]]);
  });

  it("has a colour for the classes of nested names", () => {
    expect(readPieces('<span class="hljs-title class_">A</span>')).toEqual([
      [{ text: "A", ink: "title" }],
    ]);
    expect(inkOf("no-such-kind")).toBeNull();
  });
});

describe("rows of the picture", () => {
  const lines = [
    [
      { text: "abcdef", ink: "text" as const },
      { text: "ghi", ink: "string" as const },
    ],
    [],
  ];

  it("number and mark each line", () => {
    expect(rowsOf(lines, new Set([2]), null)).toEqual([
      { number: 1, marked: false, pieces: lines[0] },
      { number: 2, marked: true, pieces: [] },
    ]);
  });

  it("break long lines without losing a letter, and number only the first part", () => {
    const rows = rowsOf(lines, new Set([1]), 4);
    expect(rows.map(({ pieces }) => pieces.map(({ text }) => text).join(""))).toEqual([
      "abcd",
      "efgh",
      "i",
      "",
    ]);
    expect(rows.map(({ number }) => number)).toEqual([1, null, null, 2]);
    expect(rows.map(({ marked }) => marked)).toEqual([true, true, true, false]);
    // A line that fits exactly is not broken.
    expect(rowsOf([[{ text: "abcd", ink: "text" }]], new Set(), 4)).toHaveLength(1);
  });

  it("make room for their numbers", () => {
    const rows = rowsOf(
      Array.from({ length: 120 }, () => []),
      new Set(),
      null,
    );
    const withNumbers = codeBox(rows, 500, settings);
    const without = codeBox(rows, 500, { ...settings, numbers: false });
    expect(without.gutter).toBe(0);
    expect(withNumbers.width - without.width).toBe(withNumbers.gutter);
    expect(withNumbers.height).toBe(120 * withNumbers.line + 2 * withNumbers.edge);
  });
});

describe("the themes", () => {
  const light = (hex: string) => {
    const [r = 0, g = 0, b = 0] = [1, 3, 5].map((at) => {
      const part = Number.parseInt(hex.slice(at, at + 2), 16) / 255;
      return part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const contrast = (one: string, two: string) => {
    const [low = 0, high = 0] = [light(one), light(two)].sort((a, b) => a - b);
    return (high + 0.05) / (low + 0.05);
  };

  it.each(THEME_IDS)("%s is readable on its ground and on a marked line", (id) => {
    const { ground, mark, inks } = THEMES[id];
    for (const [ink, color] of Object.entries(inks))
      for (const behind of [ground, mark])
        expect(contrast(color, behind), `${ink} on ${behind}`).toBeGreaterThanOrEqual(4.5);
  });
});

it("knows 34 languages, plain text among them", () => {
  expect(LANGUAGE_IDS).toHaveLength(34);
  expect(LANGUAGE_IDS).toContain("plaintext");
});
