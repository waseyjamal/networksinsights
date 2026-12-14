import { describe, expect, it } from "vitest";
import { instantOf, isValidZone, MAX_CHARS, nextRuns, parse, SAMPLES } from "./logic";

const schedule = (text: string) => {
  const result = parse(text);
  if (!result.ok) throw new Error(result.error);
  if (result.reboot) throw new Error("reboot");
  return result.schedule;
};
const summary = (text: string) => schedule(text).summary;
const runs = (text: string, zone: string, now: string, count = 10) =>
  nextRuns(schedule(text), zone, Date.parse(now), count).map((run) => run.text);
const error = (text: string) => {
  const result = parse(text);
  return result.ok ? "" : result.error;
};

describe("plain English", () => {
  it.each([
    ["* * * * *", "Every minute."],
    ["*/15 * * * *", "Every 15 minutes."],
    ["5 * * * *", "At minute 5 of every hour."],
    ["0,30 * * * *", "At minutes 0 and 30 of every hour."],
    ["30 9 * * 1-5", "At 09:30, on Monday through Friday."],
    ["0 0 1 * *", "At 00:00, on day 1 of the month."],
    ["0 */6 * * *", "At 00:00, 06:00, 12:00 and 18:00."],
    ["0 */2 * * *", "At minute 0, every 2 hours."],
    ["*/10 9-17 * * *", "Every 10 minutes, between 09:00 and 17:59."],
    [
      "0 12 * JAN-MAR MON,WED,FRI",
      "At 12:00, on Monday, Wednesday and Friday, in January through March.",
    ],
    ["0 0 1,15 * *", "At 00:00, on day 1 and 15 of the month."],
    ["0 0 */2 * *", "At 00:00, every 2 days of the month from day 1."],
    ["0 0 * * 7", "At 00:00, on Sunday."],
    ["0 0 * * 1-7", "At 00:00."],
    ["0 9 1 * 1", "At 09:00, on day 1 of the month or on Monday."],
    ["0 0 1 */3 *", "At 00:00, on day 1 of the month, in January, April, July and October."],
  ])("%s", (text, expected) => {
    expect(summary(text)).toBe(expected);
  });

  it("explains each field", () => {
    expect(schedule("*/15 9-17 * * MON-FRI").fields.map((field) => field.means)).toEqual([
      "0, 15, 30 and 45",
      "9 through 17",
      "Every day of month",
      "Every month",
      "Monday through Friday",
    ]);
  });

  it("expands the shortcuts and knows @reboot", () => {
    expect(schedule("@weekly")).toMatchObject({
      expanded: "0 0 * * 0",
      summary: "At 00:00, on Sunday.",
    });
    expect(schedule("@HOURLY").summary).toBe("At minute 0 of every hour.");
    expect(parse("@reboot")).toEqual({ ok: true, reboot: true, macro: "@reboot" });
  });

  it("marks the either-day rule only when both day fields are set", () => {
    expect(schedule("0 9 1 * 1").eitherDay).toBe(true);
    expect(schedule("0 9 * * 1").eitherDay).toBe(false);
    expect(schedule("0 9 */2 * 1").eitherDay).toBe(false);
  });

  it("every sample reads", () => {
    for (const sample of SAMPLES) expect(parse(sample.text).ok).toBe(true);
  });
});

