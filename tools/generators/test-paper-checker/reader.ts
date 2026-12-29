// Reads an answer sheet from a picture: the grey values of its pixels, however it lies. It looks for the
// four corner marks, checks the sheet's own code, puts right how the camera was held and how the paper
// is bent, and measures how dark each circle is. What is not clear is said, never guessed. Pure.

import {
  type Bubble,
  CORNER,
  CORNERS,
  codeSpots,
  decodeSpec,
  FRAME,
  layoutOf,
  MIDDLE,
  MIDDLES,
  type Spec,
  type Spot,
} from "./sheet";

export interface Gray {
  width: number;
  height: number;
  data: Uint8Array;
}

export interface Reading {
  spec: Spec;
  /** For each question the circles that are filled, as bits: 1 for A, 2 for B, 4 for C. */
  answers: number[];
  /** Questions a person has to look at: a faint mark, or more than one. */
  doubts: number[];
  /** The roll number, with "?" for a digit that is not clear. */
  roll: string;
  /** 0 to 3 for sets A to D; -1 when it is not clear, or the sheet has none. */
  set: number;
  /** The corner marks in the picture, clockwise from the top left one of the sheet. */
  corners: Spot[];
}

/** From this share of the darkness of the corner marks a circle is filled. */
export const FILLED = 0.36;
/** Between this and `FILLED` nobody can be sure. */
export const FAINT = 0.17;

/** The grey values of a picture's pixels. */
export function toGray(image: { width: number; height: number; data: Uint8ClampedArray }): Gray {
  const { width, height, data } = image;
  const gray = new Uint8Array(width * height);
  for (let i = 0, p = 0; i < gray.length; i += 1, p += 4) {
    gray[i] = ((data[p] ?? 0) * 77 + (data[p + 1] ?? 0) * 150 + (data[p + 2] ?? 0) * 29) >> 8;
  }
  return { width, height, data: gray };
}

function halve({ width, height, data }: Gray): Gray {
  const w = width >> 1;
  const h = height >> 1;
  const half = new Uint8Array(w * h);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const p = y * 2 * width + x * 2;
      half[y * w + x] =
        ((data[p] ?? 0) +
          (data[p + 1] ?? 0) +
          (data[p + width] ?? 0) +
          (data[p + width + 1] ?? 0)) >>
        2;
    }
  }
  return { width: w, height: h, data: half };
}

/** The grey value at a place between pixels; white outside the picture. */
function at({ width, height, data }: Gray, x: number, y: number): number {
  const fx = x - 0.5;
  const fy = y - 0.5;
  const px = Math.floor(fx);
  const py = Math.floor(fy);
  if (px < 0 || py < 0 || px >= width - 1 || py >= height - 1) return 255;
  const u = fx - px;
  const v = fy - py;
  const i = py * width + px;
  return (
    ((data[i] ?? 0) * (1 - u) + (data[i + 1] ?? 0) * u) * (1 - v) +
    ((data[i + width] ?? 0) * (1 - u) + (data[i + width + 1] ?? 0) * u) * v
  );
}

interface Blob extends Spot {
  size: number;
}

/**
 * Dark blobs about as wide as they are high, of the size of a corner mark, in a picture of half the
 * size. Dark means darker than what is around it, so a shadow over half the sheet does not matter.
 */
