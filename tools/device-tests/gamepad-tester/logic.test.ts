import { describe, expect, it } from "vitest";
import {
  addStamp,
  applyDeadzone,
  axisName,
  axisText,
  buttonName,
  countPresses,
  DRIFT_NOTICE,
  driftReport,
  driftText,
  layoutText,
  MAX_DEADZONE,
  magnitude,
  parseId,
  percentText,
  RATE_WINDOW_MS,
  rateText,
  STANDARD_BUTTONS,
  STICKS,
  updateRate,
} from "./logic";

describe("names", () => {
  it("has the 17 buttons of the standard layout, each named once", () => {
    expect(STANDARD_BUTTONS).toHaveLength(17);
    expect(new Set(STANDARD_BUTTONS).size).toBe(17);
    expect(buttonName(0, true)).toBe("A / Cross");
    expect(buttonName(16, true)).toBe("Home / PS");
  });

  it("numbers buttons past the standard 17, and every button of another layout", () => {
    expect(buttonName(17, true)).toBe("Button 18");
    expect(buttonName(0, false)).toBe("Button 1");
  });

  it("names the four stick axes of the standard layout, and numbers the rest", () => {
    expect([0, 1, 2, 3].map((index) => axisName(index, true))).toEqual([
      "Left stick X",
      "Left stick Y",
      "Right stick X",
      "Right stick Y",
    ]);
    expect(axisName(4, true)).toBe("Axis 5");
    expect(axisName(0, false)).toBe("Axis 1");
  });

  it("presses each stick with its own standard button", () => {
    for (const stick of STICKS) {
      expect(buttonName(stick.press, true)).toContain(stick.label.split(" ")[0] ?? "");
    }
  });
});

describe("applyDeadzone", () => {
  it("centres a stick inside the zone", () => {
    expect(applyDeadzone(0.05, -0.05, 0.1)).toEqual({ x: 0, y: 0 });
    expect(applyDeadzone(0.1, 0, 0.1)).toEqual({ x: 0, y: 0 });
    expect(applyDeadzone(0, 0, 0)).toEqual({ x: 0, y: 0 });
  });

  it("stretches the rest of the travel back to the full range, in the same direction", () => {
    const half = applyDeadzone(0.55, 0, 0.1);
    expect(half.x).toBeCloseTo(0.5, 12);
    expect(half.y).toBe(0);
    const full = applyDeadzone(-1, 0, 0.25);
    expect(full.x).toBeCloseTo(-1, 12);
    const diagonal = applyDeadzone(0.6, 0.8, 0.5);
    expect(magnitude(diagonal.x, diagonal.y)).toBeCloseTo(1, 12);
    expect(diagonal.y / diagonal.x).toBeCloseTo(0.8 / 0.6, 12);
  });

  it("never reads past full reach, even from a corner", () => {
    const corner = applyDeadzone(1, 1, 0.1);
    expect(magnitude(corner.x, corner.y)).toBeCloseTo(1, 12);
  });

  it("leaves the stick as it is with no dead zone", () => {
    const same = applyDeadzone(0.3, -0.4, 0);
    expect(same.x).toBeCloseTo(0.3, 12);
    expect(same.y).toBeCloseTo(-0.4, 12);
  });
});

describe("numbers in words", () => {
  it("writes axis values and percentages", () => {
    expect(axisText(0.4249)).toBe("0.42");
    expect(axisText(-1)).toBe("-1.00");
    expect(axisText(-0.001)).toBe("0.00");
    expect(axisText(Number.NaN)).toBe("0.00");
    expect(percentText(0.754)).toBe("75%");
    expect(percentText(1.2)).toBe("100%");
    expect(percentText(-0.1)).toBe("0%");
    expect(percentText(MAX_DEADZONE)).toBe("50%");
  });
});

