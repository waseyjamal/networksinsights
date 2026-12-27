import { describe, expect, it } from "vitest";
import {
  act,
  addTimer,
  advance,
  emptyState,
  type Input,
  leftOf,
  lengthOf,
  linkFragment,
  loadState,
  MAX_LENGTH_MS,
  MAX_TIMERS,
  nameOf,
  nextToEnd,
  RING_MS,
  readFragment,
  ringsOf,
  saveState,
  type Timer,
  type TimerState,
} from "./logic";

const T0 = 1_800_000_000_000;

function add(state: TimerState, over: Partial<Input> = {}, now = T0): TimerState {
  const next = addTimer(state, { lengthMs: 300_000, label: "", repeat: false, ...over }, now);
  if (typeof next === "string") throw new Error(next);
  return next;
}
const first = (state: TimerState): Timer => {
  const timer = state.timers[0];
  if (!timer) throw new Error("no timer");
  return timer;
};

describe("lengthOf", () => {
  it("adds the boxes up, with an empty box as zero", () => {
    expect(lengthOf("1", "30", "5")).toBe(5_405_000);
    expect(lengthOf("", "90", "")).toBe(5_400_000);
    expect(lengthOf(" ", "0", "45")).toBe(45_000);
    expect(lengthOf("99", "59", "59")).toBe(MAX_LENGTH_MS);
  });

  it("says what is wrong", () => {
    expect(lengthOf("", "", "")).toMatch(/longer than zero/);
    expect(lengthOf("0", "1.5", "0")).toMatch(/whole numbers/);
    expect(lengthOf("0", "-5", "0")).toMatch(/whole numbers/);
    expect(lengthOf("100", "0", "0")).toMatch(/longest timer/);
  });
});

describe("a timer", () => {
  it("counts from the clock, not from ticks", () => {
    const state = add(emptyState());
    expect(leftOf(first(state), T0)).toBe(300_000);
    // However long nothing looked at it, what is left is right.
    expect(leftOf(first(state), T0 + 299_000)).toBe(1000);
    expect(leftOf(first(state), T0 + 900_000)).toBe(0);
  });

  it("pauses, resumes and resets", () => {
    let state = act(add(emptyState()), 1, "pause", T0 + 100_000);
    expect(leftOf(first(state), T0 + 9_999_999)).toBe(200_000);
    state = act(state, 1, "start", T0 + 500_000);
    expect(first(state)).toMatchObject({ state: "running", endAt: T0 + 700_000 });
    state = act(state, 1, "reset", T0 + 600_000);
    expect(first(state)).toMatchObject({ state: "paused", left: 300_000, rounds: 0 });
    expect(act(state, 1, "delete", T0).timers).toEqual([]);
  });

  it("gets a minute more while running, while paused and once done", () => {
    let state = act(add(emptyState()), 1, "minute", T0 + 10_000);
    expect(first(state).endAt).toBe(T0 + 360_000);
    state = act(state, 1, "pause", T0 + 10_000);
    expect(first(act(state, 1, "minute", T0)).left).toBe(410_000);
    const done = advance(add(emptyState()), T0 + 300_000);
    expect(first(done).state).toBe("done");
    expect(first(act(done, 1, "minute", T0 + 310_000))).toMatchObject({
      state: "running",
      endAt: T0 + 370_000,
    });
  });

  it("is done exactly at its end, and not before", () => {
    const state = add(emptyState());
    expect(advance(state, T0 + 299_999)).toBe(state);
    expect(first(advance(state, T0 + 300_000)).state).toBe("done");
  });

  it("never shows more than the longest timer when the clock is set back", () => {
    expect(leftOf(first(add(emptyState())), 0)).toBe(MAX_LENGTH_MS);
  });

  it("is named by the visitor or by its length", () => {
    expect(nameOf(first(add(emptyState(), { label: "  Tea " })))).toBe("Tea");
    expect(nameOf(first(add(emptyState(), { lengthMs: 90_000 })))).toBe("1 min 30 s timer");
  });
});