function findBlobs(gray: Gray): Blob[] {
  const { width, height, data } = gray;
  const sums = new Uint32Array((width + 1) * (height + 1));
  for (let y = 0; y < height; y += 1) {
    let row = 0;
    for (let x = 0; x < width; x += 1) {
      row += data[y * width + x] ?? 0;
      sums[(y + 1) * (width + 1) + x + 1] = (sums[y * (width + 1) + x + 1] ?? 0) + row;
    }
  }
  const short = Math.min(width, height);
  const reach = Math.max(4, Math.round(short / 14));
  // 0: light. 1: dark. 2: dark and counted.
  const dark = new Uint8Array(width * height);
  for (let y = 0; y < height; y += 1) {
    const y0 = Math.max(0, y - reach);
    const y1 = Math.min(height, y + reach + 1);
    const upper = y0 * (width + 1);
    const lower = y1 * (width + 1);
    for (let x = 0; x < width; x += 1) {
      const x0 = Math.max(0, x - reach);
      const x1 = Math.min(width, x + reach + 1);
      const sum =
        (sums[lower + x1] ?? 0) -
        (sums[upper + x1] ?? 0) -
        (sums[lower + x0] ?? 0) +
        (sums[upper + x0] ?? 0);
      const p = y * width + x;
      if ((data[p] ?? 0) * (x1 - x0) * (y1 - y0) < sum * 0.62) dark[p] = 1;
    }
  }
  const blobs: Blob[] = [];
  const stack = new Int32Array(width * height);
  const least = short * 0.012;
  const most = short * 0.1;
  for (let start = 0; start < dark.length; start += 1) {
    if (dark[start] !== 1) continue;
    let count = 0;
    let depth = 0;
    let [left, right, top, bottom] = [width, 0, height, 0];
    stack[depth++] = start;
    dark[start] = 2;
    const visit = (p: number) => {
      if (dark[p] !== 1) return;
      dark[p] = 2;
      stack[depth++] = p;
    };
    while (depth > 0) {
      const p = stack[--depth] ?? 0;
      const x = p % width;
      const y = (p - x) / width;
      count += 1;
      if (x < left) left = x;
      if (x > right) right = x;
      if (y < top) top = y;
      if (y > bottom) bottom = y;
      if (x > 0) visit(p - 1);
      if (x < width - 1) visit(p + 1);
      if (y > 0) visit(p - width);
      if (y < height - 1) visit(p + width);
    }
    const w = right - left + 1;
    const h = bottom - top + 1;
    if (w < least || h < least || w > most || h > most) continue;
    if (w > h * 1.8 || h > w * 1.8 || count < w * h * 0.42) continue;
    blobs.push({ x: (left + right + 1) / 2, y: (top + bottom + 1) / 2, size: Math.sqrt(w * h) });
  }
  // The corner marks are the largest things of this kind on the sheet.
  return blobs.sort((a, b) => b.size - a.size).slice(0, 16);
}

/** Whether the middle of a mark is light, as only the first corner's is. */
function hasHole(gray: Gray, { x, y, size }: Blob): boolean {
  const near = size * 0.08;
  const far = size * 0.33;
  const mean = (spots: readonly (readonly [number, number])[]) =>
    spots.reduce((sum, [dx, dy]) => sum + at(gray, x + dx, y + dy), 0) / spots.length;
  const middle = mean([
    [0, 0],
    [near, 0],
    [-near, 0],
    [0, near],
    [0, -near],
  ]);
  const ring = mean([
    [far, 0],
    [-far, 0],
    [0, far],
    [0, -far],
  ]);
  return middle > ring * 1.6 + 12;
}

type Matrix = readonly number[];

/** The matrix that takes four places to four others, as a camera does. */
function perspective(from: readonly Spot[], to: readonly Spot[]): Matrix | null {
  const rows: number[][] = [];
  from.forEach(({ x, y }, index) => {
    const { x: u, y: v } = to[index] ?? { x: 0, y: 0 };
    rows.push([x, y, 1, 0, 0, 0, -u * x, -u * y, u], [0, 0, 0, x, y, 1, -v * x, -v * y, v]);
  });
  const cell = (row: number, column: number) => rows[row]?.[column] ?? 0;
  for (let column = 0; column < 8; column += 1) {
    let pivot = column;
    for (let row = column + 1; row < 8; row += 1)
      if (Math.abs(cell(row, column)) > Math.abs(cell(pivot, column))) pivot = row;
    if (Math.abs(cell(pivot, column)) < 1e-9) return null;
    const [a, b] = [rows[column] ?? [], rows[pivot] ?? []];
    rows[column] = b;
    rows[pivot] = a;
    for (let row = 0; row < 8; row += 1) {
      if (row === column) continue;
      const factor = cell(row, column) / cell(column, column);
      const line = rows[row] ?? [];
      for (let k = column; k < 9; k += 1) line[k] = (line[k] ?? 0) - factor * cell(column, k);
    }
  }
  return [...Array.from({ length: 8 }, (_, row) => cell(row, 8) / cell(row, row)), 1];
}

