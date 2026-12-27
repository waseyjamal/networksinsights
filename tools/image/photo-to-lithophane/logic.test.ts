import { describe, expect, it } from "vitest";
import {
  checkSettings,
  DEFAULTS,
  lightOf,
  lightThrough,
  MAX_TRIANGLES,
  MESSAGES,
  makeStl,
  type Settings,
  SHAPE_IDS,
  thicknessMap,
} from "./logic";

/** A photo with light, dark and slopes; the same every time. */
function photo(width: number, height: number) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let index = 0; index < width * height; index++) {
    const [x, y] = [index % width, Math.floor(index / width)];
    const value = 127 + 127 * Math.sin(x / 3) * Math.cos(y / 4);
    data.set([value, value, value, 255], index * 4);
  }
  return { data, width, height };
}

/** The triangles of a binary STL, read back as a slicing program would. */
function readStl(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer);
  const count = view.getUint32(80, true);
  const triangles = Array.from({ length: count }, (_, index) =>
    Array.from({ length: 12 }, (_, at) => view.getFloat32(84 + index * 50 + at * 4, true)),
  );
  return { count, triangles };
}

/** What is wrong with a solid: edges that do not meet another one the other way round. */
function solid(bytes: Uint8Array) {
  const { count, triangles } = readStl(bytes);
  const edges = new Map<string, number>();
  let volume = 0;
  let flat = 0;
  let wrongWay = 0;
  const [low, high] = [
    [Infinity, Infinity, Infinity],
    [-Infinity, -Infinity, -Infinity],
  ];
  for (const triangle of triangles) {
    const normal = triangle.slice(0, 3);
    const corners = [3, 6, 9].map((at) => triangle.slice(at, at + 3));
    const [a = [], b = [], c = []] = corners;
    const names = corners.map((corner) => corner.join());
    for (let at = 0; at < 3; at++) {
      const [from, to] = [names[at], names[(at + 1) % 3]];
      edges.set(`${from}>${to}`, (edges.get(`${from}>${to}`) ?? 0) + 1);
    }
    const [ax = 0, ay = 0, az = 0] = a;
    const [bx = 0, by = 0, bz = 0] = b;
    const [cx = 0, cy = 0, cz = 0] = c;
    const cross = [
      (by - ay) * (cz - az) - (bz - az) * (cy - ay),
      (bz - az) * (cx - ax) - (bx - ax) * (cz - az),
      (bx - ax) * (cy - ay) - (by - ay) * (cx - ax),
    ];
    if (Math.hypot(...cross) < 1e-9) flat++;
    if (cross.reduce((sum, value, at) => sum + value * (normal[at] ?? 0), 0) <= 0) wrongWay++;
    volume += (ax * (by * cz - bz * cy) + ay * (bz * cx - bx * cz) + az * (bx * cy - by * cx)) / 6;
    for (const corner of corners)
      corner.forEach((value, at) => {
        low[at] = Math.min(low[at] ?? 0, value);
        high[at] = Math.max(high[at] ?? 0, value);
      });
  }
  let open = 0;
  for (const [edge, times] of edges) {
    const [from, to] = edge.split(">");
    if (times !== 1 || edges.get(`${to}>${from}`) !== 1) open++;
  }
  const size = low.map((value, at) => (high[at] ?? 0) - value);
  return { count, open, flat, wrongWay, volume, size };
}

const small: Settings = { ...DEFAULTS, width: 40, detail: 1 };

describe("the model", () => {
  const cases = SHAPE_IDS.flatMap((shape) =>
    [0, 3].flatMap((frame) =>
      (shape === "curved" ? [30, 180] : [90]).map((bend) => ({ shape, frame, bend })),
    ),
  );

  it.each(cases)(
    "is a closed solid: $shape, frame $frame, bend $bend",
    ({ shape, frame, bend }) => {
      const settings = { ...small, width: shape === "cylinder" ? 120 : 40, shape, frame, bend };
      const { bytes, plan } = makeStl(photo(60, 40), settings);
      const found = solid(bytes);
      // Every edge once in each direction, no triangle without a surface, every one facing outwards.
      expect(found).toMatchObject({ count: plan.triangles, open: 0, flat: 0, wrongWay: 0 });
      expect(bytes.length).toBe(plan.bytes);
      // Between a panel as thin as can be and one as thick as can be.
      const area = plan.width * plan.height;
      expect(found.volume).toBeGreaterThan(area * settings.thin * 0.95);
      expect(found.volume).toBeLessThan(area * settings.thick * 1.05);
      // As large as the page says, but for what a photo without a frame leaves off its thickest part.
      const [x = 0, y = 0, z = 0] = found.size;
      expect(z).toBeCloseTo(plan.size.z, 3);
      expect(x).toBeLessThanOrEqual(plan.size.x + 0.01);
      expect(x).toBeGreaterThan(plan.size.x - settings.thick * 2);
      expect(y).toBeLessThanOrEqual(plan.size.y + 0.01);
    },
  );

  it("does not begin like the text kind of STL", () => {
    const { bytes } = makeStl(photo(20, 20), small);
    expect(new TextDecoder().decode(bytes.subarray(0, 10))).toBe("Lithophane");
  });
});

