// Pure logic of Online Timer. A running timer is only the moment it ends: what is left is that
// moment minus the time now, so a slowed tab, a sleeping computer or a reload cannot make it drift.

import {
  isSoundId,
  isVolumeId,
  lengthText,
  type SoundId,
  type VolumeId,
} from "@networksinsights/tool-sdk/clock";

export const MAX_TIMERS = 10;
export const MAX_LABEL = 60;
/** 99:59:59. */
export const MAX_LENGTH_MS = 359_999_000;
/** A repeating timer is at least this long, so its short ring ends before the next one. */
export const MIN_REPEAT_MS = 5000;
/** How long a timer rings when nobody stops it. */
export const RING_MS = 5 * 60_000;
/** How long a repeating timer rings between rounds. */
export const REPEAT_RING_MS = 3000;
/** Rings of a repeating timer planned ahead: a tab in the background may wake once a minute. */
const AHEAD_MS = 150_000;

/** Minutes of the one-press timers. */
export const PRESETS: readonly number[] = [1, 3, 5, 10, 15, 20, 25, 30, 45, 60];

/** What the tool accepts. Keep it in step with `input` in tool.config.ts. */
export interface Input {
  lengthMs: number;
  label: string;
  repeat: boolean;
}

export interface Timer extends Input {
  id: number;
  /** "done" rings, then stays until the visitor resets or deletes it. */
  state: "running" | "paused" | "done";
  /** When it ends or ended; 0 while paused. */
  endAt: number;
  /** What is left while paused: the whole length before it starts. */
  left: number;
  /** Rounds finished, for a repeating timer. */
  rounds: number;
}

export interface TimerState {
  timers: Timer[];
  sound: SoundId;
  volume: VolumeId;
  screenOn: boolean;
}

export const emptyState = (): TimerState => ({
  timers: [],
  sound: "bell",
  volume: "loud",
  screenOn: true,
});

/** The length typed in the three boxes, or what is wrong with it. An empty box is zero. */
export function lengthOf(hours: string, minutes: string, seconds: string): number | string {
  const parts = [hours, minutes, seconds].map((text) => {
    const value = text.trim();
    return value === "" ? 0 : /^[0-9]{1,6}$/.test(value) ? Number(value) : null;
  });
  if (parts.includes(null)) return "Use whole numbers for hours, minutes and seconds.";
  const [h = 0, m = 0, s = 0] = parts as number[];
  const ms = (h * 3600 + m * 60 + s) * 1000;
  if (ms === 0) return "Set a time longer than zero.";
  if (ms > MAX_LENGTH_MS) return "The longest timer is 99 hours, 59 minutes and 59 seconds.";
  return ms;
}

/** Adds a timer at the top and starts it, or says why not. */
export function addTimer(state: TimerState, input: Input, now: number): TimerState | string {
  if (state.timers.length >= MAX_TIMERS) {
    return `This page holds ${MAX_TIMERS} timers. Delete one to add another.`;
  }
  if (input.repeat && input.lengthMs < MIN_REPEAT_MS) {
    return `A repeating timer must be at least ${MIN_REPEAT_MS / 1000} seconds long.`;
  }
  const timer: Timer = {
    ...input,
    label: input.label.trim().slice(0, MAX_LABEL),
    id: Math.max(0, ...state.timers.map((one) => one.id)) + 1,
    state: "running",
    endAt: now + input.lengthMs,
    left: input.lengthMs,
    rounds: 0,
  };
  return { ...state, timers: [timer, ...state.timers] };
}

export type Action = "start" | "pause" | "reset" | "minute" | "delete";

/** What a press of a timer's button does. An action that makes no sense now changes nothing. */
export function act(state: TimerState, id: number, action: Action, now: number): TimerState {
  if (action === "delete") {
    return { ...state, timers: state.timers.filter((timer) => timer.id !== id) };
  }
  return {
    ...state,
    timers: state.timers.map((timer) => (timer.id === id ? acted(timer, action, now) : timer)),
  };
}

function acted(timer: Timer, action: Exclude<Action, "delete">, now: number): Timer {
  const left = leftOf(timer, now);
  if (action === "reset") {
    return { ...timer, state: "paused", endAt: 0, left: timer.lengthMs, rounds: 0 };
  }
  if (action === "minute") {
    const more = Math.min(left + 60_000, MAX_LENGTH_MS);
    return timer.state === "paused"
      ? { ...timer, left: more }
      : { ...timer, state: "running", endAt: now + more };
  }
  if (action === "pause" && timer.state === "running") {
    return { ...timer, state: "paused", endAt: 0, left };
  }
  if (action === "start" && timer.state === "paused") {
    return { ...timer, state: "running", endAt: now + timer.left };
  }
  return timer;
}

export function leftOf(timer: Timer, now: number): number {
  if (timer.state === "paused") return timer.left;
  // A device clock set back must not make a timer longer than the longest one.
  return Math.min(Math.max(0, timer.endAt - now), MAX_LENGTH_MS);
}

/** Moves every timer whose time is up to "done", or to its next round. The same state if none. */
export function advance(state: TimerState, now: number): TimerState {
  if (!state.timers.some((timer) => timer.state === "running" && now >= timer.endAt)) return state;
  return {
    ...state,
    timers: state.timers.map((timer) => {
      if (timer.state !== "running" || now < timer.endAt) return timer;
      if (!timer.repeat) return { ...timer, state: "done" as const };
      const passed = Math.floor((now - timer.endAt) / timer.lengthMs) + 1;
      return {
        ...timer,
        endAt: timer.endAt + passed * timer.lengthMs,
        rounds: timer.rounds + passed,
      };
    }),
  };
}

