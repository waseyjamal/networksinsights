import { flattenOutline, type GlyphCommand } from "@networksinsights/tool-sdk/glyph-outlines";

// The lines a pen follows (ADR 0092). A font describes a letter by the edge of its ink; a child who
// traces it needs the line down the middle. The letter is drawn on a grid, its ink is thinned to a
// line one square wide (the algorithm of Zhang and Suen, 1984), and that line is followed and
// smoothed. What the thinning loses, such as the small knob of म, is found again and drawn as a ring.
// A letter whose ink is still not covered says so, and the worksheet then shows it in grey. Pure.

/** Squares to an em: fine enough for the thinnest font used here, whose lines are 8 squares wide. */
const GRID = 320;
/** Half the width of a thin font's lines is less than this many squares. */
const THIN = 6;

/** A circle in ems. */
export interface Round {
  x: number;
  y: number;
  r: number;
}

export interface GlyphStrokes {
  /** Lines as [x0, y0, x1, y1, …] in ems, y going up. */
  lines: number[][];
  /** Small rings for the knobs of a letter, in ems. */
  rings: Round[];
  /** Round dots, such as that of an i or an anusvara, with the size of their ink. */
  dots: Round[];
  /** Half the width of the letter's own lines, in ems. */
  half: number;
  /** False when some ink lies away from every line. */
  whole: boolean;
}

interface Grid {
  cells: Uint8Array;
  width: number;
  height: number;
  /** The place of the first square, in squares. */
  left: number;
  bottom: number;
}

/** The ink of closed outlines on a grid, by the non-zero rule, with an empty edge around it. */
function inkOf(outlines: readonly number[][]): Grid {
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const line of outlines)
    for (let i = 0; i < line.length; i += 2) {
      const [x = 0, y = 0] = [line[i], line[i + 1]];
      x0 = Math.min(x0, x);
      x1 = Math.max(x1, x);
      y0 = Math.min(y0, y);
      y1 = Math.max(y1, y);
    }
  const left = Math.floor(x0) - 2;
  const bottom = Math.floor(y0) - 2;
  const width = Math.ceil(x1) - left + 3;
  const height = Math.ceil(y1) - bottom + 3;
  const cells = new Uint8Array(width * height);
  const rows: { x: number; way: number }[][] = Array.from({ length: height }, () => []);
  for (const line of outlines) {
    const count = line.length / 2;
    for (let i = 0; i < count; i++) {
      const next = (i + 1) % count;
      const [ax = 0, ay = 0, bx = 0, by = 0] = [
        line[2 * i],
        line[2 * i + 1],
        line[2 * next],
        line[2 * next + 1],
      ];
      if (ay === by) continue;
      const [low, high] = ay < by ? [ay, by] : [by, ay];
      const from = Math.ceil(low - bottom - 0.5);
      for (let row = from; row + bottom + 0.5 < high; row++) {
        const y = row + bottom + 0.5;
        rows[row]?.push({ x: ax + ((y - ay) / (by - ay)) * (bx - ax), way: by > ay ? 1 : -1 });
      }
    }
  }
  rows.forEach((hits, row) => {
    hits.sort((a, b) => a.x - b.x);
    let wind = 0;
    for (let i = 0; i + 1 < hits.length; i++) {
      wind += hits[i]?.way ?? 0;
      if (wind === 0) continue;
      const from = Math.max(0, Math.ceil((hits[i]?.x ?? 0) - left - 0.5));
      const to = Math.floor((hits[i + 1]?.x ?? 0) - left - 0.5);
      if (to >= from) cells.fill(1, row * width + from, row * width + to + 1);
    }
  });
  return { cells, width, height, left, bottom };
}

/** How far each square is from the nearest one that is `target`, in squares (3-4 chamfer). */
function distances({ cells, width, height }: Grid, target: 0 | 1): Float32Array {
  const far = new Float32Array(cells.length).fill(1e6);
  for (let i = 0; i < cells.length; i++) if (cells[i] === target) far[i] = 0;
  const near = (i: number, from: number, step: number) => {
    const value = (far[from] ?? 1e6) + step;
    if (value < (far[i] ?? 0)) far[i] = value;
  };
  for (let y = 1; y < height; y++)
    for (let x = 1; x < width - 1; x++) {
      const i = y * width + x;
      near(i, i - 1, 1);
      near(i, i - width, 1);
      near(i, i - width - 1, 4 / 3);
      near(i, i - width + 1, 4 / 3);
    }
  for (let y = height - 2; y >= 0; y--)
    for (let x = width - 2; x > 0; x--) {
      const i = y * width + x;
      near(i, i + 1, 1);
      near(i, i + width, 1);
      near(i, i + width + 1, 4 / 3);
      near(i, i + width - 1, 4 / 3);
    }
  return far;
}

