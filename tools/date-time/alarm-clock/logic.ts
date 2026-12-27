// Pure logic of Alarm Clock. An alarm is a time on this device's own clock, and its next ring is
// worked out from the calendar each time, never by adding 24 hours: across a daylight saving
// change 07:00 stays 07:00. Where the clocks skip the alarm's time, it rings as much later as they
// skip (02:30 becomes 03:30); a time that happens twice in a night rings the first time only.

import {
  isSoundId,
  isVolumeId,
  type SoundId,
  type VolumeId,
} from "@networksinsights/tool-sdk/clock";

export const MAX_ALARMS = 20;
export const MAX_LABEL = 60;
/** How long an alarm rings when nobody stops it. */
export const RING_MS = 10 * 60_000;
export const SNOOZES: readonly number[] = [5, 9, 10, 15, 30];

/** Weekdays as a Date numbers them, in the order the page shows them. */
export const DAYS: readonly { day: number; short: string; name: string }[] = [
  { day: 1, short: "Mon", name: "Monday" },
  { day: 2, short: "Tue", name: "Tuesday" },
  { day: 3, short: "Wed", name: "Wednesday" },
  { day: 4, short: "Thu", name: "Thursday" },
  { day: 5, short: "Fri", name: "Friday" },
  { day: 6, short: "Sat", name: "Saturday" },
  { day: 0, short: "Sun", name: "Sunday" },
];

/** What the tool accepts. Keep it in step with `input` in tool.config.ts. */
export interface Input {
  /** "HH:MM", 24-hour, on this device's clock. */
  time: string;
  /** 0 (Sunday) to 6. Empty: the alarm rings once. */
  days: number[];
  label: string;
}

export interface Alarm extends Input {
  id: number;
  on: boolean;
  /** The alarm rings at its first time after this moment. */
  from: number;
  /** Set while snoozed: when it rings again. */
  snoozed: number | null;
  /** The last ring that nobody stopped. */
  missed: number | null;
}

export interface AlarmState {
  alarms: Alarm[];
  sound: SoundId;
  volume: VolumeId;
  screenOn: boolean;
  snoozeMinutes: number;
  /** null: as this device writes the time. */
  hour12: boolean | null;
}

export const emptyState = (): AlarmState => ({
  alarms: [],
  sound: "beeps",
  volume: "loud",
  screenOn: true,
  snoozeMinutes: 9,
  hour12: null,
});

const TIME = /^([01][0-9]|2[0-3]):([0-5][0-9])$/;

/** The first moment after `from` when this device's clock shows `time` on one of `days`. */
export function nextTime(from: number, time: string, days: readonly number[]): number | null {
  const match = TIME.exec(time);
  if (!match) return null;
  const start = new Date(from);
  // Eight days: today's time may already have passed on the only weekday chosen.
  for (let ahead = 0; ahead <= 7; ahead += 1) {
    const day = new Date(start.getFullYear(), start.getMonth(), start.getDate() + ahead);
    if (days.length > 0 && !days.includes(day.getDay())) continue;
    const at = new Date(
      day.getFullYear(),
      day.getMonth(),
      day.getDate(),
      Number(match[1]),
      Number(match[2]),
    ).getTime();
    if (at > from) return at;
  }
  return null;
}

/** When the alarm rings next, or began to ring; null when it is off. */
export function dueAt(alarm: Alarm): number | null {
  if (!alarm.on) return null;
  return alarm.snoozed ?? nextTime(alarm.from, alarm.time, alarm.days);
}

export function isRinging(alarm: Alarm, now: number): boolean {
  const due = dueAt(alarm);
  return due !== null && now >= due && now < due + RING_MS;
}

/** Adds an alarm and turns it on, or says why not. */
export function addAlarm(state: AlarmState, input: Input, now: number): AlarmState | string {
  if (!TIME.test(input.time)) return "Set the time of the alarm first.";
  if (state.alarms.length >= MAX_ALARMS) {
    return `This page holds ${MAX_ALARMS} alarms. Delete one to add another.`;
  }
  const alarm: Alarm = {
    time: input.time,
    days: DAYS.map((one) => one.day).filter((day) => input.days.includes(day)),
    label: input.label.trim().slice(0, MAX_LABEL),
    id: Math.max(0, ...state.alarms.map((one) => one.id)) + 1,
    on: true,
    from: now,
    snoozed: null,
    missed: null,
  };
  const alarms = [...state.alarms, alarm].sort((a, b) => a.time.localeCompare(b.time));
  return { ...state, alarms };
}

export type Action = "on" | "off" | "stop" | "snooze" | "delete";

export function act(state: AlarmState, id: number, action: Action, now: number): AlarmState {
  if (action === "delete") {
    return { ...state, alarms: state.alarms.filter((alarm) => alarm.id !== id) };
  }
  return {
    ...state,
    alarms: state.alarms.map((alarm) => {
      if (alarm.id !== id) return alarm;
      if (action === "off") return { ...alarm, on: false, snoozed: null };
      if (action === "on") return { ...alarm, on: true, from: now, snoozed: null, missed: null };
      if (action === "snooze") {
        return { ...alarm, snoozed: now + state.snoozeMinutes * 60_000, missed: null };
      }
      return stopped(alarm, now);
    }),
  };
}

