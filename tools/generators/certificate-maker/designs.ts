import type { Mark } from "@networksinsights/tool-sdk/pdf-marks";

// The backgrounds of "Bulk Certificate Maker": four designs of our own, drawn from simple shapes for
// any page size, so they are sharp at every size and add almost nothing to the file. Pure.

export const DESIGNS = ["classic", "modern", "elegant", "school"] as const;
export type Design = (typeof DESIGNS)[number];

export const DESIGN_NAMES: Readonly<Record<Design, string>> = {
  classic: "Classic frame",
  modern: "Modern corners",
  elegant: "Elegant with a seal",
  school: "Bright, for children",
};

/** The colours a design comes in. */
export const COLORS = [
  { id: "1F3A5F", label: "Navy" },
  { id: "7A1F2B", label: "Burgundy" },
  { id: "1F5F43", label: "Green" },
  { id: "4B2E83", label: "Purple" },
  { id: "8A5A00", label: "Bronze" },
  { id: "222222", label: "Black" },
] as const;

const GOLD = "C39A3B";

/** A colour mixed with white: 0 is the colour, 1 is white. */
export function tint(hex: string, white: number): string {
  const value = Number.parseInt(hex, 16);
  return [16, 8, 0]
    .map((shift) => {
      const part = (value >> shift) & 255;
      return Math.round(part + (255 - part) * white)
        .toString(16)
        .padStart(2, "0");
    })
    .join("")
    .toUpperCase();
}

const n = (value: number) => String(Math.round(value * 100) / 100);

const shape = (d: string, fill: string): Mark => ({ kind: "path", d, x: 0, y: 0, scale: 1, fill });
const line = (d: string, color: string, width: number): Mark => ({
  kind: "path",
  d,
  x: 0,
  y: 0,
  scale: 1,
  stroke: { color, width },
});

const box = (left: number, top: number, right: number, bottom: number) =>
  `M${n(left)} ${n(top)}H${n(right)}V${n(bottom)}H${n(left)}Z`;
const polygon = (points: readonly (readonly [number, number])[]) =>
  `M${points.map(([x, y]) => `${n(x)} ${n(y)}`).join("L")}Z`;
const circle = (x: number, y: number, r: number) =>
  `M${n(x - r)} ${n(y)}a${n(r)} ${n(r)} 0 1 0 ${n(2 * r)} 0a${n(r)} ${n(r)} 0 1 0 ${n(-2 * r)} 0Z`;

/** Two frames, and corners that curl in. */
function classic(w: number, h: number, color: string): Mark[] {
  const unit = Math.min(w, h) / 100;
  const [outer, inner] = [3.5 * unit, 5.6 * unit];
  const curl = 9 * unit;
  const corner = (x: number, y: number, dx: number, dy: number) =>
    [curl, curl * 0.72].map((size) =>
      line(
        `M${n(x + dx * size)} ${n(y)}Q${n(x + dx * size * 0.95)} ${n(y + dy * size * 0.95)} ${n(x)} ${n(y + dy * size)}`,
        GOLD,
        0.22 * unit,
      ),
    );
  const spots: [number, number, number, number][] = [
    [inner, inner, 1, 1],
    [w - inner, inner, -1, 1],
    [inner, h - inner, 1, -1],
    [w - inner, h - inner, -1, -1],
  ];
  return [
    line(box(outer, outer, w - outer, h - outer), color, 1.1 * unit),
    line(box(inner, inner, w - inner, h - inner), GOLD, 0.25 * unit),
    ...spots.flatMap(([x, y, dx, dy]) => [
      ...corner(x, y, dx, dy),
      shape(circle(x + dx * 2.4 * unit, y + dy * 2.4 * unit, 0.7 * unit), color),
    ]),
  ];
}

/** Slanted bands in two corners, small enough to stay clear of the first texts. */
function modern(w: number, h: number, color: string): Mark[] {
  const s = Math.min(w, h);
  const corner = (reach: number): [number, number][] => [
    [0, 0],
    [reach * s, 0],
    [0, reach * s],
  ];
  const band = (from: number, to: number): [number, number][] => [
    [from * s, 0],
    [to * s, 0],
    [0, to * s],
    [0, from * s],
  ];
  return (
    [
      [corner(0.2), color],
      [band(0.225, 0.275), GOLD],
      [band(0.3, 0.32), tint(color, 0.7)],
    ] as const
  ).flatMap(([points, fill]) => [
    shape(polygon(points), fill),
    // The same in the opposite corner, turned half way round.
    shape(polygon(points.map(([x, y]) => [w - x, h - y])), fill),
  ]);
}

