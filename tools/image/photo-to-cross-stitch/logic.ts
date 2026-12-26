// Pure logic of "Photo to Cross-Stitch Pattern" (ADR 0099): the settings, the visitor's own list of
// threads, and the pattern itself: which colour every stitch gets. No DOM, no network and no top-level
// statements (docs/tool-contract.md). chart.ts lays the pattern out on pages and worker.ts runs both.

import { closest, difference, hexOf, type Lab, mainColors, type Rgb, rgbOf, toLab } from "./colors";

export { hexOf, type Rgb, rgbOf };

export const LIMITS = {
  minStitches: 10,
  maxStitches: 300,
  minColors: 2,
  /** As many as there are symbols to tell them apart. */
  maxColors: 60,
  maxThreads: 2000,
  maxLabel: 60,
} as const;

/** Stitches to the inch. */
export const FABRICS = [6, 8, 10, 11, 12, 14, 16, 18, 20, 22, 25, 28, 32, 36, 40] as const;

export interface Settings {
  /** Stitches across; the height follows the photo. */
  width: number;
  colors: number;
  /** Mixes colours stitch by stitch, for soft shades. */
  dither: boolean;
  /** Gives a lone stitch the colour around it. */
  tidy: boolean;
  /** Leaves stitches out where the photo is see-through or, if asked, nearly white. */
  skipWhite: boolean;
}

export const DEFAULTS: Settings = {
  width: 100,
  colors: 20,
  dither: false,
  tidy: true,
  skipWhite: false,
};

export const MESSAGES = {
  width: `Choose from ${LIMITS.minStitches} to ${LIMITS.maxStitches} stitches across.`,
  colors: `Choose from ${LIMITS.minColors} to ${LIMITS.maxColors} colours.`,
  tall: (rows: number) =>
    `This photo would be ${rows} stitches tall; the most is ${LIMITS.maxStitches}. Choose fewer stitches across, or crop the photo.`,
  low: "This photo is too wide for a pattern: it would be less than 2 stitches tall. Crop it first.",
  empty: "Every stitch is left out. Turn off leaving out white, or choose another photo.",
  noColors:
    "No column of this list holds colours. Give each thread a colour code such as #C72B3B, or its red, green and blue from 0 to 255 in three columns.",
  tooMany: `This list holds more than ${LIMITS.maxThreads.toLocaleString("en")} threads.`,
  fewThreads: "The list needs at least 2 threads with a colour.",
  failed: "The pattern could not be made. Try again.",
} as const;

/** Stitches up and down for a photo. */
export const rowsFor = (width: number, photo: { width: number; height: number }) =>
  Math.round((width * photo.height) / photo.width);

export function checkSettings(
  settings: Pick<Settings, "width" | "colors">,
  photo: { width: number; height: number } | null,
): { width?: string; colors?: string } {
  const { width, colors } = settings;
  const problems: { width?: string; colors?: string } = {};
  if (!Number.isInteger(width) || width < LIMITS.minStitches || width > LIMITS.maxStitches)
    problems.width = MESSAGES.width;
  else if (photo) {
    const rows = rowsFor(width, photo);
    if (rows > LIMITS.maxStitches) problems.width = MESSAGES.tall(rows);
    else if (rows < 2) problems.width = MESSAGES.low;
  }
  if (!Number.isInteger(colors) || colors < LIMITS.minColors || colors > LIMITS.maxColors)
    problems.colors = MESSAGES.colors;
  return problems;
}

/** A thread of the visitor's own list. */
export interface Thread {
  number: string;
  name: string;
  rgb: Rgb;
}

const part = (cell: string | undefined) => {
  const text = (cell ?? "").trim();
  return /^\d{1,3}$/.test(text) && Number(text) <= 255 ? Number(text) : null;
};

/**
 * The threads of a list: one column holds colour codes, or three next to one another hold red, green
 * and blue. Of the other columns the first is the number and the second the name. Rows without a
 * colour, such as headings, are counted and left out.
 */
