import { describe, expect, it } from "vitest";
import {
  averageLap,
  elapsed,
  freshWatch,
  lap,
  lapRows,
  lapsText,
  loadWatch,
  MAX_LAPS,
  MAX_MS,
  saveWatch,
  startStop,
  watchText,
} from "./logic";

const T0 = 1_800_000_000_000;

describe("watchText", () => {
  it("shows hundredths, cut and never rounded up", () => {
    expect(watchText(0)).toBe("0:00.00");
    expect(watchText(7259)).toBe("0:07.25");
    expect(watchText(59_999)).toBe("0:59.99");
    expect(watchText(725_000)).toBe("12:05.00");
    expect(watchText(3_723_450)).toBe("1:02:03.45");
    expect(watchText(MAX_MS)).toBe("99:59:59.99");
  });
});

describe("the stopwatch", () => {
  it("counts from the clock, over stops and starts", () => {
    let watch = startStop(freshWatch(), T0);
    expect(elapsed(watch, T0 + 12_345)).toBe(12_340);
    watch = startStop(watch, T0 + 10_000);
    expect(elapsed(watch, T0 + 99_000)).toBe(10_000);
    watch = startStop(watch, T0 + 100_000);
    expect(elapsed(watch, T0 + 105_000)).toBe(15_000);
  });

  it("never goes below zero or past its last digit", () => {
    const watch = startStop(freshWatch(), T0);
    expect(elapsed(watch, T0 - 5000)).toBe(0);
    expect(elapsed(watch, T0 + 1e12)).toBe(MAX_MS);
  });

  it("takes laps only while running, up to the limit", () => {
    expect(lap(freshWatch(), T0).laps).toEqual([]);
    const running = startStop(freshWatch(), T0);
    expect(lap(lap(running, T0 + 1000), T0 + 2500).laps).toEqual([1000, 2500]);
    const full = { ...running, laps: Array.from({ length: MAX_LAPS }, (_, i) => i * 10) };
    expect(lap(full, T0 + 99_999)).toBe(full);
  });
});

describe("laps", () => {
  it("add up to the total, with the fastest and the slowest marked", () => {
    const rows = lapRows([30_120, 58_990, 91_000]);
    expect(rows.map((row) => [row.ms, row.mark])).toEqual([
      [30_120, ""],
      [28_870, "fastest"],
      [32_010, "slowest"],
    ]);
    expect(rows.reduce((sum, row) => sum + row.ms, 0)).toBe(91_000);
    expect(averageLap([30_120, 58_990, 91_000])).toBe(30_330);
  });

  it("mark nothing when there is one lap or all are equal, and every tie otherwise", () => {
    expect(lapRows([5000])[0]?.mark).toBe("");
    expect(lapRows([1000, 2000]).map((row) => row.mark)).toEqual(["", ""]);
    expect(lapRows([1000, 2000, 5000]).map((row) => row.mark)).toEqual([
      "fastest",
      "fastest",
      "slowest",
    ]);
    expect(averageLap([])).toBeNull();
  });
});

describe("lapsText", () => {
  it("has a header, both forms of the time, and what came after the last lap", () => {
    const watch = { startedAt: null, before: 75_500, laps: [30_000, 62_250] };
    expect(lapsText(watch, T0, ",").split("\r\n")).toEqual([
      "Lap,Lap time,Total time,Lap seconds,Total seconds",
      "1,0:30.00,0:30.00,30.00,30.00",
      "2,0:32.25,1:02.25,32.25,62.25",
      "3,0:13.25,1:15.50,13.25,75.50",
    ]);
    expect(lapsText(watch, T0, "\t")).toContain("2\t0:32.25");
  });

  it("leaves the lap still being run out", () => {
    const watch = { startedAt: T0, before: 0, laps: [1000] };
    expect(lapsText(watch, T0 + 5000, ",").split("\r\n")).toHaveLength(2);
  });
});

describe("what is kept", () => {
  it("comes back, running or stopped", () => {
    const watch = { startedAt: T0, before: 1230, laps: [500, 900] };
    expect(loadWatch(saveWatch(watch))).toEqual(watch);
    expect(loadWatch(saveWatch(freshWatch()))).toEqual(freshWatch());
  });

  it("starts fresh from anything damaged", () => {
    for (const text of [
      null,
      "",
      "null",
      '{"version":2}',
      '{"version":1,"startedAt":"x","before":0,"laps":[]}',
      '{"version":1,"startedAt":null,"before":-1,"laps":[]}',
      '{"version":1,"startedAt":null,"before":0,"laps":[5,3]}',
      '{"version":1,"startedAt":null,"before":0,"laps":["5"]}',
    ]) {
      expect(loadWatch(text), String(text)).toEqual(freshWatch());
    }
  });
});
