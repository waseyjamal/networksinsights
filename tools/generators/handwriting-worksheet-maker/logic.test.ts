import "regenerator-runtime/runtime.js";
import { readFileSync } from "node:fs";
import type { ShapingFont } from "@networksinsights/tool-sdk/glyph-outlines";
import type { Mark, TextEnv } from "@networksinsights/tool-sdk/pdf-marks";
import fontkit from "@pdf-lib/fontkit";
import { describe, expect, it } from "vitest";
import {
  dotsAlong,
  type Hand,
  type Hands,
  handsFor,
  LIMITS,
  layOutSheet,
  linesOf,
  PRESETS,
  type Settings,
} from "./logic";
import { glyphStrokes } from "./strokes";

// The real font files, opened with the real fontkit: what matters here is the shape of their letters.
const fontAt = (path: string) =>
  fontkit.create(
    readFileSync(new URL(`../../node_modules/@expo-google-fonts/${path}`, import.meta.url)),
  ) as unknown as ShapingFont;
const FONTS = {
  print: fontAt("andika/400Regular/Andika_400Regular.ttf"),
  joined: fontAt("playwrite-in/100Thin/PlaywriteIN_100Thin.ttf"),
  hindi: fontAt("noto-sans-devanagari/100Thin/NotoSansDevanagari_100Thin.ttf"),
};
const hand = (id: keyof typeof FONTS): Hand => ({
  font: FONTS[id],
  hindi: id === "hindi",
  found: new Map(),
});
const HANDS: Hands = { latin: hand("print"), hindi: hand("hindi") };
const measurer: TextEnv["measurer"] = {
  has: (code, key) => (key.startsWith("deva") ? code >= 0x900 && code < 0x980 : code < 0x250),
  width: (text, _key, size) => [...text].length * size * 0.55,
};
const MM = 72 / 25.4;
const settings = (change: Partial<Settings> = {}): Settings => ({
  text: "",
  hand: "print",
  trace: "dots",
  ruling: "four",
  height: 12,
  model: true,
  repeat: true,
  traces: 1,
  blanks: 1,
  paper: "a4",
  landscape: false,
  title: "",
  nameLine: false,
  ...change,
});
const lay = (change: Partial<Settings>, hands = HANDS) =>
  layOutSheet(settings(change), hands, measurer);
const paths = (marks: Mark[] = []) => marks.filter((mark) => mark.kind === "path");
const ruled = (marks: Mark[] = []) => marks.filter((mark) => mark.kind === "line");

/** The pen lines of the only glyph of a text. */
const strokes = (id: keyof typeof FONTS, text: string) => {
  const { glyphs } = FONTS[id].layout(text);
  const drawn = glyphs.filter((glyph) => glyph.path.commands.length > 0);
  expect(drawn).toHaveLength(1);
  return glyphStrokes(drawn[0]?.path.commands ?? [], FONTS[id].unitsPerEm, id === "hindi");
};

describe("glyphStrokes", () => {
  it("finds one upright line in an l, and a line with a round dot in an i", () => {
    const l = strokes("print", "l");
    expect(l.lines).toHaveLength(1);
    expect(l.dots).toHaveLength(0);
    const xs = l.lines[0]?.filter((_, at) => at % 2 === 0) ?? [];
    expect(Math.max(...xs) - Math.min(...xs)).toBeLessThan(0.02);
    const i = strokes("print", "i");
    expect(i.lines).toHaveLength(1);
    expect(i.dots).toHaveLength(1);
  });

  it("closes an o, and gives a t its bar", () => {
    const [o] = strokes("print", "o").lines;
    const [x0 = 0, y0 = 0] = o ?? [];
    expect(Math.hypot((o?.at(-2) ?? 9) - x0, (o?.at(-1) ?? 9) - y0)).toBeLessThan(0.01);
    expect(strokes("print", "t").lines.length).toBeGreaterThan(1);
  });

  it("draws the small knobs of Hindi letters as rings", () => {
    for (const letter of ["म", "न", "ग", "र", "ख", "भ"])
      expect(strokes("hindi", letter).rings, letter).toHaveLength(1);
    expect(strokes("hindi", "प").rings).toHaveLength(0);
  });
});

describe("every letter", () => {
  const LATIN = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789.,;:?!'\"()&-";
  const HINDI = [
    ..."अआइईउऊऋएऐओऔकखगघङचछजझञटठडढणतथदधनपफबभमयरलवशषसहळ०१२३४५६७८९।",
    ..."ा ि ी ु ू ृ े ै ो ौ ं ः ँ ॉ ्".split(" ").map((sign) => `क${sign}`),
    ..."क्ष त्र ज्ञ श्र ड़ ढ़ फ़ ज़ क्र प्र ट्र र्क स्त न्द द्ध द्व द्य ह्म ष्ट ट्ठ क्त त्त न्न रु रू".split(" "),
  ];
  const lost = (id: keyof typeof FONTS, texts: readonly string[]) =>
    texts.filter((text) =>
      FONTS[id]
        .layout(text)
        .glyphs.some(
          ({ path }) =>
            path.commands.length > 0 &&
            !glyphStrokes(path.commands, FONTS[id].unitsPerEm, id === "hindi").whole,
        ),
    );

  // No part of a letter may be missing from what a child traces.
  it("is found whole in print", { tags: ["slow"], timeout: 60_000 }, () => {
    expect(lost("print", [...LATIN])).toEqual([]);
  });
  it("is found whole in joined writing", { tags: ["slow"], timeout: 60_000 }, () => {
    expect(lost("joined", [...LATIN])).toEqual([]);
  });
  it("is found whole in Hindi", { tags: ["slow"], timeout: 60_000 }, () => {
    expect(lost("hindi", HINDI)).toEqual([]);
  });
});

