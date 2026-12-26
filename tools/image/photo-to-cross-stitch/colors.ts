// Colours for "Photo to Cross-Stitch Pattern" (ADR 0099): CIELAB, how different two colours look
// (CIEDE2000), and the few colours that stand for a whole photo. Pure.

export type Rgb = readonly [number, number, number];
export type Lab = readonly [number, number, number];

const linear = (value: number) => {
  const part = value / 255;
  return part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4;
};
const root = (value: number) =>
  value > 216 / 24389 ? Math.cbrt(value) : (value * 24389) / 27 / 116 + 16 / 116;

/** An sRGB colour in CIELAB, for daylight (D65). */
export function toLab([red, green, blue]: Rgb): Lab {
  const [r, g, b] = [linear(red), linear(green), linear(blue)];
  const x = root((0.4124564 * r + 0.3575761 * g + 0.1804375 * b) / 0.95047);
  const y = root(0.2126729 * r + 0.7151522 * g + 0.072175 * b);
  const z = root((0.0193339 * r + 0.119192 * g + 0.9503041 * b) / 1.08883);
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
}

/** The CIEDE2000 colour difference: about 1 is the least a person sees. */
export function difference(one: Lab, two: Lab): number {
  const [l1, a1, b1] = one;
  const [l2, a2, b2] = two;
  const rad = Math.PI / 180;
  const mean7 = ((Math.hypot(a1, b1) + Math.hypot(a2, b2)) / 2) ** 7;
  const g = 0.5 * (1 - Math.sqrt(mean7 / (mean7 + 25 ** 7)));
  const [ap1, ap2] = [a1 * (1 + g), a2 * (1 + g)];
  const [c1, c2] = [Math.hypot(ap1, b1), Math.hypot(ap2, b2)];
  const hue = (a: number, b: number) =>
    a === 0 && b === 0 ? 0 : (Math.atan2(b, a) / rad + 360) % 360;
  const [h1, h2] = [hue(ap1, b1), hue(ap2, b2)];
  const grey = c1 * c2 === 0;
  let turn = grey ? 0 : h2 - h1;
  if (turn > 180) turn -= 360;
  else if (turn < -180) turn += 360;
  const dl = l2 - l1;
  const dc = c2 - c1;
  const dh = 2 * Math.sqrt(c1 * c2) * Math.sin((turn / 2) * rad);
  const l = (l1 + l2) / 2;
  const c = (c1 + c2) / 2;
  let h = h1 + h2;
  if (!grey) h = Math.abs(h1 - h2) <= 180 ? h / 2 : h < 360 ? (h + 360) / 2 : (h - 360) / 2;
  const t =
    1 -
    0.17 * Math.cos((h - 30) * rad) +
    0.24 * Math.cos(2 * h * rad) +
    0.32 * Math.cos((3 * h + 6) * rad) -
    0.2 * Math.cos((4 * h - 63) * rad);
  const sl = 1 + (0.015 * (l - 50) ** 2) / Math.sqrt(20 + (l - 50) ** 2);
  const sc = 1 + 0.045 * c;
  const sh = 1 + 0.015 * c * t;
  const c7 = c ** 7;
  const twist =
    -2 * Math.sqrt(c7 / (c7 + 25 ** 7)) * Math.sin(60 * Math.exp(-(((h - 275) / 25) ** 2)) * rad);
  return Math.sqrt(
    (dl / sl) ** 2 + (dc / sc) ** 2 + (dh / sh) ** 2 + twist * (dc / sc) * (dh / sh),
  );
}

/** A plain distance in CIELAB, squared: for sorting many pixels quickly. */
const apart = (one: Lab, l: number, a: number, b: number) =>
  (one[0] - l) ** 2 + (one[1] - a) ** 2 + (one[2] - b) ** 2;

/**
 * Up to `count` colours that stand for all pixels with the least error: k-means in CIELAB, started
 * from colours far from one another, so a small red flower is not lost in a green field. The same
 * photo always gives the same colours.
 */
