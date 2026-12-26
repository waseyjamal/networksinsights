// Pure logic of "Photo to Lithophane STL" (ADR 0099): how bright a spot is, how thick the plastic gets
// there, and the closed solid a 3D printer makes of it, with no DOM, no network and no top-level
// statements (docs/tool-contract.md). The page decodes the photo and hands its pixels over; worker.ts
// calls `makeStl`.

import { shrinkPixels } from "@networksinsights/tool-sdk/picture-input";

export const SHAPES = {
  flat: "Flat panel",
  curved: "Curved panel",
  cylinder: "Cylinder, for a lamp",
} as const;
export type Shape = keyof typeof SHAPES;
export const SHAPE_IDS = Object.keys(SHAPES) as [Shape, ...Shape[]];

export interface Settings {
  shape: Shape;
  /** Millimetres; on a curved shape, measured along the curve. The height follows the photo. */
  width: number;
  /** The thickness of the brightest and of the darkest spot, in millimetres. */
  thin: number;
  thick: number;
  /** A solid edge this wide around the photo, in millimetres; 0 for none. */
  frame: number;
  /** How far the curved panel bends, in degrees. */
  bend: number;
  /** The distance between two points of the surface, in millimetres. */
  detail: number;
  /** From -50 to 50 each. */
  brightness: number;
  contrast: number;
  /** For a print that is looked at from its smooth side. */
  mirror: boolean;
}

/** Defaults in the middle of what printing guides suggest (ADR 0099 lists them). */
export const DEFAULTS: Settings = {
  shape: "flat",
  width: 100,
  thin: 0.8,
  thick: 3,
  frame: 3,
  bend: 90,
  detail: 0.3,
  brightness: 0,
  contrast: 0,
  mirror: false,
};

export const RANGES = {
  width: { min: 20, max: 400, label: "The width" },
  thin: { min: 0.4, max: 3, label: "The thinnest part" },
  thick: { min: 1, max: 10, label: "The thickest part" },
  frame: { min: 0, max: 20, label: "The frame" },
  bend: { min: 10, max: 180, label: "The bend" },
  detail: { min: 0.1, max: 1, label: "The distance between points" },
  brightness: { min: -50, max: 50, label: "The brightness" },
  contrast: { min: -50, max: 50, label: "The contrast" },
} as const;
export type RangeKey = keyof typeof RANGES;

/** Two million triangles make a file of 100 MB, about what slicing programs still open with ease. */
export const MAX_TRIANGLES = 2_000_000;
export const MAX_HEIGHT = 500;

export const MESSAGES = {
  range: (label: string, min: number, max: number) => `${label} must be from ${min} to ${max}.`,
  order: "The thickest part must be at least 0.4 mm thicker than the thinnest one.",
  frame: "The frame leaves no room for the photo. Make it narrower.",
  tall: `The panel would be taller than ${MAX_HEIGHT} mm. Make it narrower, or crop the photo.`,
  round: "This cylinder is too narrow for walls this thick. Make it wider.",
  heavy:
    "This would make more than 2 million triangles. Choose a larger distance between points, or a smaller panel.",
  failed: "The model could not be made. Try again.",
} as const;

export type Problems = Partial<Record<RangeKey | "whole", string>>;

export interface Plan {
  /** Millimetres; the width is measured along the curve. */
  width: number;
  height: number;
  /** Points across and up. */
  columns: number;
  rows: number;
  triangles: number;
  bytes: number;
  /** The space the print takes, in millimetres: across, deep, high. */
  size: { x: number; y: number; z: number };
}

const TURN = Math.PI * 2;

/** The angle the surface spans and the radius of its smooth back. */
function curveOf(settings: Settings): { angle: number; radius: number } {
  if (settings.shape === "flat") return { angle: 0, radius: 0 };
  const angle = settings.shape === "cylinder" ? TURN : (settings.bend * Math.PI) / 180;
  // The width is that of the photo on the middle of the wall.
  return { angle, radius: settings.width / angle - (settings.thin + settings.thick) / 4 };
}