describe("dotsAlong", () => {
  it("spaces dots evenly, with one at each end", () => {
    const dots = dotsAlong([0, 0, 6, 0, 6, 4.2], 2);
    expect(dots).toHaveLength(6);
    expect(dots[0]).toEqual([0, 0]);
    expect(dots.at(-1)?.[1]).toBeCloseTo(4.2);
    expect(dots[1]?.[0]).toBeCloseTo(2.04);
  });
});

describe("layOutSheet", () => {
  it("knows which letters a text needs", () => {
    expect(handsFor("Asha")).toEqual({ latin: true, hindi: false });
    expect(handsFor("कमल")).toEqual({ latin: false, hindi: true });
    expect(handsFor("कमल 5")).toEqual({ latin: true, hindi: true });
  });

  it("rules four lines, the top one exactly the chosen height above the base", () => {
    const { pages } = lay({ text: "Ab" });
    const lines = ruled(pages[0]?.marks);
    // A row to trace and an empty one.
    expect(lines).toHaveLength(8);
    const ys = lines.map((line) => line.y1);
    const [top = 0, middle = 0, base = 0, low = 0] = [...ys.slice(0, 4)].sort((a, b) => a - b);
    expect((base - top) / MM).toBeCloseTo(12, 5);
    expect(middle).toBeGreaterThan(top);
    expect(low).toBeGreaterThan(base);
    for (const line of lines)
      expect([line.x1 / MM, line.x2 / MM].map(Math.round)).toEqual([14, 196]);
  });

  it("dashes the middle of three lines, and gives Hindi a head line and a base line", () => {
    const three = ruled(lay({ text: "Ab", ruling: "three", blanks: 0 }).pages[0]?.marks);
    expect(three.map((line) => line.dash).sort()).toEqual(["dashed", "solid", "solid"]);
    const hindi = ruled(lay({ text: "कमल", ruling: "three", blanks: 0 }).pages[0]?.marks);
    expect(hindi).toHaveLength(2);
    expect(Math.abs((hindi[0]?.y1 ?? 0) - (hindi[1]?.y1 ?? 0)) / MM).toBeCloseTo(12, 5);
    expect(ruled(lay({ text: "Ab", ruling: "none" }).pages[0]?.marks)).toHaveLength(0);
  });

  it("writes the first word in full and repeats it across the row to trace", () => {
    const marks = paths(lay({ text: "la", blanks: 0 }).pages[0]?.marks);
    const colors = marks.map((mark) => mark.stroke?.color);
    expect(colors[0]).toBe("1A1A1A");
    expect(new Set(colors.slice(1))).toEqual(new Set(["707070"]));
    expect(marks.length).toBeGreaterThan(5);
    expect(paths(lay({ text: "la", blanks: 0, repeat: false }).pages[0]?.marks)).toHaveLength(2);
  });

  it("gives a line with room for one its own row in full", () => {
    const { pages } = lay({ text: "The quick brown fox", height: 8, blanks: 0, traces: 2 });
    const marks = paths(pages[0]?.marks);
    expect(marks.filter((mark) => mark.stroke?.color === "1A1A1A").length).toBeGreaterThan(0);
    expect(new Set(marks.map((mark) => mark.y)).size).toBe(3);
  });

  it("breaks long lines at spaces and lists a word wider than the page", () => {
    const long = lay({
      text: "one two three four five six seven eight nine ten",
      blanks: 0,
      ruling: "none",
    });
    expect(new Set(paths(long.pages[0]?.marks).map((mark) => mark.y)).size).toBeGreaterThan(3);
    expect(long.problems).toEqual([]);
    const wide = lay({ text: "hippopotamus ok", height: 25 });
    expect(wide.problems).toEqual([
      expect.objectContaining({ text: "hippopotamus", error: expect.stringContaining("wider") }),
    ]);
    expect(wide.pages).toHaveLength(1);
  });

  it("lists a line, and a heading, in letters it does not have", () => {
    const { pages, problems } = lay({ text: "vanakkam\nவணக்கம்", title: "مرحبا" });
    expect(pages).toHaveLength(1);
    expect(problems.map((problem) => problem.text)).toEqual(["مرحبا", "வணக்கம்"]);
    expect(problems[0]?.error).toContain("Arabic");
    expect(problems[1]?.error).toContain("Tamil");
    expect(pages[0]?.marks.some((mark) => mark.kind === "text")).toBe(false);
  });

  it("keeps every mark on the page, and counts the pages it does not make", () => {
    const { pages, needed } = lay({ text: PRESETS.pairs.text(), nameLine: true, title: "Letters" });
    // What the page's examples say.
    expect(needed).toBe(4);
    for (const { height, marks } of pages)
      for (const line of ruled(marks)) expect(line.y1).toBeLessThan(height - 9 * MM);
    const many = lay({ text: "a\n".repeat(400), traces: 5, blanks: 5 });
    expect(many.pages).toHaveLength(LIMITS.maxPages);
    expect(many.needed).toBeGreaterThan(200);
  });

  it("measures its lines from the font", () => {
    const print = linesOf(hand("print"));
    expect(print.middle / print.top).toBeCloseTo(0.64, 1);
    const hindi = linesOf(hand("hindi"));
    expect(hindi.middle).toBe(hindi.top);
    expect(hindi.high).toBeGreaterThan(hindi.top);
    expect(hindi.low).toBeLessThan(0);
  });
});