/** Takes squares off the edges of the ink until a line one square wide is left. */
function thin({ cells, width }: Grid): void {
  // Around a square, clockwise from the one above it.
  const around = [width, width + 1, 1, 1 - width, -width, -width - 1, -1, width - 1];
  // For each of the 256 surroundings: may the square go in the first step, and in the second?
  const rules = new Uint8Array(256);
  for (let code = 0; code < 256; code++) {
    const on = (bit: number) => (code >> (bit & 7)) & 1;
    let count = 0;
    let turns = 0;
    for (let bit = 0; bit < 8; bit++) {
      count += on(bit);
      if (!on(bit) && on(bit + 1)) turns++;
    }
    if (count < 2 || count > 6 || turns !== 1) continue;
    const [up, right, down, left] = [on(0), on(2), on(4), on(6)];
    if (!(up && right && down) && !(right && down && left)) rules[code] = 1;
    if (!(up && right && left) && !(up && down && left)) rules[code] = (rules[code] ?? 0) | 2;
  }
  let ink: number[] = [];
  for (let i = 0; i < cells.length; i++) if (cells[i]) ink.push(i);
  for (let changed = true; changed; ) {
    changed = false;
    for (const step of [1, 2]) {
      const gone: number[] = [];
      for (const i of ink) {
        let code = 0;
        for (let bit = 0; bit < 8; bit++) if (cells[i + (around[bit] ?? 0)]) code |= 1 << bit;
        if ((rules[code] ?? 0) & step) gone.push(i);
      }
      if (gone.length === 0) continue;
      changed = true;
      for (const i of gone) cells[i] = 0;
      ink = ink.filter((i) => cells[i]);
    }
  }
}

/** The squares of a thinned line that touch `i`: a corner only where no side joins the two. */
function neighbours({ cells, width }: Grid, i: number): number[] {
  const out: number[] = [];
  for (const step of [width, 1, -width, -1]) if (cells[i + step]) out.push(i + step);
  for (const side of [-1, 1])
    for (const up of [-width, width])
      if (cells[i + up + side] && !cells[i + up] && !cells[i + side]) out.push(i + up + side);
  return out;
}

/** Follows the thinned lines from end to end and crossing to crossing, each once. */
function follow(grid: Grid): number[][] {
  const { cells } = grid;
  const count = cells.length;
  const line: number[] = [];
  for (let i = 0; i < count; i++) if (cells[i]) line.push(i);
  const joins = new Map(line.map((i) => [i, neighbours(grid, i)]));
  const of = (i: number) => joins.get(i) ?? [];
  const used = new Set<number>();
  const key = (a: number, b: number) => (a < b ? a * count + b : b * count + a);
  const walks: number[][] = [];
  const walk = (start: number, second: number) => {
    const path = [start, second];
    used.add(key(start, second));
    let [before, here] = [start, second];
    while (here !== start && of(here).length === 2) {
      const next = of(here).find((one) => one !== before);
      if (typeof next === "undefined" || used.has(key(here, next))) break;
      used.add(key(here, next));
      path.push(next);
      [before, here] = [here, next];
    }
    walks.push(path);
  };
  // Lines with ends first; what is left after them are closed rings.
  for (const ends of [true, false])
    for (const i of line)
      if ((of(i).length !== 2) === ends)
        for (const next of of(i)) if (!used.has(key(i, next))) walk(i, next);
  for (const i of line) if (of(i).length === 0) walks.push([i]);
  return walks;
}

/** The way a path leaves its first square, looking `reach` squares ahead. */
function wayOut(path: readonly number[], width: number, reach: number): [number, number] {
  const [from = 0, to = 0] = [path[0], path[Math.min(path.length - 1, Math.max(1, reach))]];
  const [dx, dy] = [
    (to % width) - (from % width),
    Math.floor(to / width) - Math.floor(from / width),
  ];
  const length = Math.hypot(dx, dy) || 1;
  return [dx / length, dy / length];
}

