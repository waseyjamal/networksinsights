// Pure logic of Cron Expression Explainer: a standard five-field cron expression (Vixie cron, the
// crontab of Linux, and the schedules of Kubernetes CronJobs and GitHub Actions) read field by
// field, put into plain English, and its next run times worked out in a chosen time zone. Time
// zone rules come from Intl, that is, from the browser's own copy of the IANA database.

/** The longest expression the box reads. A real one is far shorter. */
export const MAX_CHARS = 200;
/** How many run times the page lists. */
export const NEXT_COUNT = 10;
/** How far ahead the search for run times looks, in days: five years covers every 29 February. */
export const SEARCH_DAYS = 5 * 366;

export const DAY_NAMES = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
] as const;
export const MONTH_NAMES = [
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

/** The shortcuts cron accepts in place of five fields. */
export const MACROS: Readonly<Record<string, string>> = {
  "@yearly": "0 0 1 1 *",
  "@annually": "0 0 1 1 *",
  "@monthly": "0 0 1 * *",
  "@weekly": "0 0 * * 0",
  "@daily": "0 0 * * *",
  "@midnight": "0 0 * * *",
  "@hourly": "0 * * * *",
};

/** Examples the page offers, one click each. */
export const SAMPLES: readonly { text: string; use: string }[] = [
  { text: "*/15 * * * *", use: "every 15 minutes" },
  { text: "30 9 * * 1-5", use: "weekdays at 09:30" },
  { text: "0 0 1 * *", use: "the first of each month" },
  { text: "0 */6 * * *", use: "every six hours" },
  { text: "@weekly", use: "every Sunday at midnight" },
];

type FieldKey = "minute" | "hour" | "day" | "month" | "weekday";

interface FieldSpec {
  key: FieldKey;
  label: string;
  min: number;
  max: number;
  names?: readonly string[];
}

const FIELDS: readonly FieldSpec[] = [
  { key: "minute", label: "Minute", min: 0, max: 59 },
  { key: "hour", label: "Hour", min: 0, max: 23 },
  { key: "day", label: "Day of month", min: 1, max: 31 },
  {
    key: "month",
    label: "Month",
    min: 1,
    max: 12,
    names: ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"],
  },
  {
    key: "weekday",
    label: "Day of week",
    min: 0,
    max: 7,
    names: ["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"],
  },
];

export interface Field {
  label: string;
  text: string;
  /** The values it matches, sorted; for the day of week, 7 is folded into 0 (Sunday). */
  values: number[];
  /** True when the field starts with `*`, which is what cron itself checks for the day rule. */
  star: boolean;
  means: string;
}

export interface Schedule {
  fields: Field[];
  summary: string;
  /** Set when both day fields are restricted, so cron runs when either matches. */
  eitherDay: boolean;
  /** The five fields a shortcut stands for, when the input was one. */
  expanded: string | null;
}

export type Parsed =
  | { ok: true; reboot: true; macro: string }
  | { ok: true; reboot: false; schedule: Schedule }
  | { ok: false; error: string };

/** Read an expression, or say exactly what is wrong with it. */
export function parse(text: string): Parsed {
  const value = text.trim().replace(/\s+/g, " ");
  if (value === "") return { ok: false, error: "Type a cron expression, such as */15 * * * *." };
  if (value.length > MAX_CHARS) {
    return { ok: false, error: `That is longer than ${MAX_CHARS} characters.` };
  }
  let expanded: string | null = null;
  let body = value;
  if (value.startsWith("@")) {
    const macro = value.toLowerCase();
    if (macro === "@reboot") return { ok: true, reboot: true, macro };
    const fields = MACROS[macro];
    if (!fields) {
      return {
        ok: false,
        error: `"${value}" is not a shortcut cron knows. It knows @yearly, @annually, @monthly, @weekly, @daily, @midnight, @hourly and @reboot.`,
      };
    }
    expanded = fields;
    body = fields;
  }
  const parts = body.split(" ");
  if (parts.length !== 5) {
    const more =
      parts.length === 6 || parts.length === 7
        ? " Six or seven fields, with seconds or a year, are the Quartz and Spring format, which this tool does not read."
        : "";
    return {
      ok: false,
      error: `A cron expression has 5 fields (minute, hour, day of month, month, day of week); this one has ${parts.length}.${more}`,
    };
  }
  const fields: Field[] = [];
  for (const [index, spec] of FIELDS.entries()) {
    const part = parts[index] ?? "";
    const values = parseField(part, spec);
    if (typeof values === "string") return { ok: false, error: values };
    fields.push({
      label: spec.label,
      text: part,
      values,
      star: part.startsWith("*"),
      means: meaning(values, spec),
    });
  }
  const [day, weekday] = [fields[2], fields[4]];
  const eitherDay = Boolean(day && weekday && !day.star && !weekday.star);
  return {
    ok: true,
    reboot: false,
    schedule: { fields, summary: summarize(fields, eitherDay), eitherDay, expanded },
  };
}

function parseField(part: string, spec: FieldSpec): number[] | string {
  const found = new Set<number>();
  for (const item of part.split(",")) {
    const range = parseItem(item, spec, part);
    if (typeof range === "string") return range;
    for (const entry of range) found.add(spec.key === "weekday" && entry === 7 ? 0 : entry);
  }
  return [...found].sort((a, b) => a - b);
}

function parseItem(item: string, spec: FieldSpec, part: string): number[] | string {
  const where = `${spec.label} "${part}"`;
  if (item === "") return `${where}: there is an empty item between commas.`;
  if (/[?#]/.test(item) || (!spec.names && /[LW]/i.test(item))) {
    return `${where}: ? L W and # are Quartz extensions, not standard cron.`;
  }
  const [rangeText = "", stepText, extra] = item.split("/");
  if (typeof extra === "string") return `${where}: "${item}" has more than one /.`;
  let step = 1;
  if (typeof stepText === "string") {
    if (!/^\d+$/.test(stepText) || Number(stepText) < 1) {
      return `${where}: the step after / must be a whole number of 1 or more.`;
    }
    step = Number(stepText);
  }
  let low = spec.min;
  let high = spec.key === "weekday" ? 6 : spec.max;
  if (rangeText !== "*") {
    const bounds = rangeText.split("-");
    if (bounds.length > 2) return `${where}: "${rangeText}" is not a range.`;
    const first = number(bounds[0] ?? "", spec);
    if (typeof first === "string") return `${where}: ${first}`;
    low = first;
    if (bounds.length === 2) {
      const last = number(bounds[1] ?? "", spec);
      if (typeof last === "string") return `${where}: ${last}`;
      if (last < first) {
        return `${where}: the range ${rangeText} runs backwards; cron needs the smaller value first.`;
      }
      high = last;
    } else if (typeof stepText === "string") {
      return `${where}: "${item}" is not standard cron. Write a range before the step, such as ${first}-${spec.max}/${step}.`;
    } else {
      high = first;
    }
  }
  const out: number[] = [];
  for (let value = low; value <= high; value += step) out.push(value);
  return out;
}

function number(text: string, spec: FieldSpec): number | string {
  const named = spec.names?.indexOf(text.toUpperCase()) ?? -1;
  if (named >= 0) return named + spec.min;
  if (!/^\d+$/.test(text)) {
    return spec.names
      ? `"${text}" is not a number or a three-letter name such as ${spec.names[1]}.`
      : `"${text}" is not a number.`;
  }
  const value = Number(text);
  if (value < spec.min || value > spec.max) {
    return `${value} is out of range; this field takes ${spec.min} to ${spec.max}.`;
  }
  return value;
}

/** The values as a short list: runs of three or more as "a to b". */
export function list(values: readonly number[], name: (value: number) => string): string {
  const pieces: string[] = [];
  let index = 0;
  while (index < values.length) {
    let end = index;
    while (end + 1 < values.length && (values[end + 1] ?? 0) === (values[end] ?? 0) + 1) end += 1;
    const first = values[index] ?? 0;
    const last = values[end] ?? 0;
    if (end - index >= 2) pieces.push(`${name(first)} through ${name(last)}`);
    else for (let at = index; at <= end; at += 1) pieces.push(name(values[at] ?? 0));
    index = end + 1;
  }
  if (pieces.length <= 1) return pieces[0] ?? "";
  return `${pieces.slice(0, -1).join(", ")} and ${pieces.at(-1)}`;
}

/** The step of an evenly spaced list of three or more, or 0. */
function stepOf(values: readonly number[]): number {
  if (values.length < 3) return 0;
  const step = (values[1] ?? 0) - (values[0] ?? 0);
  if (step < 2) return 0;
  for (let index = 2; index < values.length; index += 1) {
    if ((values[index] ?? 0) - (values[index - 1] ?? 0) !== step) return 0;
  }
  return step;
}

function full(values: readonly number[], spec: FieldSpec): boolean {
  const high = spec.key === "weekday" ? 6 : spec.max;
  return values.length === high - spec.min + 1;
}

const pad = (value: number) => String(value).padStart(2, "0");
const dayName = (value: number) => DAY_NAMES[value] ?? String(value);
const monthName = (value: number) => MONTH_NAMES[value - 1] ?? String(value);

function meaning(values: number[], spec: FieldSpec): string {
  const show =
    spec.key === "weekday" ? dayName : spec.key === "month" ? monthName : (v: number) => String(v);
  if (full(values, spec)) {
    return spec.key === "weekday" ? "Every day of the week" : `Every ${spec.label.toLowerCase()}`;
  }
  return list(values, show);
}

function summarize(fields: Field[], eitherDay: boolean): string {
  const [minute, hour, day, month, weekday] = fields as [Field, Field, Field, Field, Field];
  const [mSpec, hSpec, dSpec, moSpec, wSpec] = FIELDS as [
    FieldSpec,
    FieldSpec,
    FieldSpec,
    FieldSpec,
    FieldSpec,
  ];
  const minutesFull = full(minute.values, mSpec);
  const hoursFull = full(hour.values, hSpec);
  let time: string;
  if (!minutesFull && !hoursFull && minute.values.length * hour.values.length <= 6) {
    const times: string[] = [];
    for (const h of hour.values) for (const m of minute.values) times.push(`${pad(h)}:${pad(m)}`);
    time = `At ${joinAnd(times)}`;
  } else {
    time = minutePhrase(minute.values, minutesFull);
    if (!hoursFull) time += `, ${hourPhrase(hour.values)}`;
    else if (time.startsWith("At minute")) time += " of every hour";
  }
  const parts = [time];
  const dayText = dayPhrase(day.values);
  const weekdayText = `on ${list(weekday.values, dayName)}`;
  if (eitherDay) parts.push(`${dayText} or ${weekdayText}`);
  else {
    if (!full(day.values, dSpec)) parts.push(dayText);
    if (!full(weekday.values, wSpec)) parts.push(weekdayText);
  }
  if (!full(month.values, moSpec)) parts.push(`in ${list(month.values, monthName)}`);
  return `${parts.join(", ")}.`;
}

function minutePhrase(values: number[], isFull: boolean): string {
  if (isFull) return "Every minute";
  const step = stepOf(values);
  const first = values[0] ?? 0;
  const last = values.at(-1) ?? 0;
  if (step && first < step && last + step > 59) {
    return first === 0 ? `Every ${step} minutes` : `Every ${step} minutes from minute ${first}`;
  }
  if (step) return `Every ${step} minutes from minute ${first} through ${last}`;
  if (values.length === 1) return `At minute ${first}`;
  return `At minutes ${list(values, String)}`;
}

function hourPhrase(values: number[]): string {
  const step = stepOf(values);
  const first = values[0] ?? 0;
  const last = values.at(-1) ?? 0;
  if (step && first < step && last + step > 23) {
    return first === 0 ? `every ${step} hours` : `every ${step} hours from ${pad(first)}:00`;
  }
  if (step) return `every ${step} hours from ${pad(first)}:00 through ${pad(last)}:59`;
  if (values.length === last - first + 1) return `between ${pad(first)}:00 and ${pad(last)}:59`;
  return `in the hours ${list(values, (value) => `${pad(value)}:00`)}`;
}

function dayPhrase(values: number[]): string {
  const step = stepOf(values);
  const first = values[0] ?? 1;
  if (step && first <= step && (values.at(-1) ?? 0) + step > 31) {
    return `every ${step} days of the month from day ${first}`;
  }
  return `on day ${list(values, String)} of the month`;
}

function joinAnd(items: string[]): string {
  if (items.length <= 1) return items[0] ?? "";
  return `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;
}

// --- Next run times -------------------------------------------------------------------------------

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatterFor(zone: string): Intl.DateTimeFormat {
  const known = formatters.get(zone);
  if (known) return known;
  const made = new Intl.DateTimeFormat("en-US", {
    timeZone: zone,
    hourCycle: "h23",
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "numeric",
    minute: "numeric",
  });
  formatters.set(zone, made);
  return made;
}

/** True when the browser knows `zone` as an IANA time zone. */
export function isValidZone(zone: string): boolean {
  try {
    formatterFor(zone);
    return true;
  } catch {
    return false;
  }
}

/** The wall clock of `zone` at an instant, counted in milliseconds as if it were UTC. */
function wallClock(instant: number, zone: string): number {
  const parts = formatterFor(zone).formatToParts(instant);
  const get = (type: string) => Number(parts.find((part) => part.type === type)?.value);
  return Date.UTC(get("year"), get("month") - 1, get("day"), get("hour") % 24, get("minute"));
}

/**
 * The instant at which `zone` shows the wall clock `wall`, the earlier one when the clock shows
 * it twice (when it goes back), or null when the clock skips it (when it goes forward).
 */
export function instantOf(wall: number, zone: string): number | null {
  const hours3 = 3 * 3_600_000;
  const found = [hours3, -hours3]
    .map((shift) => wall - (wallClock(wall + shift, zone) - (wall + shift)))
    .filter((instant) => wallClock(instant, zone) === wall)
    .sort((a, b) => a - b);
  return found[0] ?? null;
}

export interface Run {
  instant: number;
  /** As the zone's clock shows it: 2026-12-15 09:30, Tuesday. */
  text: string;
}

/** Format an instant as the zone's clock shows it. */
export function formatRun(instant: number, zone: string): string {
  const wall = new Date(wallClock(instant, zone));
  const date = `${wall.getUTCFullYear()}-${pad(wall.getUTCMonth() + 1)}-${pad(wall.getUTCDate())}`;
  const time = `${pad(wall.getUTCHours())}:${pad(wall.getUTCMinutes())}`;
  return `${date} ${time}, ${DAY_NAMES[wall.getUTCDay()]}`;
}

/**
 * The next `count` run times after `now` in `zone`. A time the clock skips when it goes forward
 * is left out, and a time it shows twice when it goes back is listed once; cron programs differ
 * there, which the page says.
 */
export function nextRuns(schedule: Schedule, zone: string, now: number, count = NEXT_COUNT): Run[] {
  const [minute, hour, day, month, weekday] = schedule.fields as [
    Field,
    Field,
    Field,
    Field,
    Field,
  ];
  const minutes = minute.values;
  const hours = hour.values;
  const days = new Set(day.values);
  const months = new Set(month.values);
  const weekdays = new Set(weekday.values);
  const nowWall = wallClock(now, zone);
  // A wall time more than 3 hours before now's cannot be after now, whatever the clock changes do.
  const earliest = nowWall - 3 * 3_600_000;
  const start = new Date(nowWall);
  let date = Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), start.getUTCDate());
  const runs: Run[] = [];
  for (let n = 0; n < SEARCH_DAYS && runs.length < count; n += 1, date += 86_400_000) {
    const calendar = new Date(date);
    if (!months.has(calendar.getUTCMonth() + 1)) continue;
    const dayMatch = days.has(calendar.getUTCDate());
    const weekdayMatch = weekdays.has(calendar.getUTCDay());
    // Vixie cron's rule: when either day field starts with *, both must match; otherwise either.
    const matches = day.star || weekday.star ? dayMatch && weekdayMatch : dayMatch || weekdayMatch;
    if (!matches) continue;
    for (const h of hours) {
      for (const m of minutes) {
        const wall = date + h * 3_600_000 + m * 60_000;
        if (wall < earliest) continue;
        const instant = instantOf(wall, zone);
        if (instant === null || instant <= now) continue;
        runs.push({ instant, text: formatRun(instant, zone) });
        if (runs.length === count) return runs;
      }
    }
  }
  return runs;
}