describe("the thickness", () => {
  const flat = (value: number, alpha = 255) => ({
    data: Uint8ClampedArray.from({ length: 16 * 16 * 4 }, (_, at) =>
      at % 4 === 3 ? alpha : value,
    ),
    width: 16,
    height: 16,
  });
  const middle = (map: Float32Array) => map[Math.floor(map.length / 2)];

  it("is least where the photo is white and most where it is black", () => {
    expect(middle(thicknessMap(flat(255), small).map)).toBeCloseTo(0.8);
    expect(middle(thicknessMap(flat(0), small).map)).toBeCloseTo(3);
    expect(middle(thicknessMap(flat(0, 0), small).map)).toBeCloseTo(0.8);
  });

  it("has a frame as thick as the darkest part, and none at the seam of a cylinder", () => {
    const { plan, map } = thicknessMap(flat(255), small);
    expect(map[0]).toBeCloseTo(3);
    expect(map[plan.columns * 10]).toBeCloseTo(3);
    const lamp = thicknessMap(flat(255), { ...small, shape: "cylinder", width: 100 });
    expect(lamp.map[0]).toBeCloseTo(3);
    expect(lamp.map[lamp.plan.columns * 10]).toBeCloseTo(0.8);
  });

  it("is the other way round when mirrored", () => {
    const half = flat(0);
    for (let at = 0; at < half.data.length; at += 4)
      if ((at / 4) % 16 >= 8) half.data.set([255, 255, 255], at);
    const { plan, map } = thicknessMap(half, small);
    const mirrored = thicknessMap(half, { ...small, mirror: true }).map;
    const row = plan.columns * 15;
    expect(map[row + 8]).toBeCloseTo(3);
    expect(mirrored[row + 8]).toBeCloseTo(0.8);
  });

  it("follows brightness and contrast", () => {
    const light = (value: number, brightness: number, contrast: number) =>
      lightOf([value, value, value, 255], { brightness, contrast })[0];
    expect(light(51, 0, 0)).toBeCloseTo(0.2);
    expect(light(51, 30, 0)).toBeCloseTo(0.5);
    expect(light(51, 0, 50)).toBe(0);
    expect(light(204, 0, 50)).toBe(1);
    expect(light(51, 0, -50)).toBeCloseTo(0.35);
  });
});

describe("the settings", () => {
  const size = { width: 1500, height: 1000 };

  it("give a plan when they fit together", () => {
    const { plan, problems } = checkSettings(DEFAULTS, size);
    expect(problems).toEqual({});
    expect(plan).toMatchObject({ width: 100, size: { x: 100, y: 3 } });
    expect(plan?.height).toBeCloseTo((94 * 2) / 3 + 6);
  });

  it("are refused with a reason", () => {
    const wrong = (change: Partial<Settings>, photoSize = size) =>
      checkSettings({ ...DEFAULTS, ...change }, photoSize);
    expect(wrong({ width: Number.NaN }).problems.width).toBe("The width must be from 20 to 400.");
    expect(wrong({ thin: 2.8 }).problems.thick).toBe(MESSAGES.order);
    expect(wrong({ width: 24, frame: 12 }).problems.frame).toBe(MESSAGES.frame);
    expect(wrong({}, { width: 100, height: 900 }).problems.whole).toBe(MESSAGES.tall);
    expect(wrong({ shape: "cylinder", width: 30 }).problems.whole).toBe(MESSAGES.round);
    const heavy = wrong({ width: 300, detail: 0.1 });
    expect(heavy).toMatchObject({ plan: null, problems: { whole: MESSAGES.heavy } });
    // The bend counts only for a curved panel.
    expect(wrong({ bend: 0 }).problems).toEqual({});
    expect(wrong({ bend: 0, shape: "curved" }).problems.bend).toBeDefined();
  });

  it("allow a large fine panel within the limit", () => {
    const { plan } = checkSettings({ ...DEFAULTS, width: 200, detail: 0.2 }, size);
    expect(plan?.triangles).toBeLessThan(MAX_TRIANGLES);
    expect(plan?.triangles).toBeGreaterThan(1_000_000);
  });
});

it("shows thin plastic bright and thick plastic dark", () => {
  const pixels = lightThrough(Float32Array.from([0.8, 3]), 0.8, 3);
  expect(pixels[0]).toBe(255);
  expect(pixels[4]).toBe(15);
});
