import { describe, expect, it } from "vitest";
import {
  clockText,
  decimalHours,
  inHours,
  inMinutes,
  inSeconds,
  minutesText,
  payFor,
  readDuration,
  readRate,
  type Shift,
  sumLines,
  unitsText,
  weekCsv,
  worked,
} from "./logic";

const S = 1000;
const M = 60 * S;
const H = 60 * M;

describe("readDuration", () => {
  it("reads clocks and units", () => {
    const cases: [string, number][] = [
      ["1:30", 90 * M],
      ["2:05:10", 2 * H + 5 * M + 10 * S],
      ["0:00:01.5", 1500],
      ["100:00", 100 * H],
      ["1h 30m", 90 * M],
      ["1h30m", 90 * M],
      ["1.5 hours", 90 * M],
      ["2 days, 3 hrs 4 mins 5 secs", 51 * H + 4 * M + 5 * S],
      ["45 MIN", 45 * M],
      [".5h", 30 * M],
    ];
    for (const [text, ms] of cases) expect([text, readDuration(text, "hm")]).toEqual([text, ms]);
    expect(readDuration("1:30", "ms")).toBe(90 * S);
    expect(readDuration("1:30:00", "ms")).toBe(90 * M);
  });

  it("refuses what is not a duration", () => {
    for (const text of ["", "90", "1:60", "1:2:3:4", "5 weeks", "h", "1h 30", "x1h", "100001d"])
      expect([text, readDuration(text, "hm")]).toEqual([text, null]);
  });
});

describe("sumLines", () => {
  it("adds and takes away", () => {
    expect(sumLines("1:45\n\n+ 2h 30m\n- 0:20", "hm")).toEqual({
      ok: true,
      ms: 3 * H + 55 * M,
      count: 3,
    });
    expect(sumLines("0:10\n\u22121:00", "hm")).toMatchObject({ ms: -50 * M });
    expect(sumLines("", "hm")).toMatchObject({ ms: 0, count: 0 });
  });

  it("names the wrong line", () => {
    expect(sumLines("1:00\nabc", "hm")).toEqual({
      ok: false,
      error: "Line 2, “abc”, is not a duration. Write 1:30 or 1h 30m.",
    });
    expect(sumLines("1:00\n".repeat(501), "hm").ok).toBe(false);
  });

  it("has no drift over many small parts", () => {
    expect(sumLines(Array(300).fill("0.1s").join("\n"), "hm")).toMatchObject({ ms: 30 * S });
  });
});

describe("writing", () => {
  it("shows a total in every form", () => {
    const ms = 26 * H + 5 * M + 10 * S;
    expect([unitsText(ms), clockText(ms), inHours(ms), inMinutes(ms), inSeconds(ms)]).toEqual([
      "1 d 2 h 5 min 10 s",
      "26:05:10",
      "26.0861",
      "1565.167",
      "93910",
    ]);
    expect([unitsText(-50 * M), clockText(-50 * M), unitsText(0)]).toEqual([
      "-50 min",
      "-0:50:00",
      "0 s",
    ]);
    expect([unitsText(1500), clockText(1500)]).toEqual(["1.5 s", "0:00:01.500"]);
  });
});

describe("worked", () => {
  const shift = (start: string, end: string, rest = ""): Shift => ({ start, end, rest });

  it("takes the break off and carries over midnight", () => {
    expect(worked(shift("09:00", "17:30", "45"))).toEqual({
      minutes: 465,
      overnight: false,
      error: null,
    });
    expect(worked(shift("22:00", "06:00", "30"))).toMatchObject({ minutes: 450, overnight: true });
    expect(worked(shift("00:00", "23:59"))).toMatchObject({ minutes: 1439 });
    expect(worked(shift("", "", "30"))).toMatchObject({ minutes: 0, error: null });
  });

  it("says what is missing or impossible", () => {
    expect(worked(shift("09:00", "")).error).toBe("Enter the end time.");
    expect(worked(shift("", "09:00")).error).toBe("Enter the start time.");
    expect(worked(shift("09:00", "09:00")).error).toBe("Start and end are the same.");
    expect(worked(shift("09:00", "10:00", "60")).error).toBe("The break is as long as the shift.");
    expect(worked(shift("09:00", "10:00", "1.5")).error).toBe("Enter the break in minutes.");
  });

  it("pays for exact minutes", () => {
    expect([minutesText(465), decimalHours(465), payFor(465, 18.5)]).toEqual([
      "7:45",
      "7.75",
      "143.38",
    ]);
    // 7:40 is 7.67 hours on paper, but 20 an hour pays 153.33, not 153.40.
    expect(payFor(460, 20)).toBe("153.33");
    expect(readRate("")).toBeNull();
    expect(readRate("20.50")).toBe(20.5);
    expect(readRate("-1")).toBeNaN();
  });

  it("writes the week as CSV", () => {
    const lines = weekCsv([shift("09:00", "17:30", "45"), shift("", "")]).split("\r\n");
    expect(lines).toEqual([
      "Day,Start,End,Break (minutes),Worked,Decimal hours",
      "Monday,09:00,17:30,45,7:45,7.75",
      "Tuesday,,,0,0:00,0.00",
      "Total,,,,7:45,7.75",
      "",
    ]);
  });
});
