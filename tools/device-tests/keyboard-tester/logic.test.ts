import { describe, expect, it } from "vitest";
import {
  EMPTY,
  isNumpad,
  LOG_SIZE,
  layout,
  locationName,
  type Press,
  press,
  progress,
  release,
  releaseAll,
  SIZE,
} from "./logic";

const key = (code: string, extra: Partial<Press> = {}): Press => ({
  code,
  key: code.replace(/^Key/, "").toLowerCase(),
  location: 0,
  repeat: false,
  ...extra,
});

describe("the drawing", () => {
  const keys = layout();

  it("has the 104 keys of a full-size ANSI keyboard, each code once", () => {
    expect(keys).toHaveLength(104);
    expect(new Set(keys.map((entry) => entry.code)).size).toBe(104);
    expect(keys.filter((entry) => isNumpad(entry.code))).toHaveLength(17);
  });

  it("each row of the main block is 15 units wide", () => {
    for (const y of [1.25, 2.25, 3.25, 4.25, 5.25]) {
      const main = keys.filter((entry) => entry.y === y && entry.x < 15);
      expect(main.reduce((sum, entry) => sum + entry.w, 0)).toBe(15);
    }
  });

  it("no two keys overlap, and all fit the drawing", () => {
    for (const a of keys) {
      expect(a.x + a.w).toBeLessThanOrEqual(SIZE.width);
      expect(a.y + a.h).toBeLessThanOrEqual(SIZE.height);
      for (const b of keys) {
        if (a === b) continue;
        const apart = a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y;
        expect(apart, `${a.code} and ${b.code}`).toBe(true);
      }
    }
  });
});

describe("a test", () => {
  it("records each key once, however often it is pressed or repeats", () => {
    let state = press(EMPTY, key("KeyA"), 1);
    state = press(state, key("KeyA", { repeat: true }), 2);
    state = release(state, key("KeyA"), 3);
    state = press(state, key("KeyA"), 4);
    expect(state.tested).toEqual(["KeyA"]);
    expect(state.log.map((entry) => entry.type)).toEqual(["down", "up", "down", "down"]);
    expect(state.last).toMatchObject({ code: "KeyA", repeat: false });
  });

  it("counts a key seen only coming up, as Print Screen is on Windows", () => {
    const state = release(EMPTY, key("PrintScreen"), 0);
    expect(state.tested).toEqual(["PrintScreen"]);
    expect(state.others).toEqual([]);
  });

  it("counts the most keys held at once", () => {
    let state = EMPTY;
    for (const code of ["ShiftLeft", "KeyQ", "KeyW", "KeyE"]) state = press(state, key(code), 0);
    state = release(state, key("KeyQ"), 0);
    state = press(state, key("KeyR"), 0);
    expect(state.held).toEqual(["ShiftLeft", "KeyW", "KeyE", "KeyR"]);
    expect(state.maxHeld).toBe(4);
    state = releaseAll(state);
    expect(state.held).toEqual([]);
    expect(state.maxHeld).toBe(4);
  });

  it("lists keys the drawing has no place for, and keys with no code", () => {
    let state = press(EMPTY, key("AudioVolumeUp"), 0);
    state = press(state, key("IntlBackslash"), 0);
    state = press(state, key("", { key: "Unknown" }), 0);
    state = press(state, key("KeyA"), 0);
    expect(state.others).toEqual(["AudioVolumeUp", "IntlBackslash", "Unidentified (Unknown)"]);
  });

  it("keeps the last 20 events", () => {
    let state = EMPTY;
    for (let n = 0; n < 30; n += 1) state = press(state, key(`Digit${n % 10}`), n);
    expect(state.log).toHaveLength(LOG_SIZE);
    expect(state.log[0]?.at).toBe(29);
  });

  it("progress with and without the numpad", () => {
    let state = press(EMPTY, key("KeyA"), 0);
    state = press(state, key("Numpad5"), 0);
    expect(progress(state, true)).toEqual({ tested: 2, total: 104 });
    expect(progress(state, false)).toEqual({ tested: 1, total: 87 });
  });

  it("names locations", () => {
    expect([0, 1, 2, 3, 9].map(locationName)).toEqual([
      "Standard",
      "Left",
      "Right",
      "Numpad",
      "Location 9",
    ]);
  });
});
