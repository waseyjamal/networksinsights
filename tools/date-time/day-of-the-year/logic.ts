// Day of the Year: the number of a date in its year and the way back, with the ISO 8601 week.
// Dates are plain calendar dates of the Gregorian calendar, also for years before it was in use; no
// clock or time zone is involved here. The page passes today's date in.

export const MIN_YEAR = 1;
export const MAX_YEAR = 9999;

export interface Ymd {
  y: number;
  m: number;
  d: number;
}

export interface DayFacts {
  date: Ymd;
  /** 1 for 1 January. */
  day: number;
  daysInYear: number;
  /** Days after this one until the year ends. */
  left: number;
  weekday: string;
  week: { year: number; week: number };
  quarter: number;
}

export const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
] as const;

/** Monday first, as ISO 8601 counts. */
const WEEKDAYS = [
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
  "Sunday",
] as const;

export function isLeapYear(y: number): boolean {
  return (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
}

export const daysInYear = (y: number): number => (isLeapYear(y) ? 366 : 365);

export function daysInMonth(y: number, m: number): number {
  if (m === 2) return isLeapYear(y) ? 29 : 28;
  return m === 4 || m === 6 || m === 9 || m === 11 ? 30 : 31;
}

/** Reads `YYYY-MM-DD` as a real calendar date, or null when it is not one. */
export function parseDate(text: string): Ymd | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text.trim());
  if (!match) return null;
  const [y, m, d] = [Number(match[1]), Number(match[2]), Number(match[3])];
  if (y < MIN_YEAR || m < 1 || m > 12 || d < 1 || d > daysInMonth(y, m)) return null;
  return { y, m, d };
}

const pad = (value: number, width: number) => String(value).padStart(width, "0");

export const isoDate = ({ y, m, d }: Ymd): string => `${pad(y, 4)}-${pad(m, 2)}-${pad(d, 2)}`;

/** "23 December 2026". */
export const longDate = ({ y, m, d }: Ymd): string => `${d} ${MONTHS[m - 1]} ${y}`;

export function dayOfYear({ y, m, d }: Ymd): number {
  let day = d;
  for (let month = 1; month < m; month += 1) day += daysInMonth(y, month);
  return day;
}

/** The date of a day number, or null when the year has no such day. */
export function dateOfDay(y: number, day: number): Ymd | null {
  if (day < 1 || day > daysInYear(y)) return null;
  let left = day;
  let m = 1;
  while (left > daysInMonth(y, m)) {
    left -= daysInMonth(y, m);
    m += 1;
  }
  return { y, m, d: left };
}

/** 1 for Monday to 7 for Sunday. 1 January of year 1 is a Monday in the Gregorian calendar. */
function weekdayOf(y: number, day: number): number {
  const past = y - 1;
  const leapDays = Math.floor(past / 4) - Math.floor(past / 100) + Math.floor(past / 400);
  return ((past * 365 + leapDays + day - 1) % 7) + 1;
}

/** ISO weeks in a year: 53 when it has 53 Thursdays, otherwise 52. */
function weeksInYear(y: number): number {
  const first = weekdayOf(y, 1);
  return first === 4 || (first === 3 && isLeapYear(y)) ? 53 : 52;
}

/** The ISO 8601 week: weeks start on Monday and belong to the year that holds their Thursday. */
export function isoWeek(date: Ymd): { year: number; week: number } {
  const day = dayOfYear(date);
  const week = Math.floor((day - weekdayOf(date.y, day) + 10) / 7);
  if (week < 1) return { year: date.y - 1, week: weeksInYear(date.y - 1) };
  if (week > weeksInYear(date.y)) return { year: date.y + 1, week: 1 };
  return { year: date.y, week };
}

export function facts(date: Ymd): DayFacts {
  const day = dayOfYear(date);
  const total = daysInYear(date.y);
  return {
    date,
    day,
    daysInYear: total,
    left: total - day,
    weekday: WEEKDAYS[weekdayOf(date.y, day) - 1] ?? "",
    week: isoWeek(date),
    quarter: Math.ceil(date.m / 3),
  };
}

/** The share of the year gone by the end of the day: "97.8%". */
export const yearPassed = ({ day, daysInYear: total }: DayFacts): string =>
  `${((day / total) * 100).toFixed(1)}%`;

export const weekText = ({ year, week }: DayFacts["week"]): string =>
  `${pad(year, 4)}-W${pad(week, 2)}`;

/** The ISO 8601 ordinal date: "2026-357". */
export const ordinalDate = (f: DayFacts): string => `${pad(f.date.y, 4)}-${pad(f.day, 3)}`;

/** The two-digit year and the day number, as printed on packaging: "26357". */
export const julianCode = (f: DayFacts): string => `${pad(f.date.y % 100, 2)}${pad(f.day, 3)}`;

/** Reads a year, or null when it is not a whole number from 1 to 9999. */
export function parseYear(text: string): number | null {
  if (!/^\d{1,4}$/.test(text.trim())) return null;
  const year = Number(text);
  return year >= MIN_YEAR && year <= MAX_YEAR ? year : null;
}

export type DayResult = { ok: true; facts: DayFacts } | { ok: false; error: string };

/** The date of a typed day number, or why there is none. */
export function readDay(year: number, text: string): DayResult {
  const day = /^\d{1,3}$/.test(text.trim()) ? Number(text) : 0;
  if (day === 366 && !isLeapYear(year))
    return { ok: false, error: `${year} is not a leap year, so its last day is 365.` };
  const date = dateOfDay(year, day);
  if (!date) return { ok: false, error: `Enter a whole number from 1 to ${daysInYear(year)}.` };
  return { ok: true, facts: facts(date) };
}

/** The table of a year: a row for each day of the month, a column for each month. */
export function yearTable(year: number): string[][] {
  return Array.from({ length: 31 }, (_, i) => [
    String(i + 1),
    ...MONTHS.map((_, month) =>
      i + 1 <= daysInMonth(year, month + 1)
        ? String(dayOfYear({ y: year, m: month + 1, d: i + 1 }))
        : "",
    ),
  ]);
}

/** Every day of a year as a CSV file. */
export function yearCsv(year: number): string {
  const lines = ["Date,Weekday,Day of the year,Days left,ISO week,Ordinal date"];
  for (let day = 1; day <= daysInYear(year); day += 1) {
    const date = dateOfDay(year, day);
    if (!date) continue;
    const f = facts(date);
    lines.push(
      [isoDate(date), f.weekday, f.day, f.left, weekText(f.week), ordinalDate(f)].join(","),
    );
  }
  return `${lines.join("\r\n")}\r\n`;
}
