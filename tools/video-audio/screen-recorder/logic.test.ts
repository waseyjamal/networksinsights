import { describe, expect, it } from "vitest";
import {
  bytesPerMinute,
  displayProblem,
  formatClock,
  formatSize,
  LIMITS,
  MESSAGES,
  outputName,
  qualityLabel,
  RECORDER_TYPES,
  recordableContainers,
  recordedMs,
  recorderType,
} from "./logic";

const only =
  (...types: string[]) =>
  (type: string) =>
    types.includes(type);

describe("which formats to offer", () => {
  const chrome = only(
    "video/mp4;codecs=avc1,mp4a.40.2",
    "video/mp4;codecs=avc1",
    "video/webm;codecs=vp9,opus",
    "video/webm;codecs=vp9",
  );
  const firefox = only("video/webm;codecs=vp8,opus", "video/webm;codecs=vp8", "video/webm");

  it("picks H.264 with AAC in MP4 first, as Chrome and Safari record it", () => {
    expect(recorderType("mp4", chrome, true)).toBe("video/mp4;codecs=avc1,mp4a.40.2");
    expect(recorderType("webm", chrome, true)).toBe("video/webm;codecs=vp9,opus");
    expect(recordableContainers(chrome)).toEqual(["mp4", "webm"]);
  });

  it("names no sound codec for a recording without sound", () => {
    expect(recorderType("mp4", chrome, false)).toBe("video/mp4;codecs=avc1");
    expect(recorderType("webm", firefox, false)).toBe("video/webm;codecs=vp8");
    for (const container of ["mp4", "webm"] as const) {
      for (const type of RECORDER_TYPES[container].silent) {
        expect(type).not.toMatch(/opus|mp4a/);
      }
    }
  });

  it("offers only WebM where the browser records only WebM, as Firefox does", () => {
    expect(recordableContainers(firefox)).toEqual(["webm"]);
    expect(recorderType("webm", firefox, true)).toBe("video/webm;codecs=vp8,opus");
    expect(recorderType("mp4", firefox, true)).toBe(null);
  });

  it("falls back to a bare type, and offers nothing where nothing records", () => {
    expect(recorderType("mp4", only("video/mp4"), true)).toBe("video/mp4");
    expect(recorderType("mp4", only("video/mp4"), false)).toBe("video/mp4");
    expect(recordableContainers(() => false)).toEqual([]);
  });
});

describe("quality and size", () => {
  it("says about how much a minute takes, sound included", () => {
    expect(bytesPerMinute("standard", false)).toBe(18_750_000);
    expect(bytesPerMinute("standard", true)).toBe(19_710_000);
    expect(qualityLabel("standard", true)).toBe("Standard, about 20 MB a minute");
    expect(qualityLabel("small", false)).toBe("Smaller file, about 8 MB a minute");
    expect(qualityLabel("high", true)).toBe("Sharper, about 38 MB a minute");
  });

  it("formats sizes and the clock", () => {
    expect(formatSize(0)).toBe("0 KB");
    expect(formatSize(950_000)).toBe("950 KB");
    expect(formatSize(19_400_000)).toBe("19 MB");
    expect(formatSize(1_234_000_000)).toBe("1.2 GB");
    expect(formatClock(0)).toBe("0:00");
    expect(formatClock(245.9)).toBe("4:05");
    expect(formatClock(3729)).toBe("1:02:09");
    expect(formatClock(LIMITS.maxSeconds)).toBe("1:00:00");
  });
});

describe("the recording clock", () => {
  it("leaves out the paused stretches", () => {
    const spans = [
      { start: 0, end: 10_000 },
      { start: 25_000, end: null },
    ];
    expect(recordedMs(spans, 30_000)).toBe(15_000);
    expect(recordedMs([], 5000)).toBe(0);
  });
});

describe("what went wrong", () => {
  it("treats a closed picker as nothing shared, and a blocked one as blocked", () => {
    expect(displayProblem("NotAllowedError")).toBe("notShared");
    expect(displayProblem("AbortError")).toBe("notShared");
    expect(displayProblem("SecurityError")).toBe("blocked");
    expect(displayProblem("NotReadableError")).toBe("failed");
    expect(MESSAGES.notSupported).toContain("phone and tablet browsers do not offer it");
  });
});

describe("the file name", () => {
  it("is named by the visitor's local date and time, with the format's extension", () => {
    const date = new Date(2026, 11, 12, 14, 30, 5);
    expect(outputName(date, "mp4")).toBe("screen-recording-2026-12-12-143005.mp4");
    expect(outputName(date, "webm")).toBe("screen-recording-2026-12-12-143005.webm");
  });
});
