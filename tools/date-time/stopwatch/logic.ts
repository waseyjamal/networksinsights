// Pure logic of Stopwatch. A running stopwatch is only the moment it was started plus what it had
// counted before, so a slowed tab or a reload cannot make it lose time. Every shown time is cut to
// the hundredth, and a lap is the difference of two shown totals, so the laps always add up.

export const MAX_LAPS = 999;
/** 99:59:59.99. The digits stop there. */
export const MAX_MS = 359_999_990;

export interface Watch {
  /** When it was last started, or null while stopped. */
  startedAt: number | null;
  /** Milliseconds counted before that. */
  before: number;
  /** The total time at the end of each lap, in whole hundredths, as milliseconds. */
  laps: number[];
}

/** What the tool accepts. Keep it in step with `input` in tool.config.ts. */
export type Input = Pick<Watch, "laps">;

export const freshWatch = (): Watch => ({ startedAt: null, before: 0, laps: [] });

const cut = (ms: number) => Math.floor(ms / 10) * 10;

/** The time counted so far. A device clock set back never makes it negative. */
export function elapsed(watch: Watch, now: number): number {
  const running = watch.startedAt === null ? 0 : Math.max(0, now - watch.startedAt);
  return cut(Math.min(watch.before + running, MAX_MS));
}

export function startStop(watch: Watch, now: number): Watch {
  return watch.startedAt === null
    ? { ...watch, startedAt: now }
    : { ...watch, startedAt: null, before: elapsed(watch, now) };
}

/** Ends a lap. Only while running, and never past the most laps. */
export function lap(watch: Watch, now: number): Watch {
  if (watch.startedAt === null || watch.laps.length >= MAX_LAPS) return watch;
  return { ...watch, laps: [...watch.laps, elapsed(watch, now)] };
}

/** "0:07.25", "12:05.00" or "1:02:03.45". */
export function watchText(ms: number): string {
  const hundredths = Math.floor(ms / 10);
  const pad = (value: number) => String(value).padStart(2, "0");
  const hours = Math.floor(hundredths / 360_000);
  const minutes = Math.floor(hundredths / 6000) % 60;
  const rest = `${pad(Math.floor(hundredths / 100) % 60)}.${pad(hundredths % 100)}`;
  return hours > 0 ? `${hours}:${pad(minutes)}:${rest}` : `${minutes}:${rest}`;
}

export interface LapRow {
  number: number;
  ms: number;
  total: number;
  /** Set on the best and the worst laps once there are two different ones. */
  mark: "fastest" | "slowest" | "";
}

export function lapRows(laps: readonly number[]): LapRow[] {
  const times = laps.map((total, index) => total - (laps[index - 1] ?? 0));
  const fastest = Math.min(...times);
  const slowest = Math.max(...times);
  return times.map((ms, index) => ({
    number: index + 1,
    ms,
    total: laps[index] ?? 0,
    mark: fastest === slowest ? "" : ms === fastest ? "fastest" : ms === slowest ? "slowest" : "",
  }));
}

/** The mean lap, in whole hundredths. */
export function averageLap(laps: readonly number[]): number | null {
  if (laps.length === 0) return null;
  return Math.round((laps.at(-1) ?? 0) / laps.length / 10) * 10;
}

/**
 * The laps as rows of text: for a spreadsheet file (`,`) or to paste into one (a tab). The part
 * after the last lap is a row too once the watch is stopped, so nothing timed is left out.
 */
export function lapsText(watch: Watch, now: number, separator: "," | "\t"): string {
  const total = elapsed(watch, now);
  const open = watch.startedAt === null && total > (watch.laps.at(-1) ?? 0);
  const rows = lapRows(open ? [...watch.laps, total] : watch.laps);
  return [
    ["Lap", "Lap time", "Total time", "Lap seconds", "Total seconds"],
    ...rows.map((row) => [
      String(row.number),
      watchText(row.ms),
      watchText(row.total),
      (row.ms / 1000).toFixed(2),
      (row.total / 1000).toFixed(2),
    ]),
  ]
    .map((cells) => cells.join(separator))
    .join("\r\n");
}

export const saveWatch = (watch: Watch): string => JSON.stringify({ version: 1, ...watch });

/** Reads what this browser kept, or a fresh stopwatch when it is missing or damaged. */
export function loadWatch(text: string | null): Watch {
  if (text === null) return freshWatch();
  try {
    const kept = JSON.parse(text) as Partial<Record<"version" | keyof Watch, unknown>> | null;
    if (kept?.version !== 1) return freshWatch();
    const { startedAt, before, laps } = kept;
    const whole = (value: unknown, max: number): value is number =>
      typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= max;
    if (startedAt !== null && !whole(startedAt, 8.64e15)) return freshWatch();
    if (!whole(before, MAX_MS) || !Array.isArray(laps) || laps.length > MAX_LAPS) {
      return freshWatch();
    }
    const ordered = laps.every(
      (total, index) => whole(total, MAX_MS) && total >= (index > 0 ? laps[index - 1] : 0),
    );
    return ordered ? { startedAt, before, laps } : freshWatch();
  } catch {
    return freshWatch();
  }
}