export function mainColors(pixels: readonly Rgb[], count: number): Rgb[] {
  // Alike pixels are counted together: a photo of 90,000 stitches has far fewer different colours.
  const bins = new Map<number, { rgb: [number, number, number]; weight: number }>();
  for (const [red, green, blue] of pixels) {
    const key = ((red >> 3) << 10) | ((green >> 3) << 5) | (blue >> 3);
    const bin = bins.get(key);
    if (bin) {
      bin.rgb[0] += red;
      bin.rgb[1] += green;
      bin.rgb[2] += blue;
      bin.weight++;
    } else bins.set(key, { rgb: [red, green, blue], weight: 1 });
  }
  const points = [...bins.values()].map(({ rgb, weight }) => {
    const mean: Rgb = [rgb[0] / weight, rgb[1] / weight, rgb[2] / weight];
    return { rgb: mean, lab: toLab(mean), weight };
  });
  points.sort((one, two) => two.weight - one.weight);
  const first = points[0];
  if (!first) return [];
  // Plain numbers in rows of three: this runs millions of times for a large pattern.
  const labs = new Float64Array(points.length * 3);
  points.forEach(({ lab }, index) => {
    labs.set(lab, index * 3);
  });
  const centres: number[] = [...first.lab];
  const nearest = new Float64Array(points.length).fill(Number.POSITIVE_INFINITY);
  const addCentre = (at: number) => {
    const [l, a, b] = [centres[at] ?? 0, centres[at + 1] ?? 0, centres[at + 2] ?? 0];
    for (let index = 0; index < nearest.length; index++) {
      const [x, y, z] = [labs[index * 3] ?? 0, labs[index * 3 + 1] ?? 0, labs[index * 3 + 2] ?? 0];
      const value = (x - l) * (x - l) + (y - a) * (y - a) + (z - b) * (z - b);
      if (value < (nearest[index] ?? 0)) nearest[index] = value;
    }
  };
  addCentre(0);
  while (centres.length < Math.min(count, points.length) * 3) {
    let best = -1;
    let score = 0;
    for (const [index, { weight }] of points.entries()) {
      const value = (nearest[index] ?? 0) * Math.sqrt(weight);
      if (value > score) [score, best] = [value, index];
    }
    const chosen = points[best];
    if (!chosen) break;
    centres.push(...chosen.lab);
    addCentre(centres.length - 3);
  }
  const size = centres.length / 3;
  let sums = new Float64Array(size * 7);
  for (let round = 0; round < 16; round++) {
    sums = new Float64Array(size * 7);
    for (const [index, { rgb, lab, weight }] of points.entries()) {
      const [l, a, b] = lab;
      let best = 0;
      let least = Number.POSITIVE_INFINITY;
      for (let at = 0; at < centres.length; at += 3) {
        const x = (centres[at] ?? 0) - l;
        const y = (centres[at + 1] ?? 0) - a;
        const z = (centres[at + 2] ?? 0) - b;
        const value = x * x + y * y + z * z;
        if (value < least) {
          least = value;
          best = at / 3;
        }
      }
      nearest[index] = least;
      const to = best * 7;
      const parts = [l, a, b, rgb[0], rgb[1], rgb[2], 1];
      for (let at = 0; at < 7; at++)
        sums[to + at] = (sums[to + at] ?? 0) + (parts[at] ?? 0) * weight;
    }
    let moved = 0;
    for (let index = 0; index < size; index++) {
      const weight = sums[index * 7 + 6] ?? 0;
      if (weight === 0) continue;
      let far = 0;
      for (let at = 0; at < 3; at++) {
        const next = (sums[index * 7 + at] ?? 0) / weight;
        far += (next - (centres[index * 3 + at] ?? 0)) ** 2;
        centres[index * 3 + at] = next;
      }
      moved = Math.max(moved, far);
    }
    if (moved < 0.01) break;
  }
  const seen = new Set<string>();
  const out: Rgb[] = [];
  for (let at = 0; at < sums.length; at += 7) {
    const weight = sums[at + 6] ?? 0;
    if (weight === 0) continue;
    const mean = (channel: number) => Math.round((sums[at + 3 + channel] ?? 0) / weight);
    const rgb: Rgb = [mean(0), mean(1), mean(2)];
    if (seen.has(rgb.join())) continue;
    seen.add(rgb.join());
    out.push(rgb);
  }
  return out;
}

/** The index of the closest colour. */
export function closest(centres: readonly Lab[], [l, a, b]: Lab): number {
  let best = 0;
  let least = Number.POSITIVE_INFINITY;
  for (let index = 0; index < centres.length; index++) {
    const centre = centres[index];
    if (!centre) continue;
    const value = apart(centre, l, a, b);
    if (value < least) [least, best] = [value, index];
  }
  return best;
}

export const hexOf = ([red, green, blue]: Rgb) =>
  `#${[red, green, blue].map((value) => value.toString(16).padStart(2, "0")).join("")}`.toUpperCase();

/** #RGB or #RRGGBB, with or without the #, or null. */
export function rgbOf(text: string): Rgb | null {
  const digits = text.trim().replace(/^#/, "");
  if (/^[0-9a-f]{3}$/i.test(digits))
    return rgbOf([...digits].map((digit) => digit + digit).join(""));
  if (!/^[0-9a-f]{6}$/i.test(digits)) return null;
  const value = Number.parseInt(digits, 16);
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
}