/**
 * Rubs out the short side lines that thinning leaves where the ink has a corner: those that stay
 * inside the ink of their crossing, and those that run into the point where two strokes meet
 * sharply, as in M and W. The short arms of f and t are longer or lie across, so they stay.
 */
function prune(grid: Grid, depth: Float32Array, half: number): number[][] {
  let walks = follow(grid);
  for (let pass = 0; pass < 2; pass++) {
    const gone: number[] = [];
    for (const path of walks) {
      const [first = 0, last = 0] = [path[0], path.at(-1)];
      const [a, b] = [neighbours(grid, first).length, neighbours(grid, last).length];
      if ((a === 1) === (b === 1)) continue;
      const crossing = a === 1 ? last : first;
      // In a thin font such a line is so short that it only makes a corner pointed, as it should be.
      const thick = half > THIN;
      let short = path.length <= 1.5 * (thick ? (depth[crossing] ?? 0) : half) + 1;
      if (!short && thick && path.length <= 2.8 * half) {
        const others = walks.flatMap((other) =>
          other === path
            ? []
            : [
                ...(other[0] === crossing ? [other] : []),
                ...(other.at(-1) === crossing ? [[...other].reverse()] : []),
              ],
        );
        const [one, two] = others.map((other) => wayOut(other, grid.width, Math.round(3 * half)));
        // Less than 65 degrees between them.
        short = others.length === 2 && !!one && !!two && one[0] * two[0] + one[1] * two[1] > 0.42;
      }
      if (short) gone.push(...path.filter((i) => i !== crossing));
    }
    if (gone.length === 0) break;
    for (const i of gone) grid.cells[i] = 0;
    walks = follow(grid);
  }
  return walks;
}

/** A line of points, each moved a little towards its neighbours; the ends stay. */
function smooth(line: number[], times: number): number[] {
  let from = line;
  for (let round = 0; round < times; round++) {
    const to = from.slice();
    for (let i = 2; i + 3 < from.length; i++)
      to[i] = ((from[i - 2] ?? 0) + 2 * (from[i] ?? 0) + (from[i + 2] ?? 0)) / 4;
    from = to;
  }
  return from;
}

/** Leaves out the points a straight line does without (Douglas and Peucker), within `slack`. */
export function simplify(line: readonly number[], slack: number): number[] {
  const last = line.length / 2 - 1;
  if (last < 2) return [...line];
  const keep = new Uint8Array(last + 1);
  keep[0] = 1;
  keep[last] = 1;
  const todo: [number, number][] = [[0, last]];
  for (let part = todo.pop(); part; part = todo.pop()) {
    const [from, to] = part;
    const [ax = 0, ay = 0, bx = 0, by = 0] = [
      line[2 * from],
      line[2 * from + 1],
      line[2 * to],
      line[2 * to + 1],
    ];
    const length = Math.hypot(bx - ax, by - ay);
    let [most, at] = [slack, -1];
    for (let i = from + 1; i < to; i++) {
      const [dx, dy] = [(line[2 * i] ?? 0) - ax, (line[2 * i + 1] ?? 0) - ay];
      const away =
        length === 0 ? Math.hypot(dx, dy) : Math.abs(dx * (by - ay) - dy * (bx - ax)) / length;
      if (away > most) [most, at] = [away, i];
    }
    if (at < 0) continue;
    keep[at] = 1;
    todo.push([from, at], [at, to]);
  }
  return line.filter((_, i) => keep[i >> 1] === 1);
}

const median = (values: number[]) => values.sort((a, b) => a - b)[values.length >> 1] ?? 0;

const ROUND = (width: number) => [
  1,
  -1,
  width,
  -width,
  width + 1,
  width - 1,
  1 - width,
  -1 - width,
];

/** Squares that hang together, as lists of squares; takes them out of `from`. */
function groups(from: Set<number>, width: number): number[][] {
  const out: number[][] = [];
  while (from.size > 0) {
    const [first = 0] = from;
    const group = [first];
    from.delete(first);
    for (const i of group)
      for (const step of ROUND(width)) if (from.delete(i + step)) group.push(i + step);
    out.push(group);
  }
  return out;
}

