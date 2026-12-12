import { TOKENS } from "@networksinsights/tool-sdk/whisper";
import { describe, expect, it } from "vitest";
import {
  buildCues,
  CUE,
  checkDuration,
  checkFile,
  cleanSegments,
  cueText,
  formatCueTime,
  groupWords,
  LIMITS,
  MESSAGES,
  outputName,
  PROMPT,
  srtTime,
  toSrt,
  toText,
  toVtt,
  vttTime,
  wrapLines,
} from "./logic";

const file = (name: string, type: string, size = 1000) => ({ name, type, size });

describe("files and length", () => {
  it("takes the videos and recordings it can read, by type or by name", () => {
    for (const type of ["video/mp4", "video/quicktime", "video/webm", "video/x-matroska"]) {
      expect(checkFile(file("clip", type))).toBeNull();
    }
    for (const type of ["audio/wav", "audio/mpeg", "audio/mp4", "audio/ogg"]) {
      expect(checkFile(file("clip", type))).toBeNull();
    }
    for (const name of ["a.mp4", "a.MOV", "a.mkv", "a.webm", "a.m4v", "a.wav", "a.mp3", "a.m4a"]) {
      expect(checkFile(file(name, ""))).toBeNull();
      expect(checkFile(file(name, "application/octet-stream"))).toBeNull();
    }
  });

  it("refuses other files and files over 1 GB", () => {
    expect(checkFile(file("a.pdf", "application/pdf"))).toBe(MESSAGES.notMedia);
    expect(checkFile(file("a.txt", ""))).toBe(MESSAGES.notMedia);
    expect(checkFile(file("a.mp4", "video/mp4", LIMITS.maxInputBytes))).toBeNull();
    expect(checkFile(file("a.mp4", "video/mp4", LIMITS.maxInputBytes + 1))).toBe(
      MESSAGES.tooLarge("1 GB"),
    );
  });

  it("allows three minutes exactly and refuses anything longer", () => {
    expect(checkDuration(180)).toBeNull();
    expect(checkDuration(180.0004)).toBeNull();
    expect(checkDuration(180.001)).toBe(MESSAGES.tooLong(180.001));
    expect(checkDuration(181)).toContain("3:01 long");
    expect(checkDuration(0)).toBe(MESSAGES.unreadable);
    expect(checkDuration(Number.NaN)).toBe(MESSAGES.unreadable);
  });

  it("asks Whisper for English with timestamps", () => {
    expect([...PROMPT]).toEqual([TOKENS.startOfTranscript, TOKENS.english, TOKENS.transcribe]);
    expect(PROMPT).not.toContain(TOKENS.noTimestamps);
  });
});

describe("segments", () => {
  it("tidies the text, leaves out empty ones, sorts them and never lets one overlap the next", () => {
    expect(
      cleanSegments([
        { start: 4, end: 6, text: "  second   part " },
        { start: 0, end: 5, text: "First part." },
        { start: 2, end: 3, text: "   " },
      ]),
    ).toEqual([
      { start: 0, end: 4, text: "First part." },
      { start: 4, end: 6, text: "second part" },
    ]);
  });
});

describe("lines", () => {
  it("keeps a short line as it is and cuts a long one into two balanced lines", () => {
    expect(wrapLines("Four score and seven years ago")).toBe("Four score and seven years ago");
    const text = "Four score and seven years ago our fathers brought forth on this continent";
    const lines = wrapLines(text).split("\n");
    expect(lines).toHaveLength(2);
    for (const line of lines) expect(line.length).toBeLessThanOrEqual(CUE.maxLineChars);
    expect(lines.join(" ")).toBe(text);
    expect(Math.abs((lines[0] ?? "").length - (lines[1] ?? "").length)).toBeLessThan(12);
  });

  it("leaves one very long word alone", () => {
    const word = "a".repeat(60);
    expect(wrapLines(word)).toBe(word);
  });

  it("groups words evenly, preferring to cut after a comma or a full stop", () => {
    const words = "We are met on a great battlefield. It is altogether fitting and proper".split(
      " ",
    );
    expect(groupWords(words, 2)).toEqual([
      "We are met on a great battlefield.".split(" "),
      "It is altogether fitting and proper".split(" "),
    ]);
    expect(groupWords(words, 1)).toEqual([words]);
    expect(groupWords(words, words.length + 1)).toBeNull();
    expect(groupWords("x".repeat(50).concat(" ", "y".repeat(50)).split(" "), 1)).toBeNull();
  });

  it("tidies a line the visitor edited", () => {
    expect(cueText("  Hello   there \n\n  world  \r\n")).toBe("Hello there\nworld");
    expect(cueText(" \n ")).toBe("");
  });
});

