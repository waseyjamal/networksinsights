// Comparing two pages by how they look, for "Compare Two PDFs": scans and drawings have no words. The
// pages come as grey pixels of one size. A scan never lies twice in the same place, so the second
// page is first moved by a few pixels to where it fits best; then the places that still differ are
// gathered into boxes. Pure: no DOM, no network.

import type { Box } from "./words";

/** A page in grey, one byte a pixel, 0 black to 255 white. */
export interface Grey {
  width: number;
  height: number;
  pixels: Uint8Array;
}

/** Side of the squares the page is judged in, in pixels. */
const CELL = 12;
/** How different two pixels must be, after a small blur, out of 255. */
const DIFFERENT = 60;
/** The share of a square that must differ: a line of print is more, dust and grain less. */
const SHARE = 0.05;

/** Each pixel as the mean of its 3 by 3 neighbours, so the edges of letters weigh less. */
function blur({ width, height, pixels }: Grey): Uint8Array {
  const out = new Uint8Array(pixels.length);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      let sum = 0;
      let count = 0;
      for (let v = Math.max(0, y - 1); v <= Math.min(height - 1, y + 1); v++)
        for (let u = Math.max(0, x - 1); u <= Math.min(width - 1, x + 1); u++) {
          sum += pixels[v * width + u] ?? 0;
          count++;
        }
      out[y * width + x] = sum / count;
    }
  return out;
}

/**
 * The darkest and the lightest value within one pixel of each place. Two scans never line up to a
 * fraction of a pixel, so a pixel counts as different only when nothing next to it matches.
 */
function reach(pixels: Uint8Array, width: number, height: number) {
  const low = new Uint8Array(pixels.length);
  const high = new Uint8Array(pixels.length);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      let least = 255;
      let most = 0;
      for (let v = Math.max(0, y - 1); v <= Math.min(height - 1, y + 1); v++)
        for (let u = Math.max(0, x - 1); u <= Math.min(width - 1, x + 1); u++) {
          const value = pixels[v * width + u] ?? 0;
          if (value < least) least = value;
          if (value > most) most = value;
        }
      low[y * width + x] = least;
      high[y * width + x] = most;
    }
  return { low, high };
}

/** A page at a quarter of its size, for the first rough search. */
function quarter({ width, height, pixels }: Grey): Grey {
  const w = Math.max(1, Math.floor(width / 4));
  const h = Math.max(1, Math.floor(height / 4));
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let sum = 0;
      for (let v = 0; v < 4; v++)
        for (let u = 0; u < 4; u++) sum += pixels[(y * 4 + v) * width + x * 4 + u] ?? 255;
      out[y * w + x] = sum / 16;
    }
  return { width: w, height: h, pixels: out };
}

/** The shift, up to `reach` pixels around a first guess, at which two pages differ least. */
function bestShift(a: Grey, b: Grey, around: [number, number], reach: number): [number, number] {
  let best = around;
  let least = Number.POSITIVE_INFINITY;
  const step = Math.max(1, Math.floor(Math.sqrt((a.width * a.height) / 60_000)));
  for (let dy = around[1] - reach; dy <= around[1] + reach; dy++)
    for (let dx = around[0] - reach; dx <= around[0] + reach; dx++) {
      let sum = 0;
      for (let y = 0; y < a.height; y += step)
        for (let x = (y / step) % 2; x < a.width; x += step) {
          const u = x + dx;
          const v = y + dy;
          const other =
            u < 0 || v < 0 || u >= b.width || v >= b.height
              ? 255
              : (b.pixels[v * b.width + u] ?? 255);
          sum += Math.abs((a.pixels[y * a.width + x] ?? 255) - other);
        }
      // Of two shifts that fit as well, the smaller one.
      sum += Math.abs(dx) + Math.abs(dy);
      if (sum < least) {
        least = sum;
        best = [dx, dy];
      }
    }
  return best;
}

export interface LookChanges {
  /** The places that differ, on the older page and on the newer one. */
  left: Box[];
  right: Box[];
}

/** Compares two pages of the same size in pixels. */
export function compareLooks(a: Grey, b: Grey): LookChanges {
  const rough = bestShift(quarter(a), quarter(b), [0, 0], 5);
  const [dx, dy] = bestShift(a, b, [rough[0] * 4, rough[1] * 4], 4);
  const left = blur(a);
  const right = blur(b);
  const { width, height } = a;
  const aroundLeft = reach(left, width, height);
  const aroundRight = reach(right, width, height);
  /** How far a value lies outside what stands around the same place of the other page. */
  const outside = (value: number, around: { low: Uint8Array; high: Uint8Array }, at: number) =>
    Math.max((around.low[at] ?? 0) - value, value - (around.high[at] ?? 0));
  const columns = Math.ceil(width / CELL);
  const rows = Math.ceil(height / CELL);
  const marked = new Uint8Array(columns * rows);
  for (let row = 0; row < rows; row++)
    for (let column = 0; column < columns; column++) {
      let different = 0;
      let count = 0;
      for (let y = row * CELL; y < Math.min(height, (row + 1) * CELL); y++)
        for (let x = column * CELL; x < Math.min(width, (column + 1) * CELL); x++) {
          const u = x + dx;
          const v = y + dy;
          // Past the edge of the shifted page there is nothing to compare with.
          if (u < 0 || v < 0 || u >= width || v >= height) continue;
          count++;
          const here = y * width + x;
          const there = v * width + u;
          if (
            outside(left[here] ?? 0, aroundRight, there) > DIFFERENT ||
            outside(right[there] ?? 0, aroundLeft, here) > DIFFERENT
          )
            different++;
        }
      if (count > (CELL * CELL) / 4 && different > count * SHARE)
        marked[row * columns + column] = 1;
    }

  const boxes: Box[] = [];
  const seen = new Uint8Array(marked.length);
  for (let start = 0; start < marked.length; start++) {
    if (!marked[start] || seen[start]) continue;
    let [x0, y0, x1, y1] = [columns, rows, 0, 0];
    const queue = [start];
    seen[start] = 1;
    for (let cell = queue.pop(); cell !== undefined; cell = queue.pop()) {
      const [x, y] = [cell % columns, Math.floor(cell / columns)];
      x0 = Math.min(x0, x);
      y0 = Math.min(y0, y);
      x1 = Math.max(x1, x);
      y1 = Math.max(y1, y);
      // Two squares away still belongs together: the letters of a word, the words of a line.
      for (let v = Math.max(0, y - 1); v <= Math.min(rows - 1, y + 1); v++)
        for (let u = Math.max(0, x - 2); u <= Math.min(columns - 1, x + 2); u++) {
          const next = v * columns + u;
          if (marked[next] && !seen[next]) {
            seen[next] = 1;
            queue.push(next);
          }
        }
    }
    boxes.push({ x: x0, y: y0, width: x1 - x0 + 1, height: y1 - y0 + 1 });
  }
  const place = (box: Box, moveX: number, moveY: number): Box => {
    const clamp = (value: number) => Math.min(1, Math.max(0, value));
    const x = clamp((box.x * CELL + moveX) / width);
    const y = clamp((box.y * CELL + moveY) / height);
    return {
      x,
      y,
      width: clamp(((box.x + box.width) * CELL + moveX) / width) - x,
      height: clamp(((box.y + box.height) * CELL + moveY) / height) - y,
    };
  };
  return {
    left: boxes.map((box) => place(box, 0, 0)),
    right: boxes.map((box) => place(box, dx, dy)),
  };
}