/** After a ring: an alarm that rings once is off, one with weekdays waits for its next day. */
const stopped = (alarm: Alarm, now: number): Alarm => ({
  ...alarm,
  on: alarm.days.length > 0,
  from: now,
  snoozed: null,
  missed: null,
});

/** Ends every ring nobody stopped, and remembers it as missed. The same state if there is none. */
export function settle(state: AlarmState, now: number): AlarmState {
  const over = (alarm: Alarm) => {
    const due = dueAt(alarm);
    return due !== null && now >= due + RING_MS;
  };
  if (!state.alarms.some(over)) return state;
  return {
    ...state,
    alarms: state.alarms.map((alarm) =>
      over(alarm) ? { ...stopped(alarm, now), missed: dueAt(alarm) } : alarm,
    ),
  };
}

export interface PlannedRing {
  key: string;
  at: number;
  ms: number;
}

/** The next ring of every alarm that is on, planned ahead so a slowed tab still rings on time. */
export function ringsOf(state: AlarmState): PlannedRing[] {
  return state.alarms.flatMap((alarm) => {
    const at = dueAt(alarm);
    return at === null ? [] : [{ key: `${alarm.id}@${at}`, at, ms: RING_MS }];
  });
}

/** "7:05 AM" or "07:05", with seconds for the large clock. */
export function clockText(
  time: { hours: number; minutes: number; seconds?: number },
  hour12: boolean,
): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  const hours = hour12 ? String(time.hours % 12 || 12) : pad(time.hours);
  const seconds = typeof time.seconds === "number" ? `:${pad(time.seconds)}` : "";
  const half = hour12 ? (time.hours < 12 ? " AM" : " PM") : "";
  return `${hours}:${pad(time.minutes)}${seconds}${half}`;
}

/** An alarm's own time, "07:00", as the page writes it. */
export function alarmText(time: string, hour12: boolean): string {
  const [hours = "0", minutes = "0"] = time.split(":");
  return clockText({ hours: Number(hours), minutes: Number(minutes) }, hour12);
}

/** "Once", "Every day", "Weekdays", "Weekends" or "Mon, Wed". */
export function daysText(days: readonly number[]): string {
  if (days.length === 0) return "Once";
  if (days.length === 7) return "Every day";
  const weekend = days.filter((day) => day === 0 || day === 6).length;
  if (days.length === 5 && weekend === 0) return "Weekdays";
  if (days.length === 2 && weekend === 2) return "Weekends";
  return DAYS.filter((one) => days.includes(one.day))
    .map((one) => one.short)
    .join(", ");
}

export const nameOf = (alarm: Alarm): string => (alarm.label === "" ? "Alarm" : alarm.label);

export const saveState = (state: AlarmState): string => JSON.stringify({ version: 1, ...state });

/** 8.64e15 is the last moment a Date can hold. */
const isMoment = (value: unknown): value is number =>
  typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 8.64e15;

function readAlarm(value: unknown): Alarm | null {
  if (typeof value !== "object" || value === null) return null;
  const { id, time, days, label, on, from, snoozed, missed } = value as Partial<Alarm>;
  if (!isMoment(id) || id === 0 || !isMoment(from) || typeof on !== "boolean") return null;
  if (typeof time !== "string" || !TIME.test(time)) return null;
  if (typeof label !== "string" || label.length > MAX_LABEL || !Array.isArray(days)) return null;
  const known = DAYS.map((one) => one.day);
  if (!days.every((day) => known.includes(day)) || new Set(days).size !== days.length) return null;
  if (snoozed !== null && !isMoment(snoozed)) return null;
  if (missed !== null && !isMoment(missed)) return null;
  return { id, time, days, label, on, from, snoozed, missed };
}

/** Reads what this browser kept. Anything damaged is left out, never guessed. */
export function loadState(text: string | null): AlarmState {
  const fresh = emptyState();
  if (text === null) return fresh;
  let kept: unknown;
  try {
    kept = JSON.parse(text);
  } catch {
    return fresh;
  }
  if (typeof kept !== "object" || kept === null) return fresh;
  const { version, alarms, sound, volume, screenOn, snoozeMinutes, hour12 } = kept as Record<
    string,
    unknown
  >;
  if (version !== 1 || !Array.isArray(alarms)) return fresh;
  const seen = new Set<number>();
  const read = alarms.flatMap((one) => {
    const alarm = readAlarm(one);
    if (!alarm || seen.has(alarm.id)) return [];
    seen.add(alarm.id);
    return [alarm];
  });
  return {
    alarms: read.slice(0, MAX_ALARMS),
    sound: isSoundId(sound) ? sound : fresh.sound,
    volume: isVolumeId(volume) ? volume : fresh.volume,
    screenOn: typeof screenOn === "boolean" ? screenOn : fresh.screenOn,
    snoozeMinutes: SNOOZES.find((one) => one === snoozeMinutes) ?? fresh.snoozeMinutes,
    hour12: typeof hour12 === "boolean" ? hour12 : fresh.hour12,
  };
}
