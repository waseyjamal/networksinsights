import { describe, expect, it } from "vitest";
import {
  countdownText,
  gainOf,
  isSoundId,
  isVolumeId,
  lengthText,
  SOUND_SECONDS,
  SOUNDS,
  soundSamples,
} from "./clock";

describe("countdownText", () => {
  it("rounds up to the next second, so zero means zero", () => {
    expect(countdownText(300_000)).toBe("5:00");
    expect(countdownText(299_001)).toBe("5:00");
    expect(countdownText(299_000)).toBe("4:59");
    expect(countdownText(1)).toBe("0:01");
    expect(countdownText(0)).toBe("0:00");
    expect(countdownText(-5000)).toBe("0:00");
  });

  it("shows hours only when there are any", () => {
    expect(countdownText(3_600_000)).toBe("1:00:00");
    expect(countdownText(3_909_000)).toBe("1:05:09");
    expect(countdownText(359_999_000)).toBe("99:59:59");
  });
});

describe("lengthText", () => {
  it("names at most two units, next to each other", () => {
    expect(lengthText(26_400_000)).toBe("7 h 20 min");
    expect(lengthText(90_000)).toBe("1 min 30 s");
    expect(lengthText(45_999)).toBe("45 s");
    expect(lengthText(3_600_000)).toBe("1 h");
    expect(lengthText(3_605_000)).toBe("1 h");
    expect(lengthText(2 * 86_400_000 + 3_600_000)).toBe("2 d 1 h");
    expect(lengthText(0)).toBe("0 s");
    expect(lengthText(-1)).toBe("0 s");
  });
});

describe("the sounds", () => {
  it.each(SOUNDS.map((sound) => sound.id))("%s is one clean round", (id) => {
    const rate = 8000;
    const samples = soundSamples(id, rate);
    expect(samples).toHaveLength(SOUND_SECONDS * rate);
    let peak = 0;
    for (const value of samples) peak = Math.max(peak, Math.abs(value));
    expect(peak).toBeCloseTo(0.9, 5);
    // Silent at both ends: repeating it makes no click.
    expect(Math.abs(samples[0] ?? 1)).toBeLessThan(0.01);
    expect(Math.abs(samples.at(-1) ?? 1)).toBeLessThan(0.01);
  });

  it("are all different", () => {
    const rounds = SOUNDS.map((sound) => soundSamples(sound.id, 8000).join());
    expect(new Set(rounds).size).toBe(SOUNDS.length);
  });

  it("know their own ids and volumes", () => {
    expect(isSoundId("bell")).toBe(true);
    expect(isSoundId("siren")).toBe(false);
    expect(isVolumeId("loud")).toBe(true);
    expect(isVolumeId(1)).toBe(false);
    expect(gainOf("quiet")).toBeLessThan(gainOf("medium"));
    expect(gainOf("medium")).toBeLessThan(gainOf("loud"));
  });
});
