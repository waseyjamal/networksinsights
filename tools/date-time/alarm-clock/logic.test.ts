import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  type Alarm,
  type AlarmState,
  act,
  addAlarm,
  alarmText,
  clockText,
  daysText,
  dueAt,
  emptyState,
  type Input,
  isRinging,
  loadState,
  MAX_ALARMS,
  nextTime,
  RING_MS,
  ringsOf,
  saveState,
  settle,
} from "./logic";

// These tests set the zone of the process, as the visitor's device has one.
const { env } = (globalThis as unknown as { process: { env: { TZ?: string } } }).process;
const zone = env.TZ;
beforeEach(() => {
  env.TZ = "America/New_York";
});
afterEach(() => {
  if (zone === undefined) delete env.TZ;
  else env.TZ = zone;
});

/** A moment named in UTC. */
const utc = (text: string) => Date.parse(`${text}:00Z`);
const WEEKDAYS = [1, 2, 3, 4, 5];

function add(over: Partial<Input> = {}, now = utc("2026-12-23T12:00")): AlarmState {
  const state = addAlarm(emptyState(), { time: "07:00", days: [], label: "", ...over }, now);
  if (typeof state === "string") throw new Error(state);
  return state;
}
const first = (state: AlarmState): Alarm => {
  const alarm = state.alarms[0];
  if (!alarm) throw new Error("no alarm");
  return alarm;
};

describe("nextTime", () => {
  it("runs in New York for these tests", () => {
    expect(new Date(utc("2026-12-23T12:00")).getHours()).toBe(7);
  });

  it("is later today, or tomorrow once the time has passed", () => {
    expect(nextTime(utc("2026-12-23T11:00"), "07:00", [])).toBe(utc("2026-12-23T12:00"));
    expect(nextTime(utc("2026-12-23T12:00"), "07:00", [])).toBe(utc("2026-12-24T12:00"));
    expect(nextTime(utc("2026-12-31T13:00"), "00:00", [])).toBe(utc("2027-01-01T05:00"));
  });

  it("waits for a chosen weekday, a week if need be", () => {
    // 2026-12-25 is a Friday, just after 07:00.
    const friday = utc("2026-12-25T12:01");
    expect(nextTime(friday, "07:00", WEEKDAYS)).toBe(utc("2026-12-28T12:00"));
    expect(nextTime(friday, "07:00", [5])).toBe(utc("2027-01-01T12:00"));
    expect(nextTime(friday, "08:00", [5])).toBe(utc("2026-12-25T13:00"));
  });

  it("stays at 07:00 on the clock when daylight saving starts and ends", () => {
    // The clocks go forward on 2027-03-14 and back on 2027-11-07.
    expect(nextTime(utc("2027-03-13T12:00"), "07:00", [])).toBe(utc("2027-03-14T11:00"));
    expect(nextTime(utc("2027-11-06T11:00"), "07:00", [])).toBe(utc("2027-11-07T12:00"));
  });

  it("rings after the gap for a time the clocks skip, and once for a time that comes twice", () => {
    // 02:30 does not exist on 2027-03-14: 03:30 EDT is 07:30 UTC.
    expect(nextTime(utc("2027-03-14T05:00"), "02:30", [])).toBe(utc("2027-03-14T07:30"));
    // 01:30 comes at 05:30 and again at 06:30 UTC on 2027-11-07.
    const once = nextTime(utc("2027-11-07T04:00"), "01:30", []);
    expect(once).toBe(utc("2027-11-07T05:30"));
    expect(nextTime(once ?? 0, "01:30", [])).toBe(utc("2027-11-08T06:30"));
  });

  it("refuses what is not a time", () => {
    for (const time of ["", "7:00", "24:00", "12:60", "noon"]) {
      expect(nextTime(0, time, []), time).toBeNull();
    }
  });
});

