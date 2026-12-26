// The crossword of "Word Search and Crossword Maker": words that cross where they share a letter. It is
// built many times over from the same seed and the best one is kept: most words, then most crossings,
// then the smallest and squarest. A word that crosses nothing is left out and named. Pure.

import { type Entry, randomFrom, shuffled } from "./words";

export interface Slot {
  id: number;
  x: number;
  y: number;
  down: boolean;
  number: number;
}

export interface Crossword {
  width: number;
  height: number;
  /** Row by row; null where there is no square. */
  cells: (string | null)[];
  /** In the order of their numbers. */
  slots: Slot[];
  /** Words that could not be placed, by their id. */
  left: number[];
}

/** The largest side of a crossword, in squares. */
export const WIDEST = 30;
const TRIES = 80;

interface Square {
  cell: string;
  across: boolean;
  down: boolean;
}

interface Laid {
  entry: Entry;
  x: number;
  y: number;
  down: boolean;
}

/** Squares by place: a row is wide enough that no two places share a key. */
const keyOf = (x: number, y: number) => (y + 500) * 1000 + x + 500;

class Board {
  readonly squares = new Map<number, Square>();
  readonly byLetter = new Map<string, { x: number; y: number }[]>();
  readonly laid: Laid[] = [];
  crossings = 0;
  left = 0;
  right = 0;
  top = 0;
  bottom = 0;

  /** How many words this one would cross there, or -1 when it may not stand there. */
  crossed({ entry, x, y, down }: Laid): number {
    const { cells } = entry;
    const dx = down ? 0 : 1;
    const dy = down ? 1 : 0;
    const endX = x + dx * (cells.length - 1);
    const endY = y + dy * (cells.length - 1);
    if (Math.max(this.right, endX) - Math.min(this.left, x) >= WIDEST) return -1;
    if (Math.max(this.bottom, endY) - Math.min(this.top, y) >= WIDEST) return -1;
    // The word must end where its letters end.
    if (this.squares.has(keyOf(x - dx, y - dy)) || this.squares.has(keyOf(endX + dx, endY + dy)))
      return -1;
    let crossings = 0;
    for (let index = 0; index < cells.length; index += 1) {
      const atX = x + dx * index;
      const atY = y + dy * index;
      const there = this.squares.get(keyOf(atX, atY));
      if (there) {
        if (there.cell !== cells[index] || (down ? there.down : there.across)) return -1;
        crossings += 1;
      } else if (
        // A neighbour at the side would make letters that are no word.
        this.squares.has(keyOf(atX + dy, atY + dx)) ||
        this.squares.has(keyOf(atX - dy, atY - dx))
      )
        return -1;
    }
    return crossings;
  }

  lay(laid: Laid, crossings: number): void {
    const { entry, x, y, down } = laid;
    entry.cells.forEach((cell, index) => {
      const atX = x + (down ? 0 : index);
      const atY = y + (down ? index : 0);
      const there = this.squares.get(keyOf(atX, atY));
      if (there) {
        if (down) there.down = true;
        else there.across = true;
      } else {
        this.squares.set(keyOf(atX, atY), { cell, across: !down, down });
        const known = this.byLetter.get(cell);
        if (known) known.push({ x: atX, y: atY });
        else this.byLetter.set(cell, [{ x: atX, y: atY }]);
      }
      this.left = Math.min(this.left, atX);
      this.right = Math.max(this.right, atX);
      this.top = Math.min(this.top, atY);
      this.bottom = Math.max(this.bottom, atY);
    });
    this.laid.push(laid);
    this.crossings += crossings;
  }

  get width() {
    return this.right - this.left + 1;
  }
  get height() {
    return this.bottom - this.top + 1;
  }
}

/** The best place for a word on the board, or null when it crosses nothing there. */
function bestPlace(board: Board, entry: Entry, random: () => number) {
  let best: { laid: Laid; crossings: number; score: number } | null = null;
  entry.cells.forEach((cell, index) => {
    for (const { x, y } of board.byLetter.get(cell) ?? []) {
      for (const down of [false, true]) {
        const laid = { entry, x: x - (down ? 0 : index), y: y - (down ? index : 0), down };
        const crossings = board.crossed(laid);
        if (crossings < 1) continue;
        const length = entry.cells.length - 1;
        const width =
          Math.max(board.right, laid.x + (down ? 0 : length)) - Math.min(board.left, laid.x);
        const height =
          Math.max(board.bottom, laid.y + (down ? length : 0)) - Math.min(board.top, laid.y);
        const score = crossings * 12 - Math.max(width, height) - (width + height) / 4 + random();
        if (!best || score > best.score) best = { laid, crossings, score };
      }
    }
  });
  return best as { laid: Laid; crossings: number; score: number } | null;
}

function build(entries: readonly Entry[], random: () => number): Board {
  const board = new Board();
  // Long words first, but not always in the same order.
  const order = shuffled(entries, random).sort(
    (a, b) => b.cells.length - a.cells.length + (random() - 0.5) * 5,
  );
  const [first, ...others] = order;
  if (!first) return board;
  board.lay({ entry: first, x: 0, y: 0, down: false }, 0);
  let waiting = others;
  for (let before = -1; waiting.length > 0 && waiting.length !== before; ) {
    before = waiting.length;
    waiting = waiting.filter((entry) => {
      const place = bestPlace(board, entry, random);
      if (place) board.lay(place.laid, place.crossings);
      return !place;
    });
  }
  return board;
}

/** More is better: words, then crossings, then a small and square outline. */
const worth = (board: Board): number =>
  board.laid.length * 10_000 +
  board.crossings * 60 -
  board.width * board.height -
  Math.abs(board.width - board.height) * 6;

export function makeCrossword(entries: readonly Entry[], seed: number): Crossword {
  const random = randomFrom(seed);
  let best = build(entries, random);
  for (let turn = 1; turn < TRIES; turn += 1) {
    const next = build(entries, random);
    if (worth(next) > worth(best)) best = next;
  }
  if (best.laid.length === 0) return { width: 0, height: 0, cells: [], slots: [], left: [] };
  const { left, top, width, height } = best;
  const cells: (string | null)[] = [];
  for (let y = 0; y < height; y += 1)
    for (let x = 0; x < width; x += 1)
      cells.push(best.squares.get(keyOf(x + left, y + top))?.cell ?? null);
  // Squares where a word starts are numbered row by row, as in any crossword.
  const starts = [...new Set(best.laid.map(({ x, y }) => (y - top) * width + x - left))].sort(
    (a, b) => a - b,
  );
  const slots = best.laid
    .map(({ entry, x, y, down }) => ({
      id: entry.id,
      x: x - left,
      y: y - top,
      down,
      number: starts.indexOf((y - top) * width + x - left) + 1,
    }))
    .sort((a, b) => a.number - b.number || Number(a.down) - Number(b.down));
  const placed = new Set(slots.map((slot) => slot.id));
  return {
    width,
    height,
    cells,
    slots,
    left: entries.filter((entry) => !placed.has(entry.id)).map((entry) => entry.id),
  };
}
