// Wheel Spinner: the entries, a fair pick and the angle that shows it.
//
// The winner is chosen first, from the browser's cryptographic generator with rejection sampling,
// so no entry is favoured by a modulo or a float rounding. The spin is then drawn to land on it:
// the animation shows the pick, it never makes it. Angles are degrees, clockwise, with 0 at the
// pointer at the top of the wheel.

/** Most entries a wheel takes. */
export const MAX_ENTRIES = 500;
/** Most entries drawn as slices; a larger wheel is picked from the list without drawing each. */
export const MAX_DRAWN = 100;
/** Longest entry, in characters. */
export const MAX_LABEL = 80;
/** Largest weight one entry can have. */
export const MAX_WEIGHT = 100;
/** Longest share link fragment we produce, in characters. */
export const MAX_SHARE_LENGTH = 6000;
/** Whole turns a spin makes before it slows to the winner. */
export const SPIN_TURNS = 6;
/** How long a spin takes, in milliseconds. */
export const SPIN_MS = 5200;

export interface Entry {
  label: string;
  weight: number;
}

export interface Slice extends Entry {
  /** Index in the entry list. */
  index: number;
  /** Where the slice starts and ends, in degrees from the pointer, clockwise. */
  start: number;
  end: number;
}

export interface Parsed {
  entries: Entry[];
  /** Lines that were cut or skipped, said plainly. */
  notes: string[];
}

/** A weight written after the label: "Asha ×3", "Asha x3" or "Asha *3". */
const WEIGHT = /^(.*\S)\s+[×x*]\s?(\d{1,3})$/u;

/** One entry per line. Blank lines are skipped; a weight may follow the label. */
export function parseEntries(text: string): Parsed {
  const entries: Entry[] = [];
  const notes: string[] = [];
  let cut = 0;
  let skipped = 0;
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (trimmed === "") continue;
    if (entries.length >= MAX_ENTRIES) {
      skipped += 1;
      continue;
    }
    const match = WEIGHT.exec(trimmed);
    let label = match ? (match[1] ?? trimmed) : trimmed;
    let weight = match ? Number(match[2]) : 1;
    if (weight < 1) weight = 1;
    if (weight > MAX_WEIGHT) weight = MAX_WEIGHT;
    if ([...label].length > MAX_LABEL) {
      label = `${[...label].slice(0, MAX_LABEL - 1).join("")}…`;
      cut += 1;
    }
    entries.push({ label, weight });
  }
  if (skipped > 0) {
    notes.push(
      `The wheel takes ${MAX_ENTRIES} entries; the last ${skipped} ${skipped === 1 ? "line was" : "lines were"} left out.`,
    );
  }
  if (cut > 0) {
    notes.push(
      `${cut} long ${cut === 1 ? "entry was" : "entries were"} shortened to ${MAX_LABEL} characters.`,
    );
  }
  return { entries, notes };
}

/** The entries back as text, one per line, with weights above 1 written as "×n". */
export function entriesText(entries: readonly Entry[]): string {
  return entries
    .map((entry) => (entry.weight > 1 ? `${entry.label} ×${entry.weight}` : entry.label))
    .join("\n");
}

/** The slices of the wheel, sized by weight, starting at the pointer. */
export function slicesOf(entries: readonly Entry[]): Slice[] {
  const total = entries.reduce((sum, entry) => sum + entry.weight, 0);
  let at = 0;
  return entries.map((entry, index) => {
    const start = at;
    at += (entry.weight / total) * 360;
    return { ...entry, index, start, end: index === entries.length - 1 ? 360 : at };
  });
}

/**
 * A uniform whole number in [0, bound), from a source of uniform 32-bit values. Values in the
 * short last stretch of the 32-bit range are drawn again, so every result is exactly as likely.
 */
export function uniformBelow(bound: number, next32: () => number): number {
  if (!Number.isInteger(bound) || bound < 1 || bound > 2 ** 32) {
    throw new RangeError("bound must be a whole number from 1 to 2^32");
  }
  const limit = 2 ** 32 - (2 ** 32 % bound);
  for (;;) {
    const value = next32() >>> 0;
    if (value < limit) return value % bound;
  }
}