/** The parts of a line that lie outside a ring. */
function outside(line: readonly number[], { x, y, r }: Round): number[][] {
  const parts: number[][] = [[]];
  for (let i = 0; i + 1 < line.length; i += 2) {
    const [px = 0, py = 0] = [line[i], line[i + 1]];
    if (Math.hypot(px - x, py - y) >= r) parts.at(-1)?.push(px, py);
    else if (parts.at(-1)?.length) parts.push([]);
  }
  return parts.filter((part) => part.length > 2);
}

/** Takes the parts of the ink that are round dots out of the grid, and gives their places. */
function takeDots(grid: Grid, depth: Float32Array): Round[] {
  const { cells, width } = grid;
  const ink = new Set<number>();
  for (let i = 0; i < cells.length; i++) if (cells[i]) ink.add(i);
  const dots: Round[] = [];
  for (const group of groups(ink, width)) {
    const columns = group.map((i) => i % width);
    const rows = group.map((i) => Math.floor(i / width));
    const ends = (values: number[]) =>
      values.reduce<[number, number]>(
        ([a, b], v) => [Math.min(a, v), Math.max(b, v)],
        [Infinity, -Infinity],
      );
    const [left, right] = ends(columns);
    const [bottom, top] = ends(rows);
    const deepest = group.reduce((most, i) => Math.max(most, depth[i] ?? 0), 0);
    // As wide as high, and as deep as a disc or a square of that size.
    const [wide, high] = [right - left + 1, top - bottom + 1];
    if (Math.max(wide, high) > 1.35 * Math.min(wide, high) || deepest < 0.36 * Math.max(wide, high))
      continue;
    for (const i of group) cells[i] = 0;
    dots.push({ x: (left + right) / 2, y: (bottom + top) / 2, r: (wide + high) / 4 });
  }
  return dots;
}

/**
 * Ends a line straight: thinning turns the last part of a stroke into one of the corners of its end.
 * That part comes off, and the line goes on as it was going until it is near the edge of the ink.
 */
function straightEnd(
  line: number[],
  half: number,
  depthAt: (x: number, y: number) => number,
): number[] {
  // The free end is the last point here.
  let cut = line.length / 2 - 1;
  let gone = 0;
  const x = (i: number) => line[2 * i] ?? 0;
  const y = (i: number) => line[2 * i + 1] ?? 0;
  while (cut > 0 && gone < 1.3 * half) {
    gone += Math.hypot(x(cut) - x(cut - 1), y(cut) - y(cut - 1));
    cut--;
  }
  let back = cut;
  let seen = 0;
  while (back > 0 && seen < 2 * half) {
    seen += Math.hypot(x(back) - x(back - 1), y(back) - y(back - 1));
    back--;
  }
  // Too short to know where it was going.
  if (seen < half) return line;
  const [dx, dy] = [(x(cut) - x(back)) / seen, (y(cut) - y(back)) / seen];
  const kept = line.slice(0, 2 * cut + 2);
  let [px, py] = [x(cut), y(cut)];
  for (let step = 0; step < 6 * half; step++) {
    if (depthAt(px + dx, py + dy) < 0.45 * half) break;
    px += dx;
    py += dy;
    kept.push(px, py);
  }
  return kept;
}

const turned = (line: number[]) => {
  const out: number[] = [];
  for (let i = line.length - 2; i >= 0; i -= 2) out.push(line[i] ?? 0, line[i + 1] ?? 0);
  return out;
};

/**
 * The pen lines of one letter form, from its outline in units of the font. `knobs` is for Devanagari,
 * whose letters have small round ends that thinning loses.
 */
