// Time Calculator: sums of durations, counted in whole milliseconds so nothing drifts, and the
// hours between start and end times with breaks. No clock, date or time zone is involved.

export const MAX_LINES = 500;
const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
/** Longest single duration: 100,000 days. */
const MAX_MS = 100_000 * DAY;

/** What a time with one colon means: hours and minutes, or minutes and seconds. */
export type ColonStyle = "hm" | "ms";

const UNITS: readonly (readonly [RegExp, number])[] = [
  [/^(d|days?)$/, DAY],
  [/^(h|hrs?|hours?)$/, HOUR],
  [/^(m|mins?|minutes?)$/, MINUTE],
  [/^(s|secs?|seconds?)$/, SECOND],
];

/** Reads a duration such as "1:30", "2:05:10", "1h 30m" or "1.5 hours"; null when it is not one. */
export function readDuration(text: string, colon: ColonStyle): number | null {
  const t = text.trim().toLowerCase();
  const clock = /^(\d+):([0-5]?\d)(?::([0-5]?\d(?:\.\d{1,3})?))?$/.exec(t);
  let total = 0;
  if (clock) {
    const [first, second] = [Number(clock[1]), Number(clock[2])];
    if (clock[3]) total = first * HOUR + second * MINUTE + Number(clock[3]) * SECOND;
    else if (colon === "hm") total = first * HOUR + second * MINUTE;
    else total = first * MINUTE + second * SECOND;
  } else {
    if (!/^(\d+\.?\d*|\.\d+)\s*[a-z]+([\s,]*(\d+\.?\d*|\.\d+)\s*[a-z]+)*$/.test(t)) return null;
    for (const part of t.matchAll(/(\d+\.?\d*|\.\d+)\s*([a-z]+)/g)) {
      const unit = UNITS.find(([name]) => name.test(part[2] ?? ""));
      if (!unit) return null;
      total += Number(part[1]) * unit[1];
    }
  }
  total = Math.round(total);
  return total <= MAX_MS ? total : null;
}

export type Sum = { ok: true; ms: number; count: number } | { ok: false; error: string };

/** Adds the lines; a line that starts with a minus sign is taken away. */
export function sumLines(text: string, colon: ColonStyle): Sum {
  const lines = text.split("\n");
  if (lines.length > MAX_LINES) return { ok: false, error: `Use at most ${MAX_LINES} lines.` };
  let ms = 0;
  let count = 0;
  for (const [index, line] of lines.entries()) {
    const body = line.trim();
    if (body === "") continue;
    const sign = /^[-\u2212]/.test(body) ? -1 : 1;
    const value = readDuration(body.replace(/^[-+\u2212]\s*/, ""), colon);
    if (value === null)
      return {
        ok: false,
        error: `Line ${index + 1}, “${body.slice(0, 30)}”, is not a duration. Write 1:30 or 1h 30m.`,
      };
    ms += sign * value;
    count += 1;
  }
  return { ok: true, ms, count };
}

const pad = (value: number) => String(value).padStart(2, "0");
const trim = (value: number, places: number) => String(Number(value.toFixed(places)));
const signOf = (ms: number) => (ms < 0 ? "-" : "");

/** "1 d 2 h 5 min 10 s", leaving out what is zero. */
export function unitsText(ms: number): string {
  const all = Math.abs(ms);
  const parts = [
    [Math.floor(all / DAY), "d"],
    [Math.floor(all / HOUR) % 24, "h"],
    [Math.floor(all / MINUTE) % 60, "min"],
    [(all % MINUTE) / SECOND, "s"],
  ].filter(([value]) => value !== 0);
  return parts.length === 0
    ? "0 s"
    : `${signOf(ms)}${parts.map(([value, unit]) => `${value} ${unit}`).join(" ")}`;
}

/** "26:05:10": hours go on past 24. */
export function clockText(ms: number): string {
  const all = Math.abs(ms);
  const seconds = (all % MINUTE) / SECOND;
  const tail = Number.isInteger(seconds) ? pad(seconds) : seconds.toFixed(3).padStart(6, "0");
  return `${signOf(ms)}${Math.floor(all / HOUR)}:${pad(Math.floor(all / MINUTE) % 60)}:${tail}`;
}

export const inHours = (ms: number): string => trim(ms / HOUR, 4);
export const inMinutes = (ms: number): string => trim(ms / MINUTE, 3);
export const inSeconds = (ms: number): string => trim(ms / SECOND, 3);

export const WEEK = [
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
  "Sunday",
] as const;

/** One day as typed: times as HH:MM and the unpaid break in minutes. */
export interface Shift {
  start: string;
  end: string;
  rest: string;
}

export interface Worked {
  /** Minutes worked; 0 for an empty day or one with an error. */
  minutes: number;
  overnight: boolean;
  error: string | null;
}

const minuteOfDay = (text: string): number | null => {
  const match = /^([01]\d|2[0-3]):([0-5]\d)/.exec(text);
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
};

export function worked(shift: Shift): Worked {
  const none = (error: string | null): Worked => ({ minutes: 0, overnight: false, error });
  const start = minuteOfDay(shift.start);
  const end = minuteOfDay(shift.end);
  if (start === null && end === null) return none(null);
  if (start === null) return none("Enter the start time.");
  if (end === null) return none("Enter the end time.");
  if (start === end) return none("Start and end are the same.");
  const restText = shift.rest.trim();
  if (restText !== "" && !/^\d{1,4}$/.test(restText)) return none("Enter the break in minutes.");
  const overnight = end < start;
  const length = end - start + (overnight ? 1440 : 0);
  const rest = Number(restText);
  if (rest >= length) return none("The break is as long as the shift.");
  return { minutes: length - rest, overnight, error: null };
}

/** "7:45" for 465 minutes. */
export const minutesText = (minutes: number): string =>
  `${Math.floor(minutes / 60)}:${pad(minutes % 60)}`;

/** Decimal hours, as payroll sheets want them: "7.75". */
export const decimalHours = (minutes: number): string => (minutes / 60).toFixed(2);

/** Reads an hourly rate; an empty box is null and a wrong one is NaN. */
export function readRate(text: string): number | null {
  if (text.trim() === "") return null;
  return /^\d{1,7}(\.\d{1,4})?$/.test(text.trim()) ? Number(text) : Number.NaN;
}

/** Pay from the exact minutes, not from the rounded decimal hours. */
export function payFor(minutes: number, rate: number): string {
  const cents = Math.round((minutes * Math.round(rate * 10_000)) / 6000);
  return (cents / 100).toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

export function weekCsv(shifts: readonly Shift[]): string {
  const rows = shifts.map((shift, index) => {
    const { minutes } = worked(shift);
    const rest = shift.rest.trim() || "0";
    return [WEEK[index], shift.start, shift.end, rest, minutesText(minutes), decimalHours(minutes)];
  });
  const total = shifts.reduce((sum, shift) => sum + worked(shift).minutes, 0);
  rows.push(["Total", "", "", "", minutesText(total), decimalHours(total)]);
  const head = "Day,Start,End,Break (minutes),Worked,Decimal hours";
  return `${[head, ...rows.map((row) => row.join(","))].join("\r\n")}\r\n`;
}
