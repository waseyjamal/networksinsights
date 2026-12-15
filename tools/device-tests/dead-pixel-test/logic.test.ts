import { describe, expect, it } from "vitest";
import { COLOURS, screenLabel, step } from "./logic";

describe("colours", () => {
  it("are the six test colours, exact and in order", () => {
    expect(COLOURS.map((colour) => `${colour.name} ${colour.hex}`)).toEqual([
      "Black #000000",
      "White #ffffff",
      "Red #ff0000",
      "Green #00ff00",
      "Blue #0000ff",
      "Grey #808080",
    ]);
  });

  it("each says what a fault looks like on it", () => {
    for (const colour of COLOURS) expect(colour.look).toMatch(/\.$/);
  });
});

describe("stepping", () => {
  it("goes forward and back, and ends past either end", () => {
    expect(step(0, 1)).toBe(1);
    expect(step(4, 1)).toBe(5);
    expect(step(5, 1)).toBeNull();
    expect(step(3, -1)).toBe(2);
    expect(step(0, -1)).toBeNull();
  });

  it("labels each screen for screen readers", () => {
    expect(screenLabel(0)).toBe(
      "Black, colour 1 of 6. Click or press the right arrow for the next colour; the left arrow goes back, Escape leaves.",
    );
    expect(screenLabel(5)).toContain(
      "Grey, colour 6 of 6. Click or press the right arrow to finish",
    );
    expect(screenLabel(9)).toBe("");
  });
});