/** Thin gold lines, fans in the corners and a seal with two ribbons at the bottom. */
function elegant(w: number, h: number, color: string): Mark[] {
  const unit = Math.min(w, h) / 100;
  const edge = 4 * unit;
  const marks: Mark[] = [
    line(box(edge, edge, w - edge, h - edge), GOLD, 0.35 * unit),
    line(box(edge + unit, edge + unit, w - edge - unit, h - edge - unit), GOLD, 0.12 * unit),
  ];
  for (const [x, y, dx, dy] of [
    [edge, edge, 1, 1],
    [w - edge, edge, -1, 1],
    [edge, h - edge, 1, -1],
    [w - edge, h - edge, -1, -1],
  ] as const) {
    // A quarter of a circle, turned the way its corner needs.
    const turn = dx * dy > 0 ? 1 : 0;
    const quarter = (r: number) =>
      `M${n(x)} ${n(y)}L${n(x + dx * r)} ${n(y)}A${n(r)} ${n(r)} 0 0 ${turn} ${n(x)} ${n(y + dy * r)}Z`;
    marks.push(shape(quarter(12 * unit), tint(color, 0.8)));
    marks.push(shape(quarter(9 * unit), GOLD));
    marks.push(shape(quarter(8.4 * unit), color));
  }
  const [x, y, r] = [w / 2, h - 15 * unit, 5.6 * unit];
  const ribbon = (dx: number) =>
    polygon([
      [x + dx * 0.6 * unit, y],
      [x + dx * 4.4 * unit, y],
      [x + dx * 5.2 * unit, y + 10 * unit],
      [x + dx * 3.1 * unit, y + 8.6 * unit],
      [x + dx * 1.3 * unit, y + 10 * unit],
    ]);
  const star = Array.from({ length: 48 }, (_, index): [number, number] => {
    const angle = (index / 48) * 2 * Math.PI;
    const far = index % 2 === 0 ? r : r * 0.9;
    return [x + Math.cos(angle) * far, y + Math.sin(angle) * far];
  });
  marks.push(shape(ribbon(-1), color), shape(ribbon(1), color), shape(polygon(star), GOLD));
  marks.push(line(circle(x, y, r * 0.74), "FFFFFF", 0.3 * unit));
  const spikes = Array.from({ length: 10 }, (_, index): [number, number] => {
    const angle = (index / 10) * 2 * Math.PI - Math.PI / 2;
    const far = r * (index % 2 === 0 ? 0.5 : 0.21);
    return [x + Math.cos(angle) * far, y + Math.sin(angle) * far];
  });
  marks.push(shape(polygon(spikes), "FFFFFF"));
  return marks;
}

/** A row of flags at the top, and dots along the other sides. */
function school(w: number, h: number, color: string): Mark[] {
  const unit = Math.min(w, h) / 100;
  const colors = ["E4572E", "F3A712", "29A36A", "2E86DE", "8E44AD"];
  const pick = (index: number) => colors[index % colors.length] ?? color;
  const flags = Math.round(w / (9 * unit));
  const wide = w / flags;
  const sag = (x: number) => 3.5 * unit * Math.sin((x / w) * Math.PI);
  const marks: Mark[] = [];
  for (let index = 0; index < flags; index++) {
    const left = index * wide;
    marks.push(
      shape(
        polygon([
          [left + 0.06 * wide, 2 * unit + sag(left)],
          [left + 0.94 * wide, 2 * unit + sag(left + wide)],
          [left + wide / 2, 10 * unit + sag(left + wide / 2)],
        ]),
        pick(index),
      ),
    );
  }
  marks.push(
    line(`M0 ${n(2 * unit)}Q${n(w / 2)} ${n(9 * unit)} ${n(w)} ${n(2 * unit)}`, color, 0.4 * unit),
  );
  const dot = (x: number, y: number, index: number) =>
    marks.push(shape(circle(x, y, (index % 3 === 0 ? 1.1 : 0.75) * unit), pick(index + 2)));
  const down = Math.floor((h - 30 * unit) / (6 * unit));
  for (let index = 0; index <= down; index++) {
    const y = 22 * unit + index * ((h - 30 * unit) / down);
    dot(4 * unit + (index % 2) * 1.6 * unit, y, index);
    dot(w - 4 * unit - (index % 2) * 1.6 * unit, y, index + 1);
  }
  const across = Math.floor((w - 16 * unit) / (6 * unit));
  for (let index = 0; index <= across; index++)
    dot(
      8 * unit + index * ((w - 16 * unit) / across),
      h - 4 * unit - (index % 2) * 1.6 * unit,
      index,
    );
  return marks;
}

/** The marks of a design on a page of `width` by `height` points. */
export function designMarks(design: Design, color: string, width: number, height: number): Mark[] {
  switch (design) {
    case "classic":
      return classic(width, height, color);
    case "modern":
      return modern(width, height, color);
    case "elegant":
      return elegant(width, height, color);
    case "school":
      return school(width, height, color);
  }
}
