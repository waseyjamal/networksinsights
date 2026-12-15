import { describe, expect, it } from "vitest";
import {
  addPeak,
  CLIP_LEVEL,
  channelsText,
  clipName,
  clockText,
  constraintsFor,
  decibels,
  decibelText,
  FLOOR_DB,
  guideFor,
  guideReady,
  latencyText,
  levels,
  loudest,
  MESSAGES,
  meterPercent,
  microphoneName,
  onOffText,
  PEAK_WINDOW_MS,
  problemOf,
  QUIET_DB,
  RECORDER_TYPES,
  recorderFormat,
  sampleRateText,
  waveColumns,
} from "./logic";

const ALL_ON = { echoCancellation: true, noiseSuppression: true, autoGainControl: true };

describe("problemOf", () => {
  it("maps every getUserMedia error to a message the page has", () => {
    expect(problemOf("NotAllowedError")).toBe("denied");
    expect(problemOf("SecurityError")).toBe("denied");
    expect(problemOf("NotFoundError")).toBe("notFound");
    expect(problemOf("OverconstrainedError")).toBe("notFound");
    expect(problemOf("NotReadableError")).toBe("busy");
    expect(problemOf("AbortError")).toBe("busy");
    expect(problemOf("TypeError")).toBe("failed");
    expect(problemOf("")).toBe("failed");
    for (const name of ["NotAllowedError", "NotFoundError", "NotReadableError", "x"]) {
      expect(MESSAGES[problemOf(name)].length).toBeGreaterThan(20);
    }
  });
});

describe("constraintsFor", () => {
  it("asks for sound only, with the processing chosen", () => {
    expect(constraintsFor(ALL_ON, "")).toEqual({ video: false, audio: ALL_ON });
    const off = { echoCancellation: false, noiseSuppression: false, autoGainControl: false };
    expect(constraintsFor(off, "").audio).toEqual(off);
  });

  it("names the chosen microphone exactly, and none when the default is wanted", () => {
    expect(constraintsFor(ALL_ON, "mic-2").audio).toMatchObject({ deviceId: { exact: "mic-2" } });
    expect(constraintsFor(ALL_ON, "").audio).not.toHaveProperty("deviceId");
  });
});

describe("levels", () => {
  it("finds the peak and the root mean square", () => {
    expect(levels([0, 0.5, -1, 0.5])).toEqual({ peak: 1, rms: Math.sqrt(1.5 / 4) });
    const square = levels([0.25, -0.25, 0.25, -0.25]);
    expect(square.peak).toBe(0.25);
    expect(square.rms).toBeCloseTo(0.25, 12);
  });

  it("is zero for silence and for no samples, and never above full scale", () => {
    expect(levels(new Float32Array(128))).toEqual({ peak: 0, rms: 0 });
    expect(levels([])).toEqual({ peak: 0, rms: 0 });
    expect(levels([1.4, -2]).peak).toBe(1);
  });

  it("measures a full-scale sine at about -3 dB RMS", () => {
    const sine = Array.from({ length: 4800 }, (_, index) => Math.sin((2 * Math.PI * index) / 48));
    const { peak, rms } = levels(sine);
    expect(peak).toBeCloseTo(1, 6);
    expect(decibels(rms)).toBeCloseTo(-3.01, 2);
  });
});

describe("decibels and the meter", () => {
  it("is 0 dB at full scale, -6 dB at half, and -Infinity at nothing", () => {
    expect(decibels(1)).toBe(0);
    expect(decibels(0.5)).toBeCloseTo(-6.02, 2);
    expect(decibels(0)).toBe(Number.NEGATIVE_INFINITY);
  });

  it("writes a level, and calls anything under the floor silent", () => {
    expect(decibelText(-12.345)).toBe("-12.3 dBFS");
    expect(decibelText(-0.04)).toBe("0.0 dBFS");
    expect(decibelText(0)).toBe("0.0 dBFS");
    expect(decibelText(FLOOR_DB)).toBe("-60.0 dBFS");
    expect(decibelText(FLOOR_DB - 0.1)).toBe("Silent");
    expect(decibelText(Number.NEGATIVE_INFINITY)).toBe("Silent");
    expect(decibelText(Number.NaN)).toBe("Silent");
  });

  it("puts the floor at 0, full scale at 100, and -30 dB halfway", () => {
    expect(meterPercent(Number.NEGATIVE_INFINITY)).toBe(0);
    expect(meterPercent(FLOOR_DB)).toBe(0);
    expect(meterPercent(-30)).toBe(50);
    expect(meterPercent(0)).toBe(100);
    expect(meterPercent(3)).toBe(100);
  });
});

