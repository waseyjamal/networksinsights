import { describe, expect, it } from "vitest";
import {
  dateToSerial,
  type FormatOptions,
  formatCode,
  formatNumber,
  formatText,
  generalNumber,
  isDateFormat,
  type Region,
  roundTo,
  serialToParts,
} from "./number-format";

const show = (value: number, code: string, region: Region = "us", more?: Partial<FormatOptions>) =>
  formatNumber(value, code, { region, date1904: false, ...more }).text;

describe("numbers", () => {
  it("shows General as Excel does: up to 11 characters, then scientific", () => {
    expect(
      [0, 12, -3.5, 0.1, 1 / 3, 1234567.891, 12345678901, 123456789012, 1e-10].map(generalNumber),
    ).toEqual([
      "0",
      "12",
      "-3.5",
      "0.1",
      "0.333333333",
      "1234567.891",
      "12345678901",
      "1.23457E+11",
      "1E-10",
    ]);
  });

  it("rounds half away from zero, on the decimal digits and not on the binary ones", () => {
    expect([roundTo(1.005, 2), roundTo(2.5, 0), roundTo(0.285, 2), roundTo(99.995, 2)]).toEqual([
      "1.01",
      "3",
      "0.29",
      "100.00",
    ]);
    expect(roundTo(5, 2)).toBe("5.00");
  });

  it("fills digit places, groups thousands and scales by trailing commas", () => {
    expect(show(1234567.891, "#,##0.00")).toBe("1,234,567.89");
    expect(show(5, "000")).toBe("005");
    expect(show(0, "#,##0")).toBe("0");
    expect(show(0, "#")).toBe("");
    expect(show(0.5, "0.0#")).toBe("0.5");
    expect(show(1500000, '0.0,,"M"')).toBe("1.5M");
    expect(show(5551234567, "(000) 000-0000")).toBe("(555) 123-4567");
    expect(show(-1234.5, "#,##0.00")).toBe("-1,234.50");
  });

  it("groups 12,34,567 for India: by the code, the currency's tag or the region", () => {
    expect(show(1234567, "#,##,##0")).toBe("12,34,567");
    expect(show(12345678.9, "[$₹-4009] #,##0.00")).toBe("₹ 1,23,45,678.90");
    expect(show(1234567, "#,##0", "in")).toBe("12,34,567");
    expect(show(1234567, "#,##0", "other")).toBe("1,234,567");
    // The conditional format people paste to get lakhs and crores on any computer.
    const lakh = "[>=10000000]##\\,##\\,##\\,##0;[>=100000]##\\,##\\,##0;##,##0";
    expect([12345678, 123456, 1234].map((value) => show(value, lakh))).toEqual([
      "1,23,45,678",
      "1,23,456",
      "1,234",
    ]);
  });

  it("uses the section for the sign, with its colour", () => {
    const code = '#,##0.00;[Red](#,##0.00);"nil"';
    expect(show(5, code)).toBe("5.00");
    expect(formatNumber(-5, code, { region: "us", date1904: false })).toEqual({
      text: "(5.00)",
      color: "FF0000",
    });
    expect(show(0, code)).toBe("nil");
    expect(show(-1234, formatCode(44, new Map())).trim()).toBe("$(1,234.00)");
    expect(show(0, formatCode(43, new Map())).trim()).toBe("-");
  });

  it("shows percent, scientific and fractions", () => {
    expect(show(0.256, "0%")).toBe("26%");
    expect(show(0.256, "0.0%")).toBe("25.6%");
    expect(show(12345, "0.00E+00")).toBe("1.23E+04");
    expect(show(0.00012, "0.00E+00")).toBe("1.20E-04");
    expect(show(12345, "##0.0E+0")).toBe("12.3E+3");
    expect(show(9.999, "0.0E+0")).toBe("1.0E+1");
    expect(show(2.5, "# ?/?")).toBe("2 1/2");
    expect(show(0.333, "# ??/??")).toBe("1/3");
    expect(show(3, "# ?/?")).toBe("3");
    expect(show(1.25, "# ?/8")).toBe("1 2/8");
  });
});

describe("dates and times", () => {
  const day = dateToSerial(2026, 2, 5);

  it("turns serial numbers into dates, with Excel's 29 February 1900 and the 1904 count", () => {
    expect(day).toBe(46058);
    expect(serialToParts(1, false)).toMatchObject({ year: 1900, month: 1, day: 1 });
    expect(serialToParts(60, false)).toMatchObject({ year: 1900, month: 2, day: 29 });
    expect(serialToParts(61, false)).toMatchObject({ year: 1900, month: 3, day: 1 });
    expect(serialToParts(day - 1462, true)).toMatchObject({ year: 2026, month: 2, day: 5 });
    expect(serialToParts(-1, false)).toBeNull();
  });

  it("writes day, month and year forms, and tells minutes from months", () => {
    expect(show(day, "yyyy-mm-dd")).toBe("2026-02-05");
    expect(show(day, "d-mmm-yy")).toBe("5-Feb-26");
    expect(show(day, "[$-409]dddd, mmmm d, yyyy;@")).toBe("Thursday, February 5, 2026");
    expect(show(day + 0.75, "dd/mm/yyyy hh:mm")).toBe("05/02/2026 18:00");
    expect(show(day + 0.75, "h:mm AM/PM")).toBe("6:00 PM");
    expect(show(day + 0.5 + 1.5 / 1440, "mm:ss")).toBe("01:30");
    expect(show(day + 1.25 / 86400, "ss.00")).toBe("01.25");
  });

  it("follows the region for the short date, which Excel leaves to the computer", () => {
    const short = formatCode(14, new Map());
    expect(show(day, short, "us")).toBe("2/5/2026");
    expect(show(day, short, "in")).toBe("05/02/2026");
  });

  it("counts elapsed hours past a day, and shows # for a date before 1900", () => {
    expect(show(1.5, "[h]:mm:ss")).toBe("36:00:00");
    expect(show(-1, "yyyy")).toBe("########");
  });

  it("knows a date format from a number format", () => {
    expect(["General", "0.00", "[Red]0", '"days" 0', "#,##0 [$USD]"].map(isDateFormat)).toEqual(
      new Array(5).fill(false),
    );
    expect(["d/m/yy", "h:mm", "[h]:mm", "mmm"].map(isDateFormat)).toEqual(new Array(4).fill(true));
  });
});

it("shows text through a text section, and leaves it alone without one", () => {
  expect(formatText("ab", '0;0;0;"<"@">"')).toEqual({ text: "<ab>" });
  expect(formatText("ab", "0.00")).toEqual({ text: "ab" });
  expect(formatText("ab", "@")).toEqual({ text: "ab" });
});