describe("a repeating timer", () => {
  it("starts its next round on time, even after several rounds nobody saw", () => {
    const state = add(emptyState(), { lengthMs: 30_000, repeat: true });
    expect(first(advance(state, T0 + 30_000))).toMatchObject({ rounds: 1, endAt: T0 + 60_000 });
    expect(first(advance(state, T0 + 95_000))).toMatchObject({ rounds: 3, endAt: T0 + 120_000 });
  });

  it("must be long enough to ring between rounds", () => {
    expect(addTimer(emptyState(), { lengthMs: 4000, label: "", repeat: true }, T0)).toMatch(
      /at least 5 seconds/,
    );
  });

  it("plans the rings of more than the next two minutes", () => {
    const state = add(emptyState(), { lengthMs: 30_000, repeat: true });
    const rings = ringsOf(state, T0);
    expect(rings.map((ring) => ring.at - T0)).toEqual([30_000, 60_000, 90_000, 120_000]);
    // The ring that just began keeps its key when the round moves on, so it is not cut off.
    const next = advance(state, T0 + 30_100);
    expect(ringsOf(next, T0 + 30_100)[0]).toEqual(rings[0]);
    expect(ringsOf(next, T0 + 34_000)[0]?.at).toBe(T0 + 60_000);
  });

  it("plans the next ring however far away it is", () => {
    const state = add(emptyState(), { lengthMs: 3_600_000, repeat: true });
    expect(ringsOf(state, T0).map((ring) => ring.at)).toEqual([T0 + 3_600_000]);
    const next = advance(state, T0 + 3_600_000);
    expect(ringsOf(next, T0 + 3_700_000).map((ring) => ring.at)).toEqual([T0 + 7_200_000]);
  });
});

describe("ringsOf", () => {
  it("keeps one ring from the start until five minutes after the end", () => {
    const state = add(emptyState());
    const ring = { key: `1@${T0 + 300_000}`, at: T0 + 300_000, ms: RING_MS };
    expect(ringsOf(state, T0)).toEqual([ring]);
    expect(ringsOf(advance(state, T0 + 300_000), T0 + 301_000)).toEqual([ring]);
    expect(ringsOf(advance(state, T0 + 700_000), T0 + 700_000)).toEqual([]);
    expect(ringsOf(act(state, 1, "pause", T0), T0)).toEqual([]);
  });
});

describe("several timers", () => {
  it("stay apart, newest first, up to the limit", () => {
    let state = emptyState();
    for (let i = 1; i <= MAX_TIMERS; i += 1) state = add(state, { lengthMs: i * 60_000 });
    expect(state.timers.map((timer) => timer.id)).toEqual([10, 9, 8, 7, 6, 5, 4, 3, 2, 1]);
    expect(nextToEnd(state)?.id).toBe(1);
    expect(addTimer(state, { lengthMs: 1000, label: "", repeat: false }, T0)).toMatch(/10 timers/);
  });
});

describe("the link", () => {
  it("goes there and back", () => {
    for (const [ms, label, hash] of [
      [1_500_000, "", "#t=25m"],
      [5_405_000, "Bread & salt", "#t=1h30m5s&name=Bread+%26+salt"],
      [45_000, "", "#t=45s"],
    ] as const) {
      expect(linkFragment(ms, label)).toBe(hash);
      expect(readFragment(hash)).toEqual({ lengthMs: ms, label });
    }
  });

  it("ignores what it cannot use", () => {
    for (const hash of ["", "#", "#t=", "#t=abc", "#t=0m", "#t=-5m", "#faq", "#t=100h"]) {
      expect(readFragment(hash), hash).toBeNull();
    }
    expect(readFragment(`#t=5m&name=${"x".repeat(200)}`)?.label).toHaveLength(60);
  });
});

describe("what is kept", () => {
  it("comes back as it was", () => {
    const state = { ...add(emptyState(), { label: "Tea" }), sound: "chime" as const };
    expect(loadState(saveState(state))).toEqual(state);
  });

  it("drops anything damaged instead of guessing", () => {
    for (const text of [null, "", "{", "null", "[]", '{"version":2,"timers":[]}']) {
      expect(loadState(text)).toEqual(emptyState());
    }
    const good = first(add(emptyState()));
    const bad = [
      { ...good, id: 0 },
      { ...good, lengthMs: 1e12 },
      { ...good, label: 5 },
      { ...good, state: "flying" },
      { ...good, endAt: "soon" },
      null,
    ];
    const text = JSON.stringify({ version: 1, timers: [...bad, good, good], sound: "siren" });
    expect(loadState(text)).toEqual({ ...emptyState(), timers: [good] });
  });
});