describe("subtitles from segments", () => {
  it("keeps a short segment as one subtitle with its own times", () => {
    expect(buildCues([{ start: 1.2, end: 3.4, text: "Four score and seven." }], 10)).toEqual([
      { start: 1.2, end: 3.4, text: "Four score and seven." },
    ]);
  });

  it("cuts a long segment into subtitles of at most two lines of 42, sharing out the time", () => {
    const text =
      "Now we are engaged in a great civil war, testing whether that nation, or any nation so conceived and so dedicated, can long endure.";
    const cues = buildCues([{ start: 10, end: 16, text }], 30);
    expect(cues.length).toBeGreaterThan(1);
    expect(cues[0]?.start).toBe(10);
    expect(cues.at(-1)?.end).toBe(16);
    for (const [index, cue] of cues.entries()) {
      const lines = cue.text.split("\n");
      expect(lines.length).toBeLessThanOrEqual(CUE.maxLines);
      for (const line of lines) expect(line.length).toBeLessThanOrEqual(CUE.maxLineChars);
      if (index > 0) expect(cue.start).toBeCloseTo(cues[index - 1]?.end ?? 0, 9);
    }
    expect(cues.map((cue) => cue.text.replaceAll("\n", " ")).join(" ")).toBe(text);
  });

  it("cuts a segment over 7 seconds even when its text is short", () => {
    const cues = buildCues([{ start: 0, end: 12, text: "We have come to dedicate it." }], 12);
    expect(cues).toHaveLength(2);
    for (const cue of cues) expect(cue.end - cue.start).toBeLessThanOrEqual(CUE.maxSeconds);
  });

  it("stretches a subtitle under 1 second, but never into the next one or past the end", () => {
    const cues = buildCues(
      [
        { start: 0, end: 0.3, text: "Yes." },
        { start: 0.6, end: 2, text: "Go on." },
        { start: 4.8, end: 4.9, text: "End." },
      ],
      5,
    );
    expect(cues.map((cue) => [cue.start, cue.end])).toEqual([
      [0, 0.6],
      [0.6, 2],
      [4.8, 5],
    ]);
  });

  it("returns nothing for segments with no words", () => {
    expect(buildCues([{ start: 0, end: 2, text: " " }], 2)).toEqual([]);
  });
});

describe("files to download", () => {
  const cues = [
    { start: 0, end: 2.5, text: "Four score and seven years ago" },
    { start: 2.5, end: 61.0004, text: "our fathers brought forth\non this continent" },
  ];

  it("writes times as SRT and WebVTT want them", () => {
    expect(srtTime(0)).toBe("00:00:00,000");
    expect(srtTime(3725.4567)).toBe("01:02:05,457");
    expect(vttTime(61.0004)).toBe("00:01:01.000");
    expect(vttTime(-1)).toBe("00:00:00.000");
  });

  it("writes SRT with numbered blocks and CRLF line ends", () => {
    expect(toSrt(cues)).toBe(
      "1\r\n00:00:00,000 --> 00:00:02,500\r\nFour score and seven years ago\r\n\r\n" +
        "2\r\n00:00:02,500 --> 00:01:01,000\r\nour fathers brought forth\r\non this continent\r\n",
    );
  });

  it("writes WebVTT with its header", () => {
    expect(toVtt(cues)).toBe(
      "WEBVTT\n\n00:00:00.000 --> 00:00:02.500\nFour score and seven years ago\n\n" +
        "00:00:02.500 --> 00:01:01.000\nour fathers brought forth\non this continent\n",
    );
  });

  it("writes the words only as text", () => {
    expect(toText(cues)).toBe(
      "Four score and seven years ago our fathers brought forth on this continent\n",
    );
    expect(toText([])).toBe("");
  });

  it("keeps what the visitor typed as text: no tags in WebVTT, no time line in SRT", () => {
    const typed = [{ start: 0, end: 1, text: "<b>A & B</b> --> C" }];
    expect(toVtt(typed)).toContain("&lt;b&gt;A &amp; B&lt;/b&gt; --&gt; C");
    expect(toSrt(typed)).toContain("<b>A & B</b> -> C");
    expect(toSrt(typed).match(/-->/g)).toHaveLength(1);
  });

  it("leaves out a line the visitor emptied, and numbers the rest again", () => {
    const edited = [
      { start: 0, end: 1, text: "One." },
      { start: 1, end: 2, text: "  \n " },
      { start: 2, end: 3, text: "Three." },
    ];
    expect(toSrt(edited)).toBe(
      "1\r\n00:00:00,000 --> 00:00:01,000\r\nOne.\r\n\r\n2\r\n00:00:02,000 --> 00:00:03,000\r\nThree.\r\n",
    );
  });

  it("names the files after the original", () => {
    expect(outputName("talk.mp4", "srt")).toBe("talk.srt");
    expect(outputName("talk.final.mov", "vtt")).toBe("talk.final.vtt");
    expect(outputName("talk.mp4", "txt")).toBe("talk-transcript.txt");
    expect(outputName(".mp4", "srt")).toBe("subtitles.srt");
  });

  it("shows a subtitle's times on the page in tenths of a second", () => {
    expect(formatCueTime(0)).toBe("0:00.0");
    expect(formatCueTime(61.26)).toBe("1:01.3");
    expect(formatCueTime(179.96)).toBe("3:00.0");
  });
});