/** The index of the winning entry, each entry as likely as its weight. */
export function pickIndex(entries: readonly Entry[], next32: () => number): number {
  const total = entries.reduce((sum, entry) => sum + entry.weight, 0);
  if (entries.length === 0 || total < 1) throw new RangeError("the wheel has no entries");
  let ticket = uniformBelow(total, next32);
  for (let index = 0; index < entries.length; index += 1) {
    ticket -= entries[index]?.weight ?? 0;
    if (ticket < 0) return index;
  }
  return entries.length - 1;
}

/** Keeps an angle in [0, 360). */
export function normalize(angle: number): number {
  const turned = angle % 360;
  return turned < 0 ? turned + 360 : turned + 0;
}

/** The slice under the pointer when the wheel is turned clockwise by `rotation` degrees. */
export function sliceAt(slices: readonly Slice[], rotation: number): Slice | undefined {
  // Turning the wheel clockwise by r brings the point at angle (360 - r) under the pointer.
  const point = normalize(-rotation);
  return slices.find((slice) => point >= slice.start && point < slice.end) ?? slices.at(-1);
}

/**
 * The rotation a spin ends at, from the current one: whole turns forward, then on to a point
 * inside the winning slice, kept away from its edges so the pointer never sits on a line.
 * `fraction` (0 to 1) says where inside the slice; it comes from the random source too.
 */
export function landingRotation(
  current: number,
  slice: Pick<Slice, "start" | "end">,
  fraction: number,
  turns = SPIN_TURNS,
): number {
  const width = slice.end - slice.start;
  const margin = Math.min(width * 0.15, 2);
  const point = slice.start + margin + (width - 2 * margin) * Math.min(Math.max(fraction, 0), 1);
  const target = normalize(-point);
  const forward = normalize(target - normalize(current));
  return current + turns * 360 + forward;
}

/** Fast at first, slowing to a stop: the shape of a wheel left to spin down. */
export function easeOut(t: number): number {
  const clamped = Math.min(Math.max(t, 0), 1);
  return 1 - (1 - clamped) ** 4;
}

/** The entries, without the one at `index`. */
export function withoutEntry(entries: readonly Entry[], index: number): Entry[] {
  return entries.filter((_, at) => at !== index);
}

/** Every entry in a new random order (Fisher–Yates, uniform). */
export function shuffled(entries: readonly Entry[], next32: () => number): Entry[] {
  const copy = [...entries];
  for (let index = copy.length - 1; index > 0; index -= 1) {
    const other = uniformBelow(index + 1, next32);
    const held = copy[index] as Entry;
    copy[index] = copy[other] as Entry;
    copy[other] = held;
  }
  return copy;
}

/** The link fragment that carries the entries, `#entries=…`, or null when it would be too long. */
export function shareFragment(entries: readonly Entry[]): string | null {
  const fragment = `#entries=${encodeURIComponent(entriesText(entries))}`;
  return fragment.length > MAX_SHARE_LENGTH ? null : fragment;
}

/** The entries text a link fragment carries, or null when it carries none. */
export function readFragment(hash: string): string | null {
  const match = /^#entries=(.*)$/s.exec(hash);
  if (!match) return null;
  try {
    return decodeURIComponent(match[1] ?? "");
  } catch {
    return null;
  }
}

/** The text an entry shows on its slice, shortened to fit a slice of `degrees`. */
export function sliceLabel(label: string, degrees: number, count: number): string {
  const room = count > 60 ? 10 : count > 24 ? 16 : 24;
  const fits = degrees < 4 ? 0 : room;
  const characters = [...label];
  if (fits === 0) return "";
  return characters.length <= fits ? label : `${characters.slice(0, fits - 1).join("")}…`;
}

/** The example a new wheel starts with. */
export const EXAMPLE_ENTRIES = "Asha\nBen\nChen\nDara\nElif\nFarid";