export function threadsFrom(
  rows: readonly (readonly string[])[],
): { ok: true; threads: Thread[]; skipped: number } | { ok: false; error: string } {
  const columns = Math.max(0, ...rows.map((row) => row.length));
  const share = (test: (row: readonly string[]) => boolean) => rows.filter(test).length;
  let code = -1;
  let most = 0;
  for (let column = 0; column < columns; column++) {
    // A code of six digits alone, such as 310310, could be a thread's number: a # or a letter decides.
    const sure = share(
      (row) => /^#|[a-f]/i.test(row[column] ?? "") && rgbOf(row[column] ?? "") !== null,
    );
    const all = share((row) => rgbOf(row[column] ?? "") !== null);
    if (sure > 0 && all > most) [most, code] = [all, column];
  }
  let triple = -1;
  if (code < 0)
    for (let column = 0; column + 2 < columns; column++) {
      const found = share((row) => [0, 1, 2].every((next) => part(row[column + next]) !== null));
      // The last such place: a number in front, such as 310, is not a colour.
      if (found > 0 && found >= most) [most, triple] = [found, column];
    }
  if (code < 0 && triple < 0) return { ok: false, error: MESSAGES.noColors };
  const used = code >= 0 ? [code] : [triple, triple + 1, triple + 2];
  const threads: Thread[] = [];
  const known = new Set<string>();
  let skipped = 0;
  for (const row of rows) {
    const [red, green, blue] = [part(row[triple]), part(row[triple + 1]), part(row[triple + 2])];
    const rgb: Rgb | null =
      code >= 0
        ? rgbOf(row[code] ?? "")
        : red !== null && green !== null && blue !== null
          ? [red, green, blue]
          : null;
    const words = row.filter((cell, index) => !used.includes(index) && cell.trim() !== "");
    const number = (words[0] ?? "").trim().slice(0, LIMITS.maxLabel);
    const name = (words[1] ?? "").trim().slice(0, LIMITS.maxLabel);
    const key = `${number}|${name}|${rgb}`;
    if (!rgb || known.has(key)) {
      skipped++;
      continue;
    }
    known.add(key);
    threads.push({ number: number || hexOf(rgb), name, rgb });
  }
  if (threads.length > LIMITS.maxThreads) return { ok: false, error: MESSAGES.tooMany };
  if (threads.length < 2) return { ok: false, error: MESSAGES.fewThreads };
  return { ok: true, threads, skipped };
}

export interface PatternColor {
  rgb: Rgb;
  /** From the visitor's list, or null. */
  thread: { number: string; name: string } | null;
  count: number;
}

export interface Pattern {
  width: number;
  height: number;
  /** The colour of every stitch, row by row from the top; -1 where there is none. */
  cells: Int16Array<ArrayBuffer>;
  /** The one with the most stitches first. */
  colors: PatternColor[];
  stitches: number;
}

/** Colours lighter than this in every part count as white when white is left out. */
const WHITE = 244;

/** The pattern of a photo that already has one pixel for each stitch. */
export function makePattern(
  photo: { data: ArrayLike<number>; width: number; height: number },
  settings: Settings,
  threads: readonly Thread[] | null,
): Pattern | null {
  const { data, width, height } = photo;
  const total = width * height;
  const pixels: (Rgb | null)[] = [];
  for (let index = 0; index < total; index++) {
    const at = index * 4;
    const rgb: Rgb = [data[at] ?? 0, data[at + 1] ?? 0, data[at + 2] ?? 0];
    const gone =
      (data[at + 3] ?? 0) < 128 || (settings.skipWhite && rgb.every((value) => value >= WHITE));
    pixels.push(gone ? null : rgb);
  }
  const seen = pixels.filter((rgb) => rgb !== null);
  if (seen.length === 0) return null;
  const palette = threads
    ? pickThreads(seen, threads, settings.colors)
    : mainColors(seen, settings.colors).map((rgb) => ({ rgb, thread: null }));
  const cells = assign(
    pixels,
    width,
    palette.map(({ rgb }) => rgb),
    settings.dither,
  );
  if (settings.tidy) tidyCells(cells, width, height);

  const counts = palette.map(() => 0);
  for (const cell of cells) if (cell >= 0) counts[cell] = (counts[cell] ?? 0) + 1;
  const order = counts
    .map((count, index) => ({ count, index }))
    .filter(({ count }) => count > 0)
    .sort((one, two) => two.count - one.count || one.index - two.index);
  const place = new Map(order.map(({ index }, to) => [index, to]));
  return {
    width,
    height,
    cells: cells.map((cell) => place.get(cell) ?? -1),
    colors: order.flatMap(({ count, index }) => {
      const color = palette[index];
      return color ? [{ ...color, count }] : [];
    }),
    stitches: seen.length,
  };
}