describe("the peak window and the guide", () => {
  it("keeps three seconds of readings and finds the loudest", () => {
    let samples = addPeak([], { time: 0, peak: 0.9 });
    samples = addPeak(samples, { time: 1000, peak: 0.2 });
    expect(loudest(samples)).toBe(0.9);
    samples = addPeak(samples, { time: PEAK_WINDOW_MS + 1, peak: 0.1 });
    expect(samples.map((one) => one.time)).toEqual([1000, PEAK_WINDOW_MS + 1]);
    expect(loudest(samples)).toBe(0.2);
    expect(loudest([])).toBe(0);
  });

  it("waits for a second of readings, except for a clipped sound", () => {
    expect(guideReady([])).toBe(false);
    expect(
      guideReady([
        { time: 0, peak: 0 },
        { time: 999, peak: 0 },
      ]),
    ).toBe(false);
    expect(
      guideReady([
        { time: 0, peak: 0 },
        { time: 1000, peak: 0 },
      ]),
    ).toBe(true);
    expect(guideReady([{ time: 0, peak: CLIP_LEVEL }])).toBe(true);
  });

  it("calls a level silent, very quiet, clear or too loud", () => {
    expect(guideFor(0)).toBe("silent");
    expect(guideFor(10 ** (FLOOR_DB / 20) / 2)).toBe("silent");
    expect(guideFor(10 ** ((QUIET_DB - 1) / 20))).toBe("quiet");
    expect(guideFor(10 ** (QUIET_DB / 20))).toBe("good");
    expect(guideFor(0.5)).toBe("good");
    expect(guideFor(CLIP_LEVEL)).toBe("loud");
    expect(guideFor(1)).toBe("loud");
  });
});

describe("waveColumns", () => {
  it("keeps the lowest and highest sample of each column", () => {
    expect(waveColumns([0, 1, -1, 0.5, 0.2, -0.3], 3)).toEqual([
      [0, 1],
      [-1, 0.5],
      [-0.3, 0.2],
    ]);
  });

  it("never loses a single-sample peak, however few the columns", () => {
    const samples = new Float32Array(2048);
    samples[1337] = 0.8;
    const columns = waveColumns(samples, 7);
    expect(columns).toHaveLength(7);
    expect(Math.max(...columns.map(([, high]) => high))).toBeCloseTo(0.8, 6);
  });

  it("gives one column per sample when there are more columns than samples", () => {
    expect(waveColumns([0.1, -0.2], 4)).toHaveLength(4);
    expect(waveColumns([], 10)).toEqual([]);
    expect(waveColumns([0.5], 0)).toEqual([]);
  });
});

describe("facts in words", () => {
  it("writes the sample rate, channels, processing and delay, or nothing when not reported", () => {
    expect(sampleRateText(48000)).toBe("48 kHz");
    expect(sampleRateText(44100)).toBe("44.1 kHz");
    expect(sampleRateText(undefined)).toBe("");
    expect(sampleRateText(0)).toBe("");
    expect(channelsText(1)).toBe("Mono");
    expect(channelsText(2)).toBe("Stereo");
    expect(channelsText(4)).toBe("4 channels");
    expect(channelsText(undefined)).toBe("");
    expect(onOffText(true)).toBe("On");
    expect(onOffText(false)).toBe("Off");
    expect(onOffText(undefined)).toBe("Not reported");
    expect(latencyText(0.01)).toBe("10 ms");
    expect(latencyText(0)).toBe("");
    expect(latencyText(undefined)).toBe("");
  });

  it("names a microphone, or numbers it when the browser gives no name", () => {
    expect(microphoneName("USB Microphone ", 0)).toBe("USB Microphone");
    expect(microphoneName("", 1)).toBe("Microphone 2");
  });
});

describe("recorderFormat", () => {
  it("prefers Opus in WebM, then AAC in MP4 saved as M4A", () => {
    expect(recorderFormat(() => true)).toEqual({
      recorderType: "audio/webm;codecs=opus",
      extension: "webm",
      mime: "audio/webm",
    });
    const safari = (type: string) => type.startsWith("audio/mp4");
    expect(recorderFormat(safari)).toEqual({
      recorderType: "audio/mp4;codecs=mp4a.40.2",
      extension: "m4a",
      mime: "audio/mp4",
    });
    expect(recorderFormat(() => false)).toBeNull();
    expect(RECORDER_TYPES.every((type) => type.startsWith("audio/"))).toBe(true);
  });
});

describe("clock and file name", () => {
  it("writes minutes and seconds", () => {
    expect(clockText(0)).toBe("0:00");
    expect(clockText(7.9)).toBe("0:07");
    expect(clockText(30)).toBe("0:30");
    expect(clockText(75)).toBe("1:15");
    expect(clockText(-1)).toBe("0:00");
  });

  it("names the clip from the local time", () => {
    expect(clipName(new Date(2026, 11, 5, 9, 3, 7), "webm")).toBe(
      "microphone-test-2026-12-05-090307.webm",
    );
    expect(clipName(new Date(2026, 0, 1, 0, 0, 0), "m4a")).toBe(
      "microphone-test-2026-01-01-000000.m4a",
    );
  });
});