export function checkSettings(settings: Settings, photo: { width: number; height: number }) {
  const problems: Problems = {};
  for (const key of Object.keys(RANGES) as RangeKey[]) {
    const { min, max, label } = RANGES[key];
    const value = settings[key];
    if (key === "bend" && settings.shape !== "curved") continue;
    if (!Number.isFinite(value) || value < min || value > max)
      problems[key] = MESSAGES.range(label, min, max);
  }
  if (Object.keys(problems).length > 0) return { problems, plan: null };
  const plan = planOf(settings, photo);
  if (settings.thick - settings.thin < 0.4 - 1e-9) problems.thick = MESSAGES.order;
  else if (photoWidth(settings) < settings.width / 4 || plan.height - 2 * settings.frame < 5)
    problems.frame = MESSAGES.frame;
  else if (plan.height > MAX_HEIGHT) problems.whole = MESSAGES.tall;
  else if (settings.shape !== "flat" && curveOf(settings).radius < settings.thick * 2)
    problems.whole = MESSAGES.round;
  else if (plan.triangles > MAX_TRIANGLES) problems.whole = MESSAGES.heavy;
  return { problems, plan: Object.keys(problems).length > 0 ? null : plan };
}

/** A cylinder has no left and right edge, so its frame is only at the top and the bottom. */
const sideFrame = (settings: Settings) => (settings.shape === "cylinder" ? 0 : settings.frame);
const photoWidth = (settings: Settings) => settings.width - 2 * sideFrame(settings);

export function planOf(settings: Settings, photo: { width: number; height: number }): Plan {
  const { width, detail, frame } = settings;
  const height = (photoWidth(settings) * photo.height) / photo.width + 2 * frame;
  const across = Math.max(8, Math.round(width / detail));
  const rows = Math.max(8, Math.round(height / detail)) + 1;
  // Around a cylinder the last point is the first one again.
  const closed = settings.shape === "cylinder";
  const columns = closed ? across : across + 1;
  const triangles = trianglesOf(columns, rows, closed);
  const { angle, radius } = curveOf(settings);
  const outside = radius + settings.thick;
  const half = Math.min(angle, Math.PI) / 2;
  const size =
    settings.shape === "flat"
      ? { x: width, y: settings.thick, z: height }
      : closed
        ? { x: 2 * outside, y: 2 * outside, z: height }
        : { x: 2 * outside * Math.sin(half), y: outside - radius * Math.cos(half), z: height };
  return { width, height, columns, rows, triangles, bytes: 84 + 50 * triangles, size };
}

/** Front and back, the bottom and the top, and the two sides of a panel. */
function trianglesOf(columns: number, rows: number, closed: boolean): number {
  const across = closed ? columns : columns - 1;
  const front = 2 * across * (rows - 1);
  // The back is straight from bottom to top, so one strip a column does. The two outer strips of a
  // panel also meet every point of its sides.
  const back = closed ? 2 * across : 2 * across + 2 * (rows - 2);
  const ends = 2 * 2 * across;
  const sides = closed ? 0 : 2 * 2 * (rows - 1);
  return front + back + ends + sides;
}

/** How bright each point is, from 0 (black) to 1 (white), with the settings applied. */
export function lightOf(
  pixels: ArrayLike<number>,
  settings: Pick<Settings, "brightness" | "contrast">,
): Float32Array<ArrayBuffer> {
  const out = new Float32Array(pixels.length / 4);
  const steep = settings.contrast >= 0 ? 1 + settings.contrast / 25 : 1 + settings.contrast / 100;
  const lift = settings.brightness / 100;
  for (let index = 0; index < out.length; index++) {
    const at = index * 4;
    const alpha = (pixels[at + 3] ?? 255) / 255;
    const luma =
      (0.2126 * (pixels[at] ?? 0) +
        0.7152 * (pixels[at + 1] ?? 0) +
        0.0722 * (pixels[at + 2] ?? 0)) /
      255;
    // What is see-through in the photo counts as white: light comes through.
    const seen = luma * alpha + 1 - alpha;
    out[index] = Math.min(1, Math.max(0, (seen - 0.5) * steep + 0.5 + lift));
  }
  return out;
}

