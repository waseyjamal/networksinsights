import { describe, expect, it } from "vitest";
import { parseSubtitles, parseTime, plainText, subtitleEncoding, toSrt, toVtt } from "./subtitles";

const cues = [
  { start: 1, end: 3.5, text: "Hello there" },
  { start: 4, end: 65.25, text: "नमस्ते\nsecond line" },
];
const lines = (...all: string[]) => all.join("\n");

describe("reading subtitles", () => {
  it("reads back what it writes, as SRT and as WebVTT", () => {
    expect(parseSubtitles(toSrt(cues))).toEqual({ cues, problems: [] });
    expect(parseSubtitles(toVtt(cues))).toEqual({ cues, problems: [] });
    const typed = [{ start: 0, end: 1, text: "a < b & c" }];
    expect(parseSubtitles(toVtt(typed)).cues).toEqual(typed);
  });

  it("reads every way a time is written", () => {
    expect(parseTime("01:02:03,456")).toBeCloseTo(3723.456, 6);
    expect(parseTime(" 02:03.4 ")).toBeCloseTo(123.4, 6);
    expect(parseTime("2:03")).toBe(123);
    expect(parseTime("100:00:00.000")).toBe(360_000);
    for (const bad of ["", "12", "1:75", "1:75:00", "aa:bb", "00:00:01;5", "-1:00"])
      expect(parseTime(bad)).toBeNull();
  });

  it("passes over WebVTT headers, notes, styles, names and settings", () => {
    const source = lines(
      "WEBVTT Kind: captions",
      "",
      "NOTE made by hand",
      "",
      "STYLE",
      "::cue { color: red }",
      "",
      "intro",
      "00:01.000 --> 00:02.000 align:start position:10%",
      "<v Asha>Hi &amp; <i>welcome</i>",
      "",
    );
    expect(parseSubtitles(source).cues).toEqual([{ start: 1, end: 2, text: "Hi & welcome" }]);
  });

  it("copes with a BOM, old line ends, missing blank lines and blocks out of order", () => {
    const source = `${String.fromCharCode(0xfeff)}2\r00:00:05,000 --> 00:00:06,000\rlater\r1\r00:00:01,000 --> 00:00:02,000\rfirst\r`;
    expect(parseSubtitles(source).cues.map((cue) => cue.text)).toEqual(["first", "later"]);
  });

  it("names the lines whose time makes no sense and keeps the rest", () => {
    const source = lines(
      "1",
      "00:00:xx,000 --> 00:00:02,000",
      "lost",
      "",
      "2",
      "00:00:05,000 --> 00:00:04,000",
      "backwards",
      "",
      "3",
      "00:00:06,000 --> 00:00:07,000",
      "kept",
    );
    expect(parseSubtitles(source)).toEqual({
      cues: [{ start: 6, end: 7, text: "kept" }],
      problems: [
        { line: 2, why: "time" },
        { line: 6, why: "order" },
      ],
    });
    expect(parseSubtitles("just some words").cues).toEqual([]);
    expect(parseSubtitles("").cues).toEqual([]);
  });

  it("takes out player marks and leaves what a person typed", () => {
    expect(plainText("{\\an8}<font color=red>Up</font> here")).toBe("Up here");
    expect(plainText("I <3 you, 2 < 3")).toBe("I <3 you, 2 < 3");
    expect(plainText("one<br>two <00:00:01.000>three")).toBe("one\ntwo three");
  });
});

describe("encodings", () => {
  const bytes = (...values: number[]) => Uint8Array.from(values);
  it("knows a byte order mark, UTF-8 and the old Windows files", () => {
    expect(subtitleEncoding(bytes(0xff, 0xfe, 0x31, 0))).toBe("utf-16le");
    expect(subtitleEncoding(bytes(0xfe, 0xff, 0, 0x31))).toBe("utf-16be");
    expect(subtitleEncoding(bytes(0x31, 0xe0, 0xa4, 0xa8, 0xf0, 0x9f, 0x98, 0x80))).toBe("utf-8");
    expect(subtitleEncoding(bytes(0x63, 0x61, 0x66, 0xe9))).toBe("windows-1252");
    expect(subtitleEncoding(bytes(0xe9, 0x20, 0x41))).toBe("windows-1252");
    expect(subtitleEncoding(bytes())).toBe("utf-8");
  });
});