/** The threads of the list that come closest to the photo's main colours, each once. */
function pickThreads(pixels: readonly Rgb[], threads: readonly Thread[], count: number) {
  const labs = threads.map((thread) => toLab(thread.rgb));
  const nearestThread = (rgb: Rgb) => {
    const lab = toLab(rgb);
    let best = 0;
    let least = Number.POSITIVE_INFINITY;
    labs.forEach((other, index) => {
      const value = difference(lab, other);
      if (value < least) [least, best] = [value, index];
    });
    return best;
  };
  let chosen = new Set<number>();
  // Two main colours may meet in one thread, so more are asked for until there are enough.
  for (let ask = count; ask <= count * 3; ask += Math.max(1, Math.ceil(count / 4))) {
    const found = new Set(mainColors(pixels, ask).map(nearestThread));
    if (found.size > count) break;
    chosen = found;
    if (found.size === count) break;
  }
  return [...chosen].flatMap((index) => {
    const thread = threads[index];
    return thread
      ? [{ rgb: thread.rgb, thread: { number: thread.number, name: thread.name } }]
      : [];
  });
}

/** Gives every pixel its closest colour, or spreads the error of each to the next ones. */
function assign(
  pixels: readonly (Rgb | null)[],
  width: number,
  palette: readonly Rgb[],
  dither: boolean,
): Int16Array<ArrayBuffer> {
  const labs: Lab[] = palette.map(toLab);
  const cells = new Int16Array(pixels.length).fill(-1);
  const known = new Map<number, number>();
  const find = (rgb: Rgb) => {
    const key = (rgb[0] << 16) | (rgb[1] << 8) | rgb[2];
    let index = known.get(key);
    if (typeof index !== "number") {
      index = closest(labs, toLab(rgb));
      known.set(key, index);
    }
    return index;
  };
  if (!dither) {
    pixels.forEach((rgb, index) => {
      if (rgb) cells[index] = find(rgb);
    });
    return cells;
  }
  const errors = new Float32Array(pixels.length * 3);
  const give = (
    index: number,
    column: number,
    step: number,
    error: readonly number[],
    part: number,
  ) => {
    const to = index + step;
    const over = column + (step === 1 ? 1 : step - width);
    if (over < 0 || over >= width || to >= pixels.length || !pixels[to]) return;
    error.forEach((value, at) => {
      errors[to * 3 + at] = (errors[to * 3 + at] ?? 0) + value * part;
    });
  };
  pixels.forEach((rgb, index) => {
    if (!rgb) return;
    const wanted = rgb.map((value, at) =>
      Math.round(Math.min(255, Math.max(0, value + (errors[index * 3 + at] ?? 0)))),
    ) as unknown as Rgb;
    const cell = find(wanted);
    cells[index] = cell;
    const got = palette[cell] ?? wanted;
    // Three quarters of the error is passed on: all of it scatters single stitches everywhere.
    const error = wanted.map((value, at) => (value - (got[at] ?? 0)) * 0.75);
    const column = index % width;
    give(index, column, 1, error, 7 / 16);
    give(index, column, width - 1, error, 3 / 16);
    give(index, column, width, error, 5 / 16);
    give(index, column, width + 1, error, 1 / 16);
  });
  return cells;
}

/** Gives stitches with no neighbour of their colour the most common colour around them. */
export function tidyCells(cells: Int16Array, width: number, height: number): void {
  const before = cells.slice();
  for (let row = 0; row < height; row++)
    for (let column = 0; column < width; column++) {
      const own = before[row * width + column] ?? -1;
      if (own < 0) continue;
      const around = new Map<number, number>();
      for (let down = -1; down <= 1; down++)
        for (let over = -1; over <= 1; over++) {
          const [y, x] = [row + down, column + over];
          if ((down === 0 && over === 0) || y < 0 || x < 0 || y >= height || x >= width) continue;
          const cell = before[y * width + x] ?? -1;
          if (cell >= 0) around.set(cell, (around.get(cell) ?? 0) + 1);
        }
      if (around.size === 0 || around.has(own)) continue;
      const [best] = [...around].sort((one, two) => two[1] - one[1] || one[0] - two[0]);
      if (best) cells[row * width + column] = best[0];
    }
}

/** How large the finished work is on a fabric, in centimetres and inches: "18.1 × 12.0 cm". */
export function finishedSize(width: number, height: number, fabric: number) {
  const inches = (stitches: number) => stitches / fabric;
  const show = (value: number) => value.toFixed(1);
  return {
    cm: `${show(inches(width) * 2.54)} × ${show(inches(height) * 2.54)} cm`,
    inches: `${show(inches(width))} × ${show(inches(height))} in`,
  };
}
