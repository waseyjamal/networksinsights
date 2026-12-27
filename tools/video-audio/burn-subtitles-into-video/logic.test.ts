import { describe, expect, it } from "vitest";
import {
  addLine,
  boxColour,
  checkSubtitleFile,
  DEFAULT_STYLE,
  LIMITS,
  layoutText,
  MESSAGES,
  previewSize,
  readText,
  SIZES,
  textAt,
  typedTime,
} from "./logic";

const srt = (...blocks: [string, string, string][]) =>
  blocks.map(([from, to, words], i) => `${i + 1}\n${from} --> ${to}\n${words}\n`).join("\n");
const TWO = srt(
  ["00:00:01,000", "00:00:03,000", "Hello"],
  ["00:00:02,000", "00:00:05,000", "नमस्ते"],
);
/** Every letter is half as wide as the font is high. */
const measure = (text: string, size: number) => text.length * size * 0.5;

describe("the text box", () => {
  it("reads the subtitles, moves them, and cuts them at the ends of the video", () => {
    const plain = readText(TWO, 0, 60);
    expect(plain).toMatchObject({ problem: null, warning: null, outside: 0 });
    expect(plain.cues.map((cue) => [cue.start, cue.end])).toEqual([
      [1, 3],
      [2, 5],
    ]);
    expect(readText(TWO, -2, 60).cues.map((cue) => [cue.start, cue.end])).toEqual([
      [0, 1],
      [0, 3],
    ]);
    const short = readText(TWO, 0, 2);
    expect(short.cues.map((cue) => [cue.start, cue.end])).toEqual([[1, 2]]);
    expect(short.outside).toBe(1);
  });

  it("says what is missing", () => {
    expect(readText(" \n", 0, 60).problem).toBe(MESSAGES.noText);
    expect(readText("only words", 0, 60).problem).toBe(MESSAGES.noLines);
    expect(readText(TWO, 100, 60).problem).toBe(MESSAGES.allAfterEnd);
    const tamil = String.fromCharCode(0xba4, 0xbae);
    expect(readText(srt(["0:01", "0:02", tamil]), 0, 60).problem).toContain("no letters for Tamil");
  });

  it("goes on without a line it cannot read, and names it", () => {
    const reading = readText(`${TWO}\n3\n00:00:09,000 --> 00:00:08,000\nBackwards\n`, 0, 60);
    expect(reading.cues).toHaveLength(2);
    expect(reading.problem).toBeNull();
    expect(reading.warning).toContain("on line 10, so that subtitle is left out");
    expect(MESSAGES.badTime([1, 2, 3, 4, 5, 6])).toContain("lines 1, 2, 3, 4 and 5 and others");
  });

  it("adds a typed line that reads back", () => {
    const first = addLine("", "0.5", "1:02.5", " Hi ");
    if (!("text" in first)) throw new Error(first.problem);
    expect(first.text).toBe("1\n00:00:00,500 --> 00:01:02,500\nHi\n");
    const second = addLine(first.text, "1:03", "1:04", "Bye");
    if (!("text" in second)) throw new Error(second.problem);
    expect(readText(second.text, 0, 600).cues.map((cue) => cue.text)).toEqual(["Hi", "Bye"]);
    expect(addLine("", "3", "2", "x")).toEqual({ problem: MESSAGES.addTimes });
    expect(addLine("", "", "2", "x")).toEqual({ problem: MESSAGES.addTimes });
    expect(addLine("", "1", "2", "  ")).toEqual({ problem: MESSAGES.addText });
  });

  it("reads times as people type them", () => {
    expect(typedTime("2.5")).toBe(2.5);
    expect(typedTime("90")).toBe(90);
    expect(typedTime(" 1:02,5 ")).toBe(62.5);
    expect(typedTime("1:00:01")).toBe(3601);
    for (const bad of ["", "1:75", "abc", "-1", "1:2:3:4"]) expect(typedTime(bad)).toBeNull();
  });
});

describe("what is on screen", () => {
  it("shows a line from its start up to its end, and two at once under each other", () => {
    const { cues } = readText(TWO, 0, 60);
    expect(textAt(cues, 0.999)).toBe("");
    expect(textAt(cues, 1)).toBe("Hello");
    expect(textAt(cues, 2.5)).toBe("Hello\nनमस्ते");
    expect(textAt(cues, 3)).toBe("नमस्ते");
    expect(textAt(cues, 5)).toBe("");
  });

  it("sizes letters by the shorter side and puts the lines where asked, inside the picture", () => {
    for (const [width, height] of [
      [1920, 1080],
      [1080, 1920],
    ] as const) {
      const at = (place: "top" | "middle" | "bottom" | "raised") =>
        layoutText("One line", { ...DEFAULT_STYLE, place }, width, height, measure);
      expect(at("bottom").size).toBe(Math.round(1080 * SIZES.medium));
      const y = (["top", "middle", "raised", "bottom"] as const).map(
        (place) => (at(place).lines[0]?.y ?? 0) / height,
      );
      expect(y).toEqual([...y].sort((a, b) => a - b));
      expect(y[3]).toBeLessThan(0.95);
      expect(y[2]).toBeLessThan(0.77);
      expect(at("top").lines[0]?.x).toBe(width / 2);
    }
  });

  it("wraps long lines, and draws text smaller when a word or the block is too large", () => {
    const wrapped = layoutText("word ".repeat(30), DEFAULT_STYLE, 1080, 1920, measure);
    expect(wrapped.lines.length).toBeGreaterThan(3);
    for (const line of wrapped.lines) expect(line.width).toBeLessThanOrEqual(1080 * 0.9);
    const long = layoutText("w".repeat(80), DEFAULT_STYLE, 1080, 1920, measure);
    expect(long.lines).toHaveLength(1);
    expect(long.lines[0]?.width).toBeLessThanOrEqual(1080 * 0.9);
    const much = layoutText("many words ".repeat(200), DEFAULT_STYLE, 640, 360, measure);
    expect(much.lines.length * much.lineHeight).toBeLessThan(360);
  });

  it("picks a dark box for light text and the other way round", () => {
    expect(boxColour("#ffffff")).toBe("#000000");
    expect(boxColour("#ffff00")).toBe("#000000");
    expect(boxColour("#000080")).toBe("#ffffff");
  });

  it("previews at most 640 pixels, never larger than the video", () => {
    expect(previewSize(1080, 1920)).toEqual({ width: 360, height: 640 });
    expect(previewSize(320, 240)).toEqual({ width: 320, height: 240 });
  });
});

describe("subtitle files", () => {
  it("takes .srt and .vtt up to 2 MB", () => {
    expect(checkSubtitleFile({ name: "a.SRT", size: LIMITS.maxSubtitleBytes })).toBeNull();
    expect(checkSubtitleFile({ name: "a.vtt", size: 1 })).toBeNull();
    expect(checkSubtitleFile({ name: "a.txt", size: 1 })).toBe(MESSAGES.notSubtitles);
    expect(checkSubtitleFile({ name: "a.srt", size: LIMITS.maxSubtitleBytes + 1 })).toBe(
      MESSAGES.subtitlesTooLarge,
    );
  });
});