function apply(m: Matrix, x: number, y: number): Spot {
  const w = (m[6] ?? 0) * x + (m[7] ?? 0) * y + 1;
  return {
    x: ((m[0] ?? 0) * x + (m[1] ?? 0) * y + (m[2] ?? 0)) / w,
    y: ((m[3] ?? 0) * x + (m[4] ?? 0) * y + (m[5] ?? 0)) / w,
  };
}

/** The middle of the dark pixels in a square around a place, or null when no mark is there. */
function darkMiddle(gray: Gray, around: Spot, reach: number, side: number): Spot | null {
  const x0 = Math.max(0, Math.floor(around.x - reach));
  const x1 = Math.min(gray.width, Math.ceil(around.x + reach));
  const y0 = Math.max(0, Math.floor(around.y - reach));
  const y1 = Math.min(gray.height, Math.ceil(around.y + reach));
  let [low, high] = [255, 0];
  for (let y = y0; y < y1; y += 1) {
    for (let x = x0; x < x1; x += 1) {
      const value = gray.data[y * gray.width + x] ?? 0;
      if (value < low) low = value;
      if (value > high) high = value;
    }
  }
  if (high - low < 40) return null;
  const edge = (low + high) / 2;
  let [count, sumX, sumY] = [0, 0, 0];
  for (let y = y0; y < y1; y += 1) {
    for (let x = x0; x < x1; x += 1) {
      if ((gray.data[y * gray.width + x] ?? 0) >= edge) continue;
      count += 1;
      sumX += x + 0.5;
      sumY += y + 0.5;
    }
  }
  const share = count / (side * side);
  return share > 0.45 && share < 1.7 ? { x: sumX / count, y: sumY / count } : null;
}

const turn = (a: Spot, b: Spot, c: Spot) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
const apart = (a: Spot, b: Spot) => Math.hypot(a.x - b.x, a.y - b.y);

/** Sets of four blobs that can be the corners of a sheet, the largest first. */
function findFrames(blobs: readonly (Blob & { hole: boolean })[]): Spot[][] {
  const solid = blobs.filter((blob) => !blob.hole);
  const found: { corners: Spot[]; area: number }[] = [];
  const alike = (a: number, b: number, most: number) => Math.max(a / b, b / a) < most;
  for (const a of blobs) {
    if (!a.hole) continue;
    for (const c of solid) {
      for (const b of solid) {
        if (b === c || turn(a, b, c) <= 0) continue;
        for (const d of solid) {
          if (d === b || d === c || turn(a, c, d) <= 0) continue;
          if (turn(b, c, d) <= 0 || turn(d, a, b) <= 0) continue;
          const [upper, right, lower, left] = [apart(a, b), apart(b, c), apart(c, d), apart(d, a)];
          if (!alike(upper, lower, 1.6) || !alike(left, right, 1.6)) continue;
          if (!alike((left + right) / (upper + lower), FRAME.height / FRAME.width, 1.45)) continue;
          found.push({ corners: [a, b, c, d], area: (left + right) * (upper + lower) });
        }
      }
    }
  }
  return found
    .sort((one, other) => other.area - one.area)
    .slice(0, 6)
    .map(({ corners }) => corners);
}

/** Where places of the sheet are in the picture, with the bend of the paper taken in. */
export type Place = (x: number, y: number) => Spot;