describe("driftReport", () => {
  it("finds no drift in a stick that rests at its centre", () => {
    const report = driftReport([
      [0.004, -0.008],
      [0, 0],
      [-0.01, 0.02],
    ]);
    expect(report?.drifting).toBe(false);
    expect(report?.worst).toBeCloseTo(Math.hypot(0.01, 0.02), 12);
    expect(report?.deadzone).toBe(0.03);
    expect(driftText(report ?? (null as never))).toBe(
      "No sign of drift: it stayed within 2% of the centre.",
    );
  });

  it("reports drift, where the stick rested and the dead zone that hides it", () => {
    const report = driftReport([
      [0.12, 0],
      [0.1, 0.05],
      [0.11, 0.02],
    ]);
    expect(report?.drifting).toBe(true);
    expect(report?.meanX).toBeCloseTo(0.11, 12);
    expect(report?.meanY).toBeCloseTo(0.07 / 3, 12);
    expect(report?.deadzone).toBe(0.12);
    expect(driftText(report ?? (null as never))).toBe(
      "Drift: with nothing touching it, it reached 12% from the centre. A dead zone of at least 12% hides it.",
    );
  });

  it("starts calling it drift at the notice level, and rounds the dead zone up to a whole percent", () => {
    expect(driftReport([[DRIFT_NOTICE, 0]])?.drifting).toBe(true);
    expect(driftReport([[DRIFT_NOTICE - 0.001, 0]])?.drifting).toBe(false);
    expect(driftReport([[0.07, 0]])?.deadzone).toBe(0.07);
    expect(driftReport([[0.0701, 0]])?.deadzone).toBe(0.08);
  });

  it("has nothing to say without readings", () => {
    expect(driftReport([])).toBeNull();
  });
});

describe("the update rate", () => {
  it("adds a timestamp only when it changes, and keeps one second of them", () => {
    let stamps = addStamp([], 0);
    stamps = addStamp(stamps, 0);
    expect(stamps).toEqual([0]);
    stamps = addStamp(stamps, 4);
    stamps = addStamp(stamps, RATE_WINDOW_MS + 2);
    expect(stamps).toEqual([4, RATE_WINDOW_MS + 2]);
  });

  it("measures updates per second once a quarter of a second is covered", () => {
    expect(updateRate([])).toBeNull();
    expect(updateRate([0, 4, 8])).toBeNull();
    const every4ms = Array.from({ length: 251 }, (_, index) => index * 4);
    expect(updateRate(every4ms)).toBe(250);
    expect(rateText(updateRate(every4ms))).toBe("250");
    expect(rateText(null)).toBe("…");
  });
});

describe("countPresses", () => {
  it("counts a press when a button goes down, not while it is held", () => {
    let counts = countPresses([], [], [true, false]);
    expect(counts).toEqual([1, 0]);
    counts = countPresses(counts, [true, false], [true, true]);
    expect(counts).toEqual([1, 1]);
    counts = countPresses(counts, [true, true], [false, false]);
    counts = countPresses(counts, [false, false], [true, false]);
    expect(counts).toEqual([2, 1]);
  });
});

describe("parseId", () => {
  it("reads Chromium's id", () => {
    expect(parseId("Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 09cc)")).toEqual({
      name: "Wireless Controller",
      vendor: "054c",
      product: "09cc",
    });
    expect(parseId("Xbox 360 Controller (XInput STANDARD GAMEPAD)")).toEqual({
      name: "Xbox 360 Controller",
      vendor: "",
      product: "",
    });
    expect(parseId("USB Gamepad (Vendor: 81F Product: E401)")).toEqual({
      name: "USB Gamepad",
      vendor: "081f",
      product: "e401",
    });
  });

  it("reads Firefox's id", () => {
    expect(parseId("054c-09cc-Wireless Controller")).toEqual({
      name: "Wireless Controller",
      vendor: "054c",
      product: "09cc",
    });
    expect(parseId("45e-28e-Microsoft X-Box 360 pad")).toEqual({
      name: "Microsoft X-Box 360 pad",
      vendor: "045e",
      product: "028e",
    });
  });

  it("shows any other id as it is, and never an empty name", () => {
    expect(parseId("Some Pad")).toEqual({ name: "Some Pad", vendor: "", product: "" });
    expect(parseId("  ").name).toBe("Game controller");
  });
});

describe("layoutText", () => {
  it("says which layout the browser mapped", () => {
    expect(layoutText("standard")).toBe("Standard layout");
    expect(layoutText("xr-standard")).toBe("VR controller layout");
    expect(layoutText("")).toContain("own layout");
  });
});