describe("next run times", () => {
  it("every 15 minutes, in UTC", () => {
    expect(runs("*/15 * * * *", "UTC", "2026-12-14T10:07:30Z", 3)).toEqual([
      "2026-12-14 10:15, Monday",
      "2026-12-14 10:30, Monday",
      "2026-12-14 10:45, Monday",
    ]);
  });

  it("weekdays only, over a weekend", () => {
    expect(runs("30 9 * * 1-5", "UTC", "2026-12-18T10:00:00Z", 2)).toEqual([
      "2026-12-21 09:30, Monday",
      "2026-12-22 09:30, Tuesday",
    ]);
  });

  it("a time exactly now is not next", () => {
    expect(runs("0 12 * * *", "UTC", "2026-12-14T12:00:00Z", 1)).toEqual([
      "2026-12-15 12:00, Tuesday",
    ]);
  });

  it("day 1 or a Monday when both are set", () => {
    expect(runs("0 9 1 * 1", "UTC", "2026-11-28T00:00:00Z", 3)).toEqual([
      "2026-11-30 09:00, Monday",
      "2026-12-01 09:00, Tuesday",
      "2026-12-07 09:00, Monday",
    ]);
  });

  it("both must match when one day field starts with *", () => {
    expect(runs("0 9 */2 * 1", "UTC", "2026-12-01T00:00:00Z", 2)).toEqual([
      "2026-12-07 09:00, Monday",
      "2026-12-21 09:00, Monday",
    ]);
  });

  it("29 February is found in 2028, and 30 February never", () => {
    expect(runs("0 0 29 2 *", "UTC", "2026-12-14T00:00:00Z", 1)).toEqual([
      "2028-02-29 00:00, Tuesday",
    ]);
    expect(runs("0 0 30 2 *", "UTC", "2026-12-14T00:00:00Z")).toEqual([]);
  });

  it("in another zone, at its own clock", () => {
    const [first] = nextRuns(
      schedule("30 9 * * *"),
      "Asia/Kolkata",
      Date.parse("2026-12-14T00:00:00Z"),
      1,
    );
    expect(first?.text).toBe("2026-12-14 09:30, Monday");
    expect(new Date(first?.instant ?? 0).toISOString()).toBe("2026-12-14T04:00:00.000Z");
  });

  it("skips a time the clock jumps over, and lists a repeated one once", () => {
    // New York moves its clocks forward at 02:00 on 8 March 2026 and back at 02:00 on 1 November.
    expect(runs("30 2 * * *", "America/New_York", "2026-03-07T12:00:00Z", 2)).toEqual([
      "2026-03-09 02:30, Monday",
      "2026-03-10 02:30, Tuesday",
    ]);
    const back = nextRuns(
      schedule("30 1 * * *"),
      "America/New_York",
      Date.parse("2026-10-31T12:00:00Z"),
      2,
    );
    expect(back.map((run) => new Date(run.instant).toISOString())).toEqual([
      "2026-11-01T05:30:00.000Z",
      "2026-11-02T06:30:00.000Z",
    ]);
  });

  it("instantOf gives null in the gap and the earlier instant in the overlap", () => {
    expect(instantOf(Date.UTC(2026, 2, 8, 2, 30), "America/New_York")).toBeNull();
    expect(instantOf(Date.UTC(2026, 10, 1, 1, 30), "America/New_York")).toBe(
      Date.parse("2026-11-01T05:30:00Z"),
    );
  });

  it("knows valid zones", () => {
    expect(isValidZone("Europe/London")).toBe(true);
    expect(isValidZone("Mars/Base")).toBe(false);
  });
});

describe("refusals, each with the reason", () => {
  it.each([
    ["", "Type a cron expression, such as */15 * * * *."],
    [
      "0 0 * * * *",
      "A cron expression has 5 fields (minute, hour, day of month, month, day of week); this one has 6. Six or seven fields, with seconds or a year, are the Quartz and Spring format, which this tool does not read.",
    ],
    [
      "0 0 *",
      "A cron expression has 5 fields (minute, hour, day of month, month, day of week); this one has 3.",
    ],
    ["60 * * * *", `Minute "60": 60 is out of range; this field takes 0 to 59.`],
    [
      "5-1 * * * *",
      `Minute "5-1": the range 5-1 runs backwards; cron needs the smaller value first.`,
    ],
    [
      "5/15 * * * *",
      `Minute "5/15": "5/15" is not standard cron. Write a range before the step, such as 5-59/15.`,
    ],
    ["*/0 * * * *", `Minute "*/0": the step after / must be a whole number of 1 or more.`],
    ["0 0 ? * *", `Day of month "?": ? L W and # are Quartz extensions, not standard cron.`],
    ["0 0 L * *", `Day of month "L": ? L W and # are Quartz extensions, not standard cron.`],
    ["0 0 * * 5#3", `Day of week "5#3": ? L W and # are Quartz extensions, not standard cron.`],
    ["0 0 * FOO *", `Month "FOO": "FOO" is not a number or a three-letter name such as FEB.`],
    ["0 0 1,,2 * *", `Day of month "1,,2": there is an empty item between commas.`],
    ["0 0 0 * *", `Day of month "0": 0 is out of range; this field takes 1 to 31.`],
    [
      "@sometimes",
      `"@sometimes" is not a shortcut cron knows. It knows @yearly, @annually, @monthly, @weekly, @daily, @midnight, @hourly and @reboot.`,
    ],
  ])("%j", (text, expected) => {
    expect(error(text)).toBe(expected);
  });

  it("refuses text over the limit", () => {
    expect(error("1,".repeat(MAX_CHARS))).toContain("longer than");
  });

  it("reads names in any case and WED and JUL, which hold W and L", () => {
    expect(schedule("0 0 * jul wed").fields.map((field) => field.values)).toEqual([
      [0],
      [0],
      schedule("* * * * *").fields[2]?.values,
      [7],
      [3],
    ]);
  });
});
