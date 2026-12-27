// The word search of "Word Search and Crossword Maker": words hidden in a grid of letters. Every word
// placed can be found once and only once: letters that would spell it a second time are changed. The
// same list, choices and seed always give the same puzzle. Pure.

import { type Entry, pick, randomFrom } from "./words";

export const SHAPES = {
  square: "Square",
  circle: "Circle",
  diamond: "Diamond",
  heart: "Heart",
} as const;
export type Shape = keyof typeof SHAPES;

/** Steps to the next letter: across and down. */
const RIGHT = [1, 0] as const;
const DOWN = [0, 1] as const;
const SLANTS = [
  [1, 1],
  [1, -1],
] as const;
const BACKWARDS = [
  [-1, 0],
  [0, -1],
  [-1, -1],
  [-1, 1],
] as const;
export const LEVELS = {
  easy: { label: "Easy: across and down", ways: [RIGHT, DOWN] },
  medium: { label: "Medium: slanting too", ways: [RIGHT, DOWN, ...SLANTS] },
  hard: { label: "Hard: backwards too", ways: [RIGHT, DOWN, ...SLANTS, ...BACKWARDS] },
} as const;
export type Level = keyof typeof LEVELS;

export const GRID = { min: 6, max: 30 } as const;

export interface SearchOptions {
  /** Squares on a side, or 0 to choose the smallest that holds every word. */
  size: number;
  level: Level;
  shape: Shape;
  seed: number;
}

export interface Found {
  id: number;
  x: number;
  y: number;
  dx: number;
  dy: number;
  length: number;
}

export interface Search {
  size: number;
  /** Row by row; null outside the shape. */
  cells: (string | null)[];
  placed: Found[];
  /** Words there was no room for, by their id. */
  left: number[];
}

/** Whether a square belongs to the shape. */
export function inShape(shape: Shape, size: number, column: number, row: number): boolean {
  // From -1 to 1 across the grid, at the middle of the square.
  const x = ((column + 0.5) / size) * 2 - 1;
  const y = ((row + 0.5) / size) * 2 - 1;
  switch (shape) {
    case "square":
      return true;
    case "circle":
      return x * x + y * y <= 1.02;
    case "diamond":
      return Math.abs(x) + Math.abs(y) <= 1.02;
    case "heart": {
      const a = x * 1.18;
      const b = 0.18 - y * 1.15;
      const round = a * a + b * b - 1;
      return round * round * round - a * a * b * b * b <= 0;
    }
  }
}

const EIGHT = [RIGHT, DOWN, ...SLANTS, ...BACKWARDS];

/** Every place a word can be read in the grid, each set of squares once. */
export function places(
  cells: readonly (string | null | undefined)[],
  size: number,
  word: readonly string[],
): number[][] {
  const result: number[][] = [];
  const seen = new Set<string>();
  for (let start = 0; start < cells.length; start += 1) {
    if (cells[start] !== word[0]) continue;
    const x = start % size;
    const y = Math.floor(start / size);
    for (const [dx, dy] of EIGHT) {
      const endX = x + dx * (word.length - 1);
      const endY = y + dy * (word.length - 1);
      if (endX < 0 || endY < 0 || endX >= size || endY >= size) continue;
      const squares: number[] = [];
      for (let index = 0; index < word.length; index += 1) {
        const at = start + index * (dx + dy * size);
        if (cells[at] !== word[index]) break;
        squares.push(at);
      }
      if (squares.length < word.length) continue;
      // LEVEL reads the same both ways: one place, not two.
      const key = [...squares].sort((a, b) => a - b).join();
      if (!seen.has(key)) {
        seen.add(key);
        result.push(squares);
      }
    }
  }
  return result;
}

/** Whether the squares of one word, either way round, are inside another: CAT in CATALOG. */
export function hides(outer: readonly string[], inner: readonly string[]): boolean {
  if (inner.length >= outer.length) return false;
  const both = [inner, [...inner].reverse()];
  return outer.some((_, from) =>
    both.some((word) => word.every((cell, index) => outer[from + index] === cell)),
  );
}

const LATIN = [..."ABCDEFGHIJKLMNOPQRSTUVWXYZ"];
const HINDI = [..."कखगघचछजझटठडढणतथदधनपफबभमयरलवशषसह"];

/**
 * The letters the other squares are filled with: those of the words, with the whole alphabet for Latin
 * words and the plain consonants for Hindi ones.
 */