export function glyphStrokes(
  commands: readonly GlyphCommand[],
  unitsPerEm: number,
  knobs: boolean,
): GlyphStrokes {
  const scale = GRID / unitsPerEm;
  const outlines = flattenOutline(commands, unitsPerEm / 80).map((line) =>
    line.map((value) => value * scale),
  );
  if (outlines.length === 0) return { lines: [], rings: [], dots: [], half: 0, whole: true };
  const grid = inkOf(outlines);
  const { width, left, bottom } = grid;
  const depth = distances(grid, 0);
  const dots = takeDots(grid, depth);
  const ink = grid.cells.slice();
  thin(grid);
  const lineSquares = () => {
    const out: number[] = [];
    for (let i = 0; i < ink.length; i++) if (grid.cells[i]) out.push(i);
    return out;
  };
  const half = median(lineSquares().map((i) => depth[i] ?? 0));
  const walks = prune(grid, depth, half);
  const onLine = lineSquares();
  const column = (i: number) => i % width;
  const row = (i: number) => Math.floor(i / width);
  const depthAt = (x: number, y: number) => depth[Math.round(y) * width + Math.round(x)] ?? 0;

  let lines = walks.map((path) => {
    let line = smooth(
      path.flatMap((i) => [column(i), row(i)]),
      6,
    );
    const [first = 0, last = 0] = [path[0], path.at(-1)];
    if (first === last) return line;
    if (neighbours(grid, last).length === 1) line = straightEnd(line, half, depthAt);
    if (neighbours(grid, first).length === 1)
      line = turned(straightEnd(turned(line), half, depthAt));
    return line;
  });

  // Ink too far from the lines to be the width of a pen: a knob that was thinned away.
  const rings: Round[] = [];
  const lost = knobs ? farFrom(grid, ink, onLine, 1.6 * half + 1.5) : new Set<number>();
  for (const group of groups(lost, width)) {
    // From the lost part up to where the ink is deepest: the middle of the knob.
    let centre = group.reduce((best, i) => ((depth[i] ?? 0) > (depth[best] ?? 0) ? i : best));
    for (let moved = true; moved; ) {
      moved = false;
      for (const step of ROUND(width))
        if ((depth[centre + step] ?? 0) > (depth[centre] ?? 0)) {
          centre += step;
          moved = true;
          break;
        }
    }
    const radius = depth[centre] ?? 0;
    const [x, y] = [column(centre), row(centre)];
    if (radius <= 1.9 * half || rings.some((ring) => Math.hypot(ring.x - x, ring.y - y) < radius))
      continue;
    const ring = { x, y, r: Math.max(radius - half * 0.6, 0.6 * radius) };
    rings.push(ring);
    lines = lines.flatMap((line) => outside(line, ring));
    // The knob hangs on the letter: a short line joins it when it would float.
    const near = onLine.reduce(
      (best, i) => {
        const reach = Math.hypot(column(i) - x, row(i) - y);
        return reach < best.reach ? { i, reach } : best;
      },
      { i: 0, reach: Infinity },
    );
    if (near.reach - ring.r > half && near.reach < Infinity) {
      const part = ring.r / near.reach;
      const [toX, toY] = [column(near.i), row(near.i)];
      lines.push([toX, toY, x + (toX - x) * part, y + (toY - y) * part]);
    }
  }

  // The last word: is every part of the ink near something that will be drawn?
  const drawn: number[] = [];
  const mark = (x: number, y: number) => drawn.push(Math.round(y) * width + Math.round(x));
  for (const line of lines)
    for (let i = 0; i + 3 < line.length; i += 2) {
      const [ax = 0, ay = 0, bx = 0, by = 0] = line.slice(i, i + 4);
      const steps = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay)));
      for (let step = 0; step <= steps; step++)
        mark(ax + ((bx - ax) * step) / steps, ay + ((by - ay) * step) / steps);
    }
  for (const { x, y, r } of rings)
    for (let turn = 0; turn < 24; turn++)
      mark(x + r * Math.cos((turn * Math.PI) / 12), y + r * Math.sin((turn * Math.PI) / 12));
  // The point of a sharp corner may stay further off than half a pen.
  const whole = farFrom(grid, ink, drawn, 3.2 * half + 3).size === 0;

  const em = (value: number, from: number) => (value + from + 0.5) / GRID;
  const round = ({ x, y, r }: Round) => ({ x: em(x, left), y: em(y, bottom), r: r / GRID });
  return {
    lines: lines.map((line) =>
      simplify(
        line.map((value, i) => em(value, i % 2 === 0 ? left : bottom)),
        0.0012,
      ),
    ),
    rings: rings.map(round),
    dots: dots.map(round),
    half: half / GRID,
    whole,
  };
}

/** The squares of ink more than `reach` away from every square of `line`. */
function farFrom(grid: Grid, ink: Uint8Array, line: readonly number[], reach: number): Set<number> {
  const cells = new Uint8Array(ink.length);
  for (const i of line) cells[i] = 1;
  const away = distances({ ...grid, cells }, 1);
  const far = new Set<number>();
  for (let i = 0; i < ink.length; i++) if (ink[i] && (away[i] ?? 0) > reach) far.add(i);
  return far;
}