function placing(gray: Gray, corners: readonly Spot[]): Place | null {
  const matrix = perspective(CORNERS, corners);
  if (!matrix) return null;
  const scale = apart(corners[0] ?? CORNERS[0], corners[1] ?? CORNERS[1]) / FRAME.width;
  // How far each middle mark is from where a flat sheet would have it: top, right, bottom, left.
  const bends = MIDDLES.map((middle) => {
    const flat = apply(matrix, middle.x, middle.y);
    const side = MIDDLE * scale;
    const seen = darkMiddle(gray, flat, side * 1.2, side);
    return seen ? { x: seen.x - flat.x, y: seen.y - flat.y } : { x: 0, y: 0 };
  });
  const [top, right, bottom, left] = bends as [Spot, Spot, Spot, Spot];
  return (x, y) => {
    const flat = apply(matrix, x, y);
    const u = x / FRAME.width;
    const v = y / FRAME.height;
    const alongX = 4 * u * (1 - u);
    const alongY = 4 * v * (1 - v);
    const bend = (axis: "x" | "y") =>
      alongX * (top[axis] * (1 - v) + bottom[axis] * v) +
      alongY * (left[axis] * (1 - u) + right[axis] * u);
    return { x: flat.x + bend("x"), y: flat.y + bend("y") };
  };
}

/** How dark a place is, from 0 for the paper around it to 1 for black. */
function darkness(gray: Gray, place: Place, spot: Spot, radius: number, away: readonly Spot[]) {
  let sum = 0;
  let count = 0;
  for (let i = -3; i <= 3; i += 1) {
    for (let j = -3; j <= 3; j += 1) {
      if (i * i + j * j > 10) continue;
      const seen = place(spot.x + (i * radius) / 4.6, spot.y + (j * radius) / 4.6);
      sum += at(gray, seen.x, seen.y);
      count += 1;
    }
  }
  const paper = away
    .map((by) => {
      const seen = place(spot.x + by.x, spot.y + by.y);
      return at(gray, seen.x, seen.y);
    })
    .sort((a, b) => b - a);
  // The second lightest: one may lie on a print or a stray mark, and one may shine.
  return Math.max(0, 1 - sum / count / Math.max(1, paper[1] ?? 255));
}

const cross = (x: number, y: number): Spot[] => [
  { x, y: 0 },
  { x: -x, y: 0 },
  { x: 0, y },
  { x: 0, y: -y },
];

export interface Found {
  reading: Reading;
  place: Place;
}

/** Reads the sheet in a picture, or gives null when no sheet of ours is seen clearly. */
export function readSheet(gray: Gray): Found | null {
  const small = Math.min(gray.width, gray.height) >= 700 ? halve(gray) : gray;
  const factor = small === gray ? 1 : 2;
  const blobs = findBlobs(small).map((blob) => {
    const full = { x: blob.x * factor, y: blob.y * factor, size: blob.size * factor };
    return { ...full, hole: hasHole(gray, full) };
  });
  for (const frame of findFrames(blobs)) {
    const side =
      (apart(frame[0] ?? CORNERS[0], frame[1] ?? CORNERS[1]) / FRAME.width) * CORNER.size;
    const corners = frame.map((corner) => darkMiddle(gray, corner, side * 0.95, side) ?? corner);
    const place = placing(gray, corners);
    if (!place) continue;
    const cells = codeSpots().map((spot) =>
      darkness(gray, place, spot, 3.6, [
        { x: 0, y: 11 },
        { x: 0, y: -11 },
      ]),
    );
    // Two places for the paper: the lighter one is wanted, which `darkness` takes second.
    const black = Math.max(...cells);
    if (black < 0.35) continue;
    const spec = decodeSpec(cells.map((cell) => cell > black / 2));
    if (spec) return { reading: readMarks(gray, place, spec, corners, black), place };
  }
  return null;
}

