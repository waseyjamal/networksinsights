// For the tests only: a picture of a filled sheet as a phone would take it, drawn from the sheet's own
// places. Tilted, turned, bent, with a shadow, a dark desk, blur, noise and marks of different pencils.

import type { Gray } from "./reader";
import {
  drawSheet,
  FRAME,
  layoutOf,
  PAPERS,
  type Paper,
  type Spec,
  type Spot,
  type Student,
} from "./sheet";

export function random(seed: number) {
  let state = seed;
  return () => {
    state = (state * 1_664_525 + 1_013_904_223) >>> 0;
    return state / 4_294_967_296;
  };
}

/** A mark of a pencil: how grey, how much of the circle, and how far beside it. */
export interface Stroke {
  gray: number;
  size: number;
  dx: number;
  dy: number;
}

export interface Fill {
  spot: Spot & { radius: number };
  stroke: Stroke;
}

export interface Shot {
  width: number;
  height: number;
  seed: number;
  /** Radians, on top of a small one by chance. */
  turn?: number;
  /** How far the middle of the paper is bent up, in points. */
  bend?: number;
  paper?: Paper;
  noise?: number;
}

const plain = {
  measurer: {
    has: () => true,
    width: (text: string, _: unknown, size: number) => text.length * size * 0.5,
  },
  tally: { missing: {} },
};

