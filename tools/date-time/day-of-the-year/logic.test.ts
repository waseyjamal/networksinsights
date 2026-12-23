import { describe, expect, it } from "vitest";
import {
  dateOfDay,
  dayOfYear,
  facts,
  isoDate,
  isoWeek,
  julianCode,
  longDate,
  ordinalDate,
  parseDate,
  parseYear,
  readDay,
  weekText,
  yearCsv,
  yearPassed,
  yearTable,
} from "./logic";

const date = (text: string) => {
  const parsed = parseDate(text);
  if (!parsed) throw new Error(text);
  return parsed;
};

describe("facts", () => {
  it("describes 23 December 2026", () => {
    const f = facts(date("2026-12-23"));
    expect(f).toMatchObject({
      day: 357,
      daysInYear: 365,
      left: 8,
      weekday: "Wednesday",
      quarter: 4,
    });
    expect([
      yearPassed(f),
      weekText(f.week),
      ordinalDate(f),
      julianCode(f),
      longDate(f.date),
    ]).toEqual(["97.8%", "2026-W52", "2026-357", "26357", "23 December 2026"]);
  });

  it("moves March on by a day in a leap year", () => {
    expect(dayOfYear(date("2027-03-01"))).toBe(60);
    expect(dayOfYear(date("2028-03-01"))).toBe(61);
    expect(facts(date("2028-12-31"))).toMatchObject({ day: 366, left: 0 });
    expect(dayOfYear(date("1900-12-31"))).toBe(365);
    expect(dayOfYear(date("2000-12-31"))).toBe(366);
  });

  it("pads the codes of early years and days", () => {
    const f = facts(date("0005-01-02"));
    expect([ordinalDate(f), julianCode(f)]).toEqual(["0005-002", "05002"]);
  });
});

describe("isoWeek", () => {
  it("gives the examples of the ISO 8601 week calendar", () => {
    const examples = {
      "2005-01-01": "2004-W53",
      "2005-01-02": "2004-W53",
      "2005-12-31": "2005-W52",
      "2006-01-01": "2005-W52",
      "2007-01-01": "2007-W01",
      "2007-12-31": "2008-W01",
      "2008-12-29": "2009-W01",
      "2009-12-31": "2009-W53",
      "2010-01-03": "2009-W53",
    };
    for (const [day, week] of Object.entries(examples))
      expect(`${day} ${weekText(isoWeek(date(day)))}`).toBe(`${day} ${week}`);
  });

  it("agrees with the platform calendar on every day of the 400-year cycle's edges", () => {
    const names = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
    const wrong: string[] = [];
    for (const year of [1, 4, 100, 400, 1583, 1900, 2000, 2020, 2026, 2028, 9999]) {
      const clock = new Date(0);
      clock.setUTCFullYear(year, 0, 1);
      for (let day = 1; clock.getUTCFullYear() === year; day += 1) {
        const ymd = { y: year, m: clock.getUTCMonth() + 1, d: clock.getUTCDate() };
        const f = facts(ymd);
        // The Thursday of the same week names the year and the week.
        const thursday = new Date(clock);
        thursday.setUTCDate(thursday.getUTCDate() + 4 - (clock.getUTCDay() || 7));
        const start = new Date(0);
        start.setUTCFullYear(thursday.getUTCFullYear(), 0, 1);
        const week = Math.floor((thursday.getTime() - start.getTime()) / 604_800_000) + 1;
        const back = dateOfDay(year, day);
        if (
          f.day !== day ||
          f.weekday !== names[clock.getUTCDay()] ||
          f.week.year !== thursday.getUTCFullYear() ||
          f.week.week !== week ||
          !back ||
          isoDate(back) !== isoDate(ymd)
        )
          wrong.push(isoDate(ymd));
        clock.setUTCDate(clock.getUTCDate() + 1);
      }
    }
    expect(wrong).toEqual([]);
  });
});

describe("day number to date", () => {
  const read = (year: number, text: string) => {
    const result = readDay(year, text);
    return result.ok ? isoDate(result.facts.date) : result.error;
  };

  it("finds the date or says why there is none", () => {
    expect(read(2026, "100")).toBe("2026-04-10");
    expect(read(2028, "100")).toBe("2028-04-09");
    expect(read(2028, "366")).toBe("2028-12-31");
    expect(read(2026, "366")).toBe("2026 is not a leap year, so its last day is 365.");
    for (const text of ["", "0", "367", "1.5", "-1"])
      expect(read(2028, text)).toBe("Enter a whole number from 1 to 366.");
  });

  it("refuses what is not a date or a year", () => {
    for (const text of ["2026-02-29", "2026-13-01", "0000-01-01", "2026-1-1", ""])
      expect(parseDate(text)).toBeNull();
    expect(["1", "9999", "0", "10000", "20a"].map(parseYear)).toEqual([1, 9999, null, null, null]);
  });
});

describe("the year table and file", () => {
  it("lays the year out by month", () => {
    const table = yearTable(2028);
    expect(table[0]?.slice(0, 4)).toEqual(["1", "1", "32", "61"]);
    expect(table[28]?.[2]).toBe("60");
    expect(yearTable(2026)[28]?.[2]).toBe("");
    expect(table[30]?.[12]).toBe("366");
    expect(table.flatMap((row) => row.slice(1)).filter((cell) => cell !== "")).toHaveLength(366);
  });

  it("writes one CSV line per day", () => {
    const lines = yearCsv(2026).trimEnd().split("\r\n");
    expect(lines).toHaveLength(366);
    expect(lines[1]).toBe("2026-01-01,Thursday,1,364,2026-W01,2026-001");
    expect(lines.at(-1)).toBe("2026-12-31,Thursday,365,0,2026-W53,2026-365");
  });
});