/** The thickness at every point of the surface, row by row from the top, the frame included. */
export function thicknessMap(
  photo: { data: ArrayLike<number>; width: number; height: number },
  settings: Settings,
): { plan: Plan; map: Float32Array<ArrayBuffer> } {
  const plan = planOf(settings, photo);
  const { columns, rows } = plan;
  const { thin, thick, frame } = settings;
  const closed = settings.shape === "cylinder";
  const stepX = plan.width / (closed ? columns : columns - 1);
  const stepY = plan.height / (rows - 1);
  const side = sideFrame(settings) > 0 ? Math.max(1, Math.round(frame / stepX)) : 0;
  const end = frame > 0 ? Math.max(1, Math.round(frame / stepY)) : 0;
  const inner = { width: Math.max(1, columns - 2 * side), height: Math.max(1, rows - 2 * end) };
  const small = shrinkPixels(photo.data, photo.width, photo.height, inner.width, inner.height);
  const light = lightOf(small, settings);
  const map = new Float32Array(columns * rows).fill(thick);
  for (let row = 0; row < inner.height; row++)
    for (let column = 0; column < inner.width; column++) {
      const from = settings.mirror ? inner.width - 1 - column : column;
      const bright = light[row * inner.width + from] ?? 0;
      map[(row + end) * columns + column + side] = thin + (thick - thin) * (1 - bright);
    }
  return { plan, map };
}

/** Writes triangles as a binary STL: an 80-byte header, the count, then 50 bytes each. */
function stlWriter(triangles: number, title: string) {
  const bytes = new Uint8Array(new ArrayBuffer(84 + triangles * 50));
  const view = new DataView(bytes.buffer);
  // A header that begins with "solid" would be taken for the text kind of STL.
  bytes.set(new TextEncoder().encode(title).subarray(0, 80));
  view.setUint32(80, triangles, true);
  let at = 84;
  const points = new Float64Array(9);
  return {
    bytes,
    written: () => (at - 84) / 50,
    add(
      ax: number,
      ay: number,
      az: number,
      bx: number,
      by: number,
      bz: number,
      cx: number,
      cy: number,
      cz: number,
    ) {
      points[0] = ax;
      points[1] = ay;
      points[2] = az;
      points[3] = bx;
      points[4] = by;
      points[5] = bz;
      points[6] = cx;
      points[7] = cy;
      points[8] = cz;
      const [ux, uy, uz] = [bx - ax, by - ay, bz - az];
      const [vx, vy, vz] = [cx - ax, cy - ay, cz - az];
      const nx = uy * vz - uz * vy;
      const ny = uz * vx - ux * vz;
      const nz = ux * vy - uy * vx;
      const long = Math.hypot(nx, ny, nz) || 1;
      view.setFloat32(at, nx / long, true);
      view.setFloat32(at + 4, ny / long, true);
      view.setFloat32(at + 8, nz / long, true);
      for (let index = 0; index < 9; index++)
        view.setFloat32(at + 12 + index * 4, points[index] ?? 0, true);
      at += 50;
    },
  };
}

/**
 * The lithophane as a closed solid that stands on its lower edge: x goes to the right as seen from the
 * side with the relief, y towards the back, z up. Every edge belongs to exactly two triangles.
 */