function readMarks(gray: Gray, place: Place, spec: Spec, corners: Spot[], black: number): Reading {
  const layout = layoutOf(spec);
  const measure = (bubbles: readonly Bubble[], away: readonly Spot[]) =>
    bubbles.map((bubble) => darkness(gray, place, bubble, bubble.radius, away));
  const answers = layout.answers.map((row) =>
    measure(row, cross(spec.questions === 100 ? 9.75 : 13, 10)),
  );
  const roll = layout.roll.map((column) => measure(column, cross(7.5, 7)));
  const sets = measure(layout.sets, cross(13, 11));
  // An empty circle is a little dark, from its letter and its line. Most circles are empty.
  const all = [...answers.flat(), ...roll.flat()].sort((a, b) => a - b);
  const empty = Math.min(0.2, all[Math.floor(all.length * 0.4)] ?? 0);
  const level = (value: number) => (value - empty) / Math.max(0.2, black - empty);
  /** The circles that are filled, and whether that is beyond doubt. */
  const judge = (values: readonly number[]) => {
    const levels = values.map(level);
    const filled = levels.flatMap((value, index) => (value >= FILLED ? [index] : []));
    const darkest = Math.max(0, ...levels);
    // Beside a dark mark, the remains of one that was rubbed out are no question.
    const unsure = levels.some(
      (value) => value >= Math.max(FAINT, darkest >= FILLED ? darkest * 0.45 : 0) && value < FILLED,
    );
    return { filled, clear: filled.length <= 1 && !unsure };
  };
  const marks = answers.map(judge);
  const set = judge(sets);
  return {
    spec,
    answers: marks.map(({ filled }) => filled.reduce((bits, choice) => bits | (1 << choice), 0)),
    doubts: marks.flatMap(({ clear }, question) => (clear ? [] : [question])),
    roll: roll
      .map((column) => {
        const { filled, clear } = judge(column);
        return clear && filled.length === 1 ? String(filled[0]) : "?";
      })
      .join(""),
    set: set.clear ? (set.filled[0] ?? -1) : -1,
    corners,
  };
}

/** How the straightened picture of a sheet is cut: this much paper around the marks, in points. */
export const EDGE = 14;
export const FLAT_SCALE = 1.6;

/** The sheet as if it lay straight under the camera, for the teacher to look at. */
export function flatten(gray: Gray, place: Place): Gray {
  const width = Math.round((FRAME.width + EDGE * 2) * FLAT_SCALE);
  const height = Math.round((FRAME.height + EDGE * 2) * FLAT_SCALE);
  const data = new Uint8Array(width * height);
  // The place is worked out for every eighth pixel, and is as good as straight in between.
  const step = 8;
  const across = Math.ceil(width / step) + 1;
  const down = Math.ceil(height / step) + 1;
  const grid = new Float64Array(across * down * 2);
  for (let j = 0; j < down; j += 1) {
    for (let i = 0; i < across; i += 1) {
      const seen = place(
        (i * step + 0.5) / FLAT_SCALE - EDGE,
        (j * step + 0.5) / FLAT_SCALE - EDGE,
      );
      grid[(j * across + i) * 2] = seen.x;
      grid[(j * across + i) * 2 + 1] = seen.y;
    }
  }
  const between = (cell: number, u: number, v: number) =>
    ((grid[cell] ?? 0) * (1 - u) + (grid[cell + 2] ?? 0) * u) * (1 - v) +
    ((grid[cell + across * 2] ?? 0) * (1 - u) + (grid[cell + across * 2 + 2] ?? 0) * u) * v;
  for (let y = 0; y < height; y += 1) {
    const v = (y % step) / step;
    const row = Math.floor(y / step) * across;
    for (let x = 0; x < width; x += 1) {
      const cell = (row + Math.floor(x / step)) * 2;
      const u = (x % step) / step;
      data[y * width + x] = at(gray, between(cell, u, v), between(cell + 1, u, v));
    }
  }
  return { width, height, data };
}