describe("an alarm", () => {
  const ring = utc("2026-12-24T12:00");

  it("rings from its time until it is stopped, then is off when it was for once", () => {
    const state = add();
    expect(dueAt(first(state))).toBe(ring);
    expect(isRinging(first(state), ring - 1)).toBe(false);
    expect(isRinging(first(state), ring)).toBe(true);
    const after = first(act(state, 1, "stop", ring + 5000));
    expect(after.on).toBe(false);
    expect(dueAt(after)).toBeNull();
  });

  it("waits for its next day when it has weekdays", () => {
    const state = act(add({ days: WEEKDAYS }), 1, "stop", ring + 5000);
    expect(dueAt(first(state))).toBe(utc("2026-12-25T12:00"));
  });

  it("snoozes, rings again, and then stops for good", () => {
    let state = act(add(), 1, "snooze", ring + 1000);
    expect(isRinging(first(state), ring + 2000)).toBe(false);
    expect(dueAt(first(state))).toBe(ring + 1000 + 9 * 60_000);
    state = act(state, 1, "stop", ring + 10 * 60_000);
    expect(first(state)).toMatchObject({ on: false, snoozed: null });
  });

  it("is remembered as missed when nobody stops it", () => {
    const state = add();
    expect(settle(state, ring + RING_MS - 1)).toBe(state);
    expect(first(settle(state, ring + RING_MS))).toMatchObject({ on: false, missed: ring });
    const daily = settle(add({ days: WEEKDAYS }), ring + 2 * RING_MS);
    expect(first(daily)).toMatchObject({ on: true, missed: ring });
    expect(dueAt(first(daily))).toBe(utc("2026-12-25T12:00"));
  });

  it("turned off and on again counts from now", () => {
    const off = act(add(), 1, "off", ring - 1000);
    expect(ringsOf(off)).toEqual([]);
    const on = act(off, 1, "on", ring + 1000);
    expect(dueAt(first(on))).toBe(utc("2026-12-25T12:00"));
    expect(act(on, 1, "delete", 0).alarms).toEqual([]);
  });

  it("plans one ring, with the same key until it is over", () => {
    expect(ringsOf(add())).toEqual([{ key: `1@${ring}`, at: ring, ms: RING_MS }]);
  });
});

describe("the list", () => {
  it("is in order of time, cleaned, and has a limit", () => {
    let state = add({ time: "09:00", days: [0, 6], label: `  ${"x".repeat(80)}` });
    expect(first(state).label).toHaveLength(60);
    expect(first(state).days).toEqual([6, 0]);
    for (let i = 1; i < MAX_ALARMS; i += 1) {
      const next = addAlarm(state, { time: "06:30", days: [], label: "" }, 0);
      if (typeof next === "string") throw new Error(next);
      state = next;
    }
    expect(state.alarms.at(-1)?.time).toBe("09:00");
    expect(addAlarm(state, { time: "06:30", days: [], label: "" }, 0)).toMatch(/20 alarms/);
    expect(addAlarm(emptyState(), { time: "", days: [], label: "" }, 0)).toMatch(/Set the time/);
  });
});

describe("the words", () => {
  it("writes both clocks", () => {
    expect(clockText({ hours: 0, minutes: 5, seconds: 9 }, true)).toBe("12:05:09 AM");
    expect(clockText({ hours: 12, minutes: 0 }, true)).toBe("12:00 PM");
    expect(clockText({ hours: 0, minutes: 5, seconds: 9 }, false)).toBe("00:05:09");
    expect(alarmText("19:30", true)).toBe("7:30 PM");
    expect(alarmText("07:00", false)).toBe("07:00");
  });

  it("names the days", () => {
    expect(daysText([])).toBe("Once");
    expect(daysText([0, 1, 2, 3, 4, 5, 6])).toBe("Every day");
    expect(daysText(WEEKDAYS)).toBe("Weekdays");
    expect(daysText([6, 0])).toBe("Weekends");
    expect(daysText([0, 3, 1])).toBe("Mon, Wed, Sun");
  });
});

describe("what is kept", () => {
  it("comes back as it was", () => {
    const state = { ...add({ days: [1], label: "Gym" }), hour12: true, snoozeMinutes: 5 };
    expect(loadState(saveState(state))).toEqual(state);
  });

  it("drops anything damaged instead of guessing", () => {
    for (const text of [null, "", "{", "null", '{"version":2,"alarms":[]}']) {
      expect(loadState(text)).toEqual(emptyState());
    }
    const good = first(add());
    const bad = [
      { ...good, time: "25:00" },
      { ...good, days: [7] },
      { ...good, days: [1, 1] },
      { ...good, from: null },
      { ...good, snoozed: "later" },
      null,
    ];
    const text = JSON.stringify({ version: 1, alarms: [...bad, good, good], snoozeMinutes: 1 });
    expect(loadState(text)).toEqual({ ...emptyState(), alarms: [good] });
  });
});