export function makeStl(
  photo: { data: ArrayLike<number>; width: number; height: number },
  settings: Settings,
): { bytes: Uint8Array<ArrayBuffer>; plan: Plan } {
  const { plan, map } = thicknessMap(photo, settings);
  const { columns, rows, width, height } = plan;
  const closed = settings.shape === "cylinder";
  const { angle, radius } = curveOf(settings);
  const out = stlWriter(
    plan.triangles,
    "Lithophane made with networksinsights.com, in millimetres",
  );
  const last = rows - 1;

  // Where a column stands: its foot on the smooth back, and the way out towards the relief.
  const footX = new Float64Array(columns);
  const footY = new Float64Array(columns);
  const outX = new Float64Array(columns);
  const outY = new Float64Array(columns);
  for (let column = 0; column < columns; column++) {
    if (angle === 0) {
      footX[column] = (column * width) / (columns - 1);
      outY[column] = -1;
      continue;
    }
    const part = closed ? column / columns : column / (columns - 1);
    const turn = (part - 0.5) * angle;
    outX[column] = Math.sin(turn);
    outY[column] = -Math.cos(turn);
    footX[column] = radius * Math.sin(turn);
    footY[column] = -radius * Math.cos(turn);
  }
  const up = (row: number) => (row * height) / last;
  // `row` counts from the bottom here, while the map counts from the top.
  const thick = (column: number, row: number) => map[(last - row) * columns + column] ?? 0;
  const fx = (column: number, row: number) =>
    (footX[column] ?? 0) + (outX[column] ?? 0) * thick(column, row);
  const fy = (column: number, row: number) =>
    (footY[column] ?? 0) + (outY[column] ?? 0) * thick(column, row);
  const bx = (column: number) => footX[column] ?? 0;
  const by = (column: number) => footY[column] ?? 0;

  const strips = closed ? columns : columns - 1;
  for (let column = 0; column < strips; column++) {
    const next = (column + 1) % columns;
    for (let row = 0; row < last; row++) {
      const [low, high] = [up(row), up(row + 1)];
      const [ax, ay] = [fx(column, row), fy(column, row)];
      const [cx, cy] = [fx(next, row + 1), fy(next, row + 1)];
      out.add(ax, ay, low, fx(next, row), fy(next, row), low, cx, cy, high);
      out.add(ax, ay, low, cx, cy, high, fx(column, row + 1), fy(column, row + 1), high);
    }
    // The bottom and the top, between the relief and the back.
    out.add(bx(column), by(column), 0, bx(next), by(next), 0, fx(next, 0), fy(next, 0), 0);
    out.add(
      bx(column),
      by(column),
      0,
      fx(next, 0),
      fy(next, 0),
      0,
      fx(column, 0),
      fy(column, 0),
      0,
    );
    const [tx, ty] = [fx(next, last), fy(next, last)];
    out.add(bx(column), by(column), height, tx, ty, height, bx(next), by(next), height);
    const [hx, hy] = [fx(column, last), fy(column, last)];
    out.add(bx(column), by(column), height, hx, hy, height, tx, ty, height);
    // The back. An outer strip of a panel meets every point of the side wall there.
    const first = !closed && column === 0;
    const final = !closed && column === strips - 1;
    const [x0, y0, x1, y1] = [bx(column), by(column), bx(next), by(next)];
    if (first) {
      for (let row = 0; row < last; row++) out.add(x1, y1, 0, x0, y0, up(row), x0, y0, up(row + 1));
      out.add(x1, y1, 0, x0, y0, height, x1, y1, height);
    } else if (final) {
      for (let row = 0; row < last; row++) out.add(x0, y0, 0, x1, y1, up(row + 1), x1, y1, up(row));
      out.add(x0, y0, 0, x0, y0, height, x1, y1, height);
    } else {
      out.add(x0, y0, 0, x0, y0, height, x1, y1, height);
      out.add(x0, y0, 0, x1, y1, height, x1, y1, 0);
    }
  }
  if (!closed) {
    const right = columns - 1;
    for (let row = 0; row < last; row++) {
      const [low, high] = [up(row), up(row + 1)];
      const [lx, ly] = [bx(0), by(0)];
      out.add(lx, ly, low, fx(0, row), fy(0, row), low, fx(0, row + 1), fy(0, row + 1), high);
      out.add(lx, ly, low, fx(0, row + 1), fy(0, row + 1), high, lx, ly, high);
      const [rx, ry] = [bx(right), by(right)];
      const [ux, uy] = [fx(right, row + 1), fy(right, row + 1)];
      out.add(rx, ry, low, ux, uy, high, fx(right, row), fy(right, row), low);
      out.add(rx, ry, low, rx, ry, high, ux, uy, high);
    }
  }
  if (out.written() !== plan.triangles) throw new Error("the count of triangles is wrong");
  return { bytes: out.bytes, plan };
}

/** How the print looks with a light behind it, as grey RGBA pixels: thinner plastic is brighter. */
export function lightThrough(map: Float32Array, thin: number, thick: number) {
  const pixels = new Uint8ClampedArray(map.length * 4);
  for (let index = 0; index < map.length; index++) {
    const value = 255 * (1 - ((map[index] ?? thick) - thin) / (thick - thin));
    pixels.set([value * 0.94 + 15, value * 0.9 + 12, value * 0.82 + 8, 255], index * 4);
  }
  return pixels;
}
