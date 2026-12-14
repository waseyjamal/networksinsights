// Pure logic of Dead Pixel Test: the solid colours the screen is filled with, in order, and how
// the test steps through them. Each colour is exact (pure red is #ff0000), so a pixel that cannot
// show it stands out. The test never flashes: a colour changes only when the visitor asks.

export interface TestColour {
  name: string;
  hex: string;
  /** What a faulty pixel looks like on this colour. */
  look: string;
}

export const COLOURS: readonly TestColour[] = [
  { name: "Black", hex: "#000000", look: "A lit dot, white or coloured, is a stuck pixel." },
  {
    name: "White",
    hex: "#ffffff",
    look: "A black dot is a dead pixel; a coloured dot is a stuck sub-pixel.",
  },
  {
    name: "Red",
    hex: "#ff0000",
    look: "A dark or differently coloured dot has a faulty red sub-pixel.",
  },
  {
    name: "Green",
    hex: "#00ff00",
    look: "A dark or differently coloured dot has a faulty green sub-pixel.",
  },
  {
    name: "Blue",
    hex: "#0000ff",
    look: "A dark or differently coloured dot has a faulty blue sub-pixel.",
  },
  { name: "Grey", hex: "#808080", look: "Uneven patches show backlight bleed or clouding." },
];

/**
 * The next colour's index, `dir` 1 forward and -1 back, or null when the test runs past either
 * end, which ends it.
 */
export function step(index: number, dir: 1 | -1, count = COLOURS.length): number | null {
  const next = index + dir;
  return next < 0 || next >= count ? null : next;
}

/** The label the full-screen view gives screen readers. */
export function screenLabel(index: number): string {
  const colour = COLOURS[index];
  if (!colour) return "";
  const last = index === COLOURS.length - 1;
  return `${colour.name}, colour ${index + 1} of ${COLOURS.length}. ${
    last
      ? "Click or press the right arrow to finish"
      : "Click or press the right arrow for the next colour"
  }; the left arrow goes back, Escape leaves.`;
}