function fillers(entries: readonly Entry[]): string[] {
  const used = new Set(entries.flatMap((entry) => entry.cells));
  const all = [...used].join("");
  if (/[A-Z]/.test(all)) for (const letter of LATIN) used.add(letter);
  if (/[\u0900-\u097f]/.test(all)) for (const letter of HINDI) used.add(letter);
  return [...used];
}

function attempt(
  entries: readonly Entry[],
  size: number,
  { level, shape }: SearchOptions,
  random: () => number,
): Search | null {
  const inside = Array.from({ length: size * size }, (_, at) =>
    inShape(shape, size, at % size, Math.floor(at / size)),
  );
  const grid: (string | null)[] = inside.map(() => null);
  const placed: Found[] = [];
  const left: number[] = [];
  const longestFirst = [...entries].sort((a, b) => b.cells.length - a.cells.length);
  for (const { id, cells } of longestFirst) {
    const options: { found: Found; shared: number }[] = [];
    for (const [dx, dy] of LEVELS[level].ways) {
      for (let at = 0; at < grid.length; at += 1) {
        const x = at % size;
        const y = Math.floor(at / size);
        const endX = x + dx * (cells.length - 1);
        const endY = y + dy * (cells.length - 1);
        if (endX < 0 || endY < 0 || endX >= size || endY >= size) continue;
        let shared = 0;
        let fits = true;
        for (let index = 0; index < cells.length && fits; index += 1) {
          const square = at + index * (dx + dy * size);
          const there = grid[square];
          if (!inside[square] || (there !== null && there !== cells[index])) fits = false;
          else if (there !== null) shared += 1;
        }
        // A word laid wholly over others would add nothing to find.
        if (fits && shared < cells.length)
          options.push({ found: { id, x, y, dx, dy, length: cells.length }, shared });
      }
    }
    // Now and then a crossing, when there is one; otherwise anywhere.
    const crossing = options.filter((option) => option.shared > 0);
    const chosen = pick(crossing.length > 0 && random() < 0.4 ? crossing : options, random);
    if (!chosen) {
      left.push(id);
      continue;
    }
    const { found } = chosen;
    placed.push(found);
    cells.forEach((cell, index) => {
      grid[found.x + found.dx * index + (found.y + found.dy * index) * size] = cell;
    });
  }

  const alphabet = fillers(entries);
  const free = grid.map((cell, at) => cell === null && inside[at]);
  const cells = grid.map((cell, at) => (free[at] ? (pick(alphabet, random) ?? null) : cell));
  const hidden = entries.filter((entry) => !left.includes(entry.id));
  for (let round = 0; round < 60; round += 1) {
    let again = false;
    for (const entry of hidden) {
      const found = places(cells, size, entry.cells);
      if (found.length < 2) continue;
      for (const squares of found) {
        const loose = squares.filter((at) => free[at]);
        const square = pick(loose, random);
        if (square === undefined) continue;
        cells[square] = pick(alphabet, random) ?? null;
        again = true;
      }
    }
    if (!again) break;
  }
  // A second reading made only of the words' own letters stays, unless one word holds the other.
  const twice = hidden.some(
    (entry) =>
      places(cells, size, entry.cells).length !== 1 &&
      !hidden.some((other) => hides(other.cells, entry.cells)),
  );
  return twice ? null : { size, cells, placed, left };
}

/** The smallest side worth trying: the longest word fits, and about half of the squares stay free. */
function firstSize(entries: readonly Entry[], shape: Shape): number {
  const longest = entries.reduce((most, entry) => Math.max(most, entry.cells.length), 0);
  const letters = entries.reduce((sum, entry) => sum + entry.cells.length, 0);
  const share = { square: 1, circle: 0.78, diamond: 0.5, heart: 0.6 }[shape];
  return Math.min(
    GRID.max,
    Math.max(GRID.min, longest, Math.ceil(Math.sqrt((letters * 1.9) / share))),
  );
}

export function makeSearch(entries: readonly Entry[], options: SearchOptions): Search {
  const random = randomFrom(options.seed);
  const from = options.size === 0 ? firstSize(entries, options.shape) : options.size;
  const to = options.size === 0 ? GRID.max : options.size;
  let best: Search | null = null;
  for (let size = from; size <= to; size += 1) {
    const tries = options.size === 0 ? 8 : 40;
    for (let turn = 0; turn < tries; turn += 1) {
      const made = attempt(entries, size, options, random);
      if (made && (!best || made.left.length < best.left.length)) best = made;
      if (best?.left.length === 0) return best;
    }
  }
  return best ?? { size: from, cells: [], placed: [], left: entries.map((entry) => entry.id) };
}