export function photograph(
  spec: Spec,
  fills: readonly Fill[],
  { width, height, seed, turn = 0, bend = 0, paper = "a4", noise = 5 }: Shot,
  student: Student | null = null,
): Gray {
  const next = random(seed);
  const page = PAPERS[paper];
  const edgeX = (page.width - FRAME.width) / 2;
  const edgeY = (page.height - FRAME.height) / 2;
  // The paper at three dots a point: its squares, its circles and the pencil.
  const dots = 3;
  const w = Math.ceil(page.width * dots);
  const h = Math.ceil(page.height * dots);
  const sheet = new Uint8Array(w * h).fill(236);
  const { marks } = drawSheet(spec, paper, "Test", student, plain);
  const disc = (x: number, y: number, r: number, value: number, hollow = 0) => {
    for (let py = Math.floor((y - r) * dots); py <= (y + r) * dots; py += 1)
      for (let px = Math.floor((x - r) * dots); px <= (x + r) * dots; px += 1) {
        const d = Math.hypot(px / dots - x, py / dots - y);
        if (d <= r && d >= hollow) sheet[py * w + px] = value;
      }
  };
  for (const mark of marks) {
    if (mark.kind !== "rect") continue;
    const value = mark.color === "FFFFFF" ? 236 : 28;
    for (let py = Math.round(mark.y * dots); py < (mark.y + mark.height) * dots; py += 1)
      sheet.fill(
        value,
        py * w + Math.round(mark.x * dots),
        py * w + Math.round((mark.x + mark.width) * dots),
      );
  }
  const layout = layoutOf(spec);
  for (const b of [...layout.answers.flat(), ...layout.roll.flat(), ...layout.sets]) {
    disc(edgeX + b.x, edgeY + b.y, b.radius + 0.4, 95, b.radius - 0.4);
    // The pale letter, as a small cross of its weight.
    disc(edgeX + b.x, edgeY + b.y, 1.7, 185, 0.6);
  }
  const given = [...(student?.roll ?? "")].flatMap((digit, index) => {
    const spot = layout.roll[index]?.[Number(digit)];
    return spot ? [{ spot, stroke: { gray: 28, size: 1, dx: 0, dy: 0 } }] : [];
  });
  for (const { spot, stroke } of [...given, ...fills])
    disc(
      edgeX + spot.x + stroke.dx,
      edgeY + spot.y + stroke.dy,
      spot.radius * stroke.size,
      stroke.gray,
    );

  // The camera: where the four corners of the paper land, by chance.
  const angle = turn + (next() - 0.5) * 0.22;
  const [c, s] = [Math.cos(angle), Math.sin(angle)];
  const spanX = Math.abs(page.width * c) + Math.abs(page.height * s);
  const spanY = Math.abs(page.width * s) + Math.abs(page.height * c);
  const zoom = Math.min(width / spanX, height / spanY) * (0.86 + 0.12 * next());
  const shake = 0.035 * Math.min(width, height);
  const from = [
    [0, 0],
    [page.width, 0],
    [page.width, page.height],
    [0, page.height],
  ] as const;
  const to = from.map(([x, y]) => {
    const px = (x - page.width / 2) * zoom;
    const py = (y - page.height / 2) * zoom;
    return [
      width / 2 + px * c - py * s + (next() - 0.5) * shake,
      height / 2 + px * s + py * c + (next() - 0.5) * shake,
    ] as const;
  });
  const m = inverse(to, from);
  const lightX = (next() - 0.5) * 0.5;
  const lightY = (next() - 0.5) * 0.5;
  const shadowAt = next() * width;
  const shadowSlope = next() - 0.5;
  const shadow = 0.6 + next() * 0.3;
  const sharp = new Float32Array(width * height);
  for (let y = 0; y < height; y += 1)
    for (let x = 0; x < width; x += 1) {
      const q = m[6] * (x + 0.5) + m[7] * (y + 0.5) + 1;
      const px = (m[0] * (x + 0.5) + m[1] * (y + 0.5) + m[2]) / q;
      let py = (m[3] * (x + 0.5) + m[4] * (y + 0.5) + m[5]) / q;
      // A page that arches: every line of print is a little curve.
      const u = px / page.width;
      if (u > 0 && u < 1) py += bend * 4 * u * (1 - u);
      const [ix, iy] = [Math.floor(px * dots), Math.floor(py * dots)];
      const inside = ix >= 0 && iy >= 0 && ix < w && iy < h;
      const light = 0.82 + lightX * (x / width - 0.5) + lightY * (y / height - 0.5);
      const edge = (x + shadowSlope * y - shadowAt) / 25;
      const shade = shadow + (1 - shadow) / (1 + Math.exp(-edge));
      sharp[y * width + x] = (inside ? (sheet[iy * w + ix] ?? 0) : 70) * light * shade;
    }
  // The blur of a lens, along the rows and then down the columns.
  const across = new Float32Array(width * height);
  for (let y = 0; y < height; y += 1)
    for (let x = 0; x < width; x += 1) {
      const p = y * width + x;
      const [a, b, d] = [sharp[x > 0 ? p - 1 : p], sharp[p], sharp[x < width - 1 ? p + 1 : p]];
      across[p] = ((a ?? 0) + (b ?? 0) + (d ?? 0)) / 3;
    }
  const data = new Uint8Array(width * height);
  for (let y = 0; y < height; y += 1)
    for (let x = 0; x < width; x += 1) {
      const p = y * width + x;
      const up = across[y > 0 ? p - width : p] ?? 0;
      const down = across[y < height - 1 ? p + width : p] ?? 0;
      const grain = (next() + next() + next() - 1.5) * 2 * noise;
      data[p] = Math.max(0, Math.min(255, (up + (across[p] ?? 0) + down) / 3 + grain));
    }
  return { width, height, data };
}

type Eight = [number, number, number, number, number, number, number, number];
type Pair = readonly [number, number];

/** Solves the eight numbers of a perspective by plain elimination. */
function inverse(from: readonly Pair[], to: readonly Pair[]): Eight {
  const rows = from.flatMap(([x, y], i) => {
    const [u, v] = to[i] as Pair;
    return [
      [x, y, 1, 0, 0, 0, -u * x, -u * y, u],
      [0, 0, 0, x, y, 1, -v * x, -v * y, v],
    ];
  }) as number[][];
  for (let c = 0; c < 8; c += 1) {
    const p = rows
      .slice(c)
      .reduce(
        (best, row, i) =>
          Math.abs(row[c] as number) > Math.abs((rows[best] as number[])[c] as number)
            ? c + i
            : best,
        c,
      );
    [rows[c], rows[p]] = [rows[p] as number[], rows[c] as number[]];
    const pivot = rows[c] as number[];
    for (const [r, row] of rows.entries()) {
      if (r === c) continue;
      const f = (row[c] as number) / (pivot[c] as number);
      for (let k = c; k < 9; k += 1) row[k] = (row[k] as number) - f * (pivot[k] as number);
    }
  }
  return rows.map((row, i) => (row[8] as number) / (row[i] as number)) as Eight;
}