export interface PlannedRing {
  key: string;
  at: number;
  ms: number;
}

/** Every ring due or going on, planned ahead so that a slowed tab still rings on time. */
export function ringsOf(state: TimerState, now: number): PlannedRing[] {
  return state.timers.flatMap((timer) => {
    if (timer.state === "paused") return [];
    if (!timer.repeat) {
      const ring = { key: `${timer.id}@${timer.endAt}`, at: timer.endAt, ms: RING_MS };
      return now < ring.at + ring.ms ? [ring] : [];
    }
    const rings: PlannedRing[] = [];
    // The ring of the round that just ended may still be going on.
    let at = timer.rounds > 0 ? timer.endAt - timer.lengthMs : timer.endAt;
    do {
      if (now < at + REPEAT_RING_MS) {
        rings.push({ key: `${timer.id}@${at}`, at, ms: REPEAT_RING_MS });
      }
      at += timer.lengthMs;
    } while (at < now + AHEAD_MS || at <= timer.endAt);
    return rings;
  });
}

/** What the page calls a timer: its name, or its length. */
export const nameOf = (timer: Timer): string =>
  timer.label === "" ? `${lengthText(timer.lengthMs)} timer` : timer.label;

/** The timer that ends first, for the tab's title. */
export function nextToEnd(state: TimerState): Timer | undefined {
  return state.timers
    .filter((timer) => timer.state === "running")
    .sort((a, b) => a.endAt - b.endAt)[0];
}

/** `#t=1h30m&name=Bread`: a link that opens the page with this length and name filled in. */
export function linkFragment(lengthMs: number, label: string): string {
  const total = Math.round(lengthMs / 1000);
  const parts: [number, string][] = [
    [Math.floor(total / 3600), "h"],
    [Math.floor(total / 60) % 60, "m"],
    [total % 60, "s"],
  ];
  const length = parts.flatMap(([value, unit]) => (value > 0 ? [`${value}${unit}`] : [])).join("");
  const query = new URLSearchParams({ t: length });
  if (label.trim() !== "") query.set("name", label.trim().slice(0, MAX_LABEL));
  return `#${query.toString()}`;
}

/** Reads such a link, or null when it holds no usable length. */
export function readFragment(hash: string): { lengthMs: number; label: string } | null {
  const query = new URLSearchParams(hash.replace(/^#/, ""));
  const match = /^(?:([0-9]{1,2})h)?(?:([0-9]{1,4})m)?(?:([0-9]{1,6})s)?$/.exec(
    (query.get("t") ?? "").toLowerCase(),
  );
  if (!match) return null;
  const lengthMs = lengthOf(match[1] ?? "", match[2] ?? "", match[3] ?? "");
  if (typeof lengthMs === "string") return null;
  return { lengthMs, label: (query.get("name") ?? "").trim().slice(0, MAX_LABEL) };
}

export const saveState = (state: TimerState): string => JSON.stringify({ version: 1, ...state });

const whole = (value: unknown, min: number, max: number): value is number =>
  typeof value === "number" && Number.isInteger(value) && value >= min && value <= max;

function readTimer(value: unknown): Timer | null {
  if (typeof value !== "object" || value === null) return null;
  const { id, label, lengthMs, repeat, state, endAt, left, rounds } = value as Partial<Timer>;
  if (!whole(id, 1, Number.MAX_SAFE_INTEGER) || !whole(lengthMs, 1000, MAX_LENGTH_MS)) return null;
  if (typeof label !== "string" || label.length > MAX_LABEL || typeof repeat !== "boolean") {
    return null;
  }
  if (repeat && lengthMs < MIN_REPEAT_MS) return null;
  if (state !== "running" && state !== "paused" && state !== "done") return null;
  // 8.64e15 is the last moment a Date can hold.
  if (!whole(endAt, 0, 8.64e15) || !whole(left, 0, MAX_LENGTH_MS)) return null;
  if (!whole(rounds, 0, Number.MAX_SAFE_INTEGER)) return null;
  return { id, label, lengthMs, repeat, state, endAt, left, rounds };
}

/** Reads what this browser kept. Anything damaged is left out, never guessed. */
export function loadState(text: string | null): TimerState {
  const fresh = emptyState();
  if (text === null) return fresh;
  let kept: unknown;
  try {
    kept = JSON.parse(text);
  } catch {
    return fresh;
  }
  if (typeof kept !== "object" || kept === null) return fresh;
  const { version, timers, sound, volume, screenOn } = kept as Record<string, unknown>;
  if (version !== 1 || !Array.isArray(timers)) return fresh;
  const seen = new Set<number>();
  const read = timers.flatMap((one) => {
    const timer = readTimer(one);
    if (!timer || seen.has(timer.id)) return [];
    seen.add(timer.id);
    return [timer];
  });
  return {
    timers: read.slice(0, MAX_TIMERS),
    sound: isSoundId(sound) ? sound : fresh.sound,
    volume: isVolumeId(volume) ? volume : fresh.volume,
    screenOn: typeof screenOn === "boolean" ? screenOn : fresh.screenOn,
  };
}
