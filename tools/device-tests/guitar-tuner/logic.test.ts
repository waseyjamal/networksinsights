import { describe, expect, it } from "vitest";
import {
  addHeard,
  adviceFor,
  BLOCK,
  centsFrom,
  centsText,
  type Heard,
  hertzOf,
  needleAt,
  noteName,
  pitchOf,
  pluck,
  readA4,
  steadyPitch,
  stringLabel,
  TUNINGS,
  type TuningId,
} from "./logic";

const ids = Object.keys(TUNINGS) as TuningId[];
const allStrings = [...new Set(ids.flatMap((id) => [...TUNINGS[id].strings]))];
/** A block from the middle of a pluck, as the microphone hears it. */
const block = (hz: number, rate: number) =>
  pluck(hz, rate, 0.4).subarray(Math.round(rate * 0.2), Math.round(rate * 0.2) + BLOCK);
/** Repeatable noise from -1 to 1 (mulberry32). */
function noise(length: number, seed: number): Float32Array {
  let state = seed;
  return Float32Array.from({ length }, () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return (((t ^ (t >>> 14)) >>> 0) / 2 ** 32) * 2 - 1;
  });
}

describe("notes", () => {
  it("names them with their octave", () => {
    expect([40, 60, 69, 23].map((midi) => noteName(midi))).toEqual(["E2", "C4", "A4", "B0"]);
    expect(noteName(39, true)).toBe("E♭2");
    expect(noteName(39)).toBe("D♯2");
  });

  it("gives the published pitches of a standard guitar", () => {
    const hertz = TUNINGS.guitar.strings.map((midi) => hertzOf(midi, 440).toFixed(2));
    expect(hertz).toEqual(["82.41", "110.00", "146.83", "196.00", "246.94", "329.63"]);
  });

  it("follows another A4", () => {
    expect(hertzOf(69, 432)).toBe(432);
    expect(centsFrom(440, 69, 432)).toBeCloseTo(31.77, 2);
  });

  it("takes only a sensible A4", () => {
    expect(["440", " 432.5 ", "441,5"].map(readA4)).toEqual([440, 432.5, 441.5]);
    expect(["", "429", "451", "abc"].map(readA4)).toEqual([null, null, null, null]);
  });
});

describe("the pitch of a string", () => {
  it.each([44_100, 48_000])("is right within a cent for every string at %i Hz", (rate) => {
    const wrong: string[] = [];
    for (const midi of allStrings) {
      for (const off of [-40, -7, 0, 13, 40]) {
        const hz = hertzOf(midi, 440) * 2 ** (off / 1200);
        const heard = pitchOf(block(hz, rate), rate);
        const error = heard ? centsFrom(heard.hz, midi, 440) - off : Number.NaN;
        if (!(Math.abs(error) < 1)) wrong.push(`${noteName(midi)} ${off}: ${error}`);
      }
    }
    expect(wrong).toEqual([]);
  });

  it("stays within two cents with noise in the room", () => {
    const wrong: string[] = [];
    for (const midi of allStrings) {
      const sound = block(hertzOf(midi, 440), 48_000);
      const room = noise(sound.length, midi);
      const heard = pitchOf(
        sound.map((value, index) => value + 0.02 * (room[index] ?? 0)),
        48_000,
      );
      const error = heard ? centsFrom(heard.hz, midi, 440) : Number.NaN;
      if (!(Math.abs(error) < 2)) wrong.push(`${noteName(midi)}: ${error}`);
    }
    expect(wrong).toEqual([]);
  });

  it("finds the note, not its octave, when the first harmonic is weak", () => {
    const rate = 48_000;
    const weak = Float32Array.from({ length: BLOCK }, (_, index) => {
      const at = (2 * Math.PI * 82.41 * index) / rate;
      return 0.05 * Math.sin(at) + 0.3 * Math.sin(2 * at) + 0.2 * Math.sin(3 * at);
    });
    expect(pitchOf(weak, rate)?.hz).toBeCloseTo(82.41, 1);
  });

  it("hears nothing in silence, a quiet room and noise", () => {
    expect(pitchOf(new Float32Array(BLOCK), 48_000)).toBeNull();
    expect(pitchOf(new Float32Array(BLOCK).fill(0.4), 48_000)).toBeNull();
    expect(
      pitchOf(
        noise(BLOCK, 1).map((value) => value * 0.001),
        48_000,
      ),
    ).toBeNull();
    for (let seed = 1; seed <= 10; seed += 1)
      expect(pitchOf(noise(BLOCK, seed), 48_000)).toBeNull();
  });
});

describe("the readings", () => {
  const at = (time: number, hz: number): Heard => ({ time, hz });

  it("ignores one odd reading", () => {
    const heard = [at(0, 110), at(60, 110.1), at(120, 112), at(180, 110.1), at(240, 110)];
    expect(steadyPitch(heard)).toBe(110.1);
    expect(steadyPitch([at(0, 110)])).toBeNull();
  });

  it("starts again with another string and forgets what is old", () => {
    expect(addHeard([at(0, 110), at(60, 110)], at(120, 146.8))).toEqual([at(120, 146.8)]);
    expect(addHeard([at(0, 110), at(400, 110)], at(500, 111))).toEqual([
      at(400, 110),
      at(500, 111),
    ]);
  });
});

describe("the advice", () => {
  const guitar = { tuning: "guitar", a4: 440 } as const;

  it("finds the nearest string and says which way to turn", () => {
    expect(adviceFor(108, guitar, null)).toMatchObject({ string: 1, note: "A2", state: "low" });
    expect(adviceFor(108, guitar, null).text).toBe("32 cents too low for A2. Tighten the string.");
    expect(adviceFor(112, guitar, null).text).toBe("31 cents too high for A2. Loosen the string.");
    expect(adviceFor(110.1, guitar, null)).toMatchObject({
      state: "in-tune",
      text: "A2 is in tune.",
    });
  });

  it("keeps to the string the player chose, however far it is", () => {
    const advice = adviceFor(98, guitar, 1);
    expect(advice).toMatchObject({ string: 1, state: "low" });
    expect(advice.text).toBe("About 2 semitones too low for A2. Tighten the string.");
  });

  it("names any note when there is no tuning, and follows A4", () => {
    const any = adviceFor(262, { tuning: "chromatic", a4: 440 }, null);
    expect(any).toMatchObject({ string: null, note: "C4", state: "in-tune" });
    expect(adviceFor(432, { tuning: "ukulele", a4: 432 }, null)).toMatchObject({
      note: "A4",
      state: "in-tune",
    });
  });

  it("counts the strings as players do", () => {
    expect(stringLabel("guitar", 0)).toBe("String 6, E2");
    expect(stringLabel("guitar", 5)).toBe("String 1, E4");
    expect(stringLabel("ukulele", 0)).toBe("String 4, G4");
    expect(stringLabel("halfDown", 0)).toBe("String 6, E♭2");
  });

  it("moves the needle and writes the cents", () => {
    expect([-80, -50, 0, 25, 90].map(needleAt)).toEqual([0, 0, 50, 75, 100]);
    expect([-12.4, -0.3, 0.2, 7.6].map(centsText)).toEqual(["−12", "0", "0", "+8"]);
  });
});
