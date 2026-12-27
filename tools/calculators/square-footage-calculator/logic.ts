// Square Footage Calculator: the area of rooms built from simple shapes, in feet or metres, with
// waste, boxes and cost. A foot is exactly 0.3048 metres and an acre exactly 43,560 square feet.

export const MAX_SHAPES = 50;
export const SQFT_IN_M2 = 0.09290304;
export const SQFT_IN_ACRE = 43_560;
const MAX_LENGTH = 100_000;

export type System = "feet" | "metres";

export const SHAPES = {
  rectangle: { name: "Rectangle", sides: ["Length", "Width"] },
  triangle: { name: "Triangle", sides: ["Base", "Height"] },
  circle: { name: "Circle", sides: ["Diameter"] },
  trapezoid: {
    name: "Trapezoid",
    sides: ["First parallel side", "Second parallel side", "Height"],
  },
  lshape: {
    name: "L-shape",
    sides: ["Full length", "Full width", "Corner length", "Corner width"],
  },
} as const;

export type ShapeId = keyof typeof SHAPES;

export interface Shape {
  kind: ShapeId;
  /** The sides as typed, in the order of SHAPES. */
  sides: readonly string[];
  /** Taken away from the total, such as a closet or a pillar. */
  remove: boolean;
}

/** Reads a length: metres as a decimal, feet also as 12' 6", 12 ft 6 in or 12 6. Null when wrong. */
export function readLength(text: string, system: System): number | null {
  const t = text
    .trim()
    .toLowerCase()
    .replace(/[\u2019\u2032]/g, "'")
    .replace(/[\u201d\u2033]|''/g, '"');
  let value: number;
  if (system === "metres") {
    const match = /^(\d+\.?\d*|\.\d+)\s*(m|metres?|meters?)?$/.exec(t);
    if (!match) return null;
    value = Number(match[1]);
  } else {
    const inches = /^(\d+\.?\d*|\.\d+)\s*("|in|inch|inches)$/.exec(t);
    const feet =
      /^(\d+\.?\d*|\.\d+)\s*(?:'|ft\.?|foot|feet)?(?:[\s-]*(\d+\.?\d*)\s*(?:"|in|inch|inches)?)?$/.exec(
        t,
      );
    if (inches) value = Number(inches[1]) / 12;
    else {
      // "12.5" must not be read as 12 and 5, nor "125" as 12 and 5: inches need a mark or a space.
      if (!feet || (feet[2] && !/['\s-]|t|\./.test(t))) return null;
      if (feet[2] && (Number(feet[2]) >= 12 || (feet[1] ?? "").includes("."))) return null;
      value = Number(feet[1]) + Number(feet[2] ?? 0) / 12;
    }
  }
  return value > 0 && value <= MAX_LENGTH ? value : null;
}

export type Area = { ok: true; area: number } | { ok: false; errors: (string | null)[] };

/** The area of one shape in square units of the system, or an error for each side. */
export function areaOf(shape: Shape, system: System): Area {
  const names = SHAPES[shape.kind].sides;
  const values = names.map((_, index) => readLength(shape.sides[index] ?? "", system));
  if (values.some((value) => value === null)) {
    const hint =
      system === "feet" ? "Enter feet, such as 12.5 or 12' 6\"." : "Enter metres, such as 3.75.";
    return { ok: false, errors: values.map((value) => (value === null ? hint : null)) };
  }
  const [a = 0, b = 0, c = 0, d = 0] = values.map((value) => value ?? 0);
  if (shape.kind === "rectangle") return { ok: true, area: a * b };
  if (shape.kind === "triangle") return { ok: true, area: (a * b) / 2 };
  if (shape.kind === "circle") return { ok: true, area: Math.PI * (a / 2) ** 2 };
  if (shape.kind === "trapezoid") return { ok: true, area: ((a + b) / 2) * c };
  if (c >= a || d >= b) {
    const small = "The missing corner must be smaller than the room.";
    return { ok: false, errors: [null, null, c >= a ? small : null, d >= b ? small : null] };
  }
  return { ok: true, area: a * b - c * d };
}

/** True for an area just added, with no side typed yet: it is left out instead of being an error. */
export const isBlank = (shape: Shape): boolean =>
  shape.sides.slice(0, SHAPES[shape.kind].sides.length).every((side) => side.trim() === "");

export interface Total {
  /** Square feet; null while a shape has an error or nothing is filled in. */
  sqft: number | null;
  areas: Area[];
  error: string | null;
}

export function total(shapes: readonly Shape[], system: System): Total {
  const areas = shapes.map((shape) => areaOf(shape, system));
  let sum = 0;
  if (shapes.every(isBlank)) return { sqft: null, areas, error: null };
  for (const [index, area] of areas.entries()) {
    const shape = shapes[index];
    if (shape && isBlank(shape)) continue;
    if (!area.ok) return { sqft: null, areas, error: null };
    sum += shape?.remove ? -area.area : area.area;
  }
  if (sum < -1e-9)
    return { sqft: null, areas, error: "The areas taken away are larger than the rest." };
  const positive = Math.max(0, sum);
  return { sqft: system === "feet" ? positive : positive / SQFT_IN_M2, areas, error: null };
}

export type MaterialField = "waste" | "box" | "price";
export type PriceUnit = "area" | "box";

export type Material =
  | { ok: true; sqft: number; boxes: number | null; cost: number | null }
  | { ok: false; field: MaterialField; error: string };

/** Reads an optional figure: null when empty, NaN when wrong. */
function optional(text: string, max: number): number | null {
  const t = text.trim();
  if (t === "") return null;
  const value = /^(\d+\.?\d*|\.\d+)$/.test(t) ? Number(t) : Number.NaN;
  return value <= max ? value : Number.NaN;
}

/** The material to buy. The box size and a price per area are in the units of the system. */
export function material(
  sqft: number,
  input: Record<MaterialField, string>,
  priceUnit: PriceUnit,
  system: System,
): Material {
  const waste = optional(input.waste, 100) ?? 0;
  if (Number.isNaN(waste))
    return { ok: false, field: "waste", error: "Enter a percentage from 0 to 100." };
  const box = optional(input.box, 1_000_000);
  if (box !== null && !(box > 0))
    return { ok: false, field: "box", error: "Enter what one box covers, above 0." };
  const price = optional(input.price, 1_000_000_000);
  if (price !== null && Number.isNaN(price))
    return { ok: false, field: "price", error: "Enter a price such as 3.49." };
  if (price !== null && priceUnit === "box" && box === null)
    return { ok: false, field: "box", error: "Enter what one box covers to use a price per box." };
  const needed = sqft * (1 + waste / 100);
  const inUnits = system === "feet" ? needed : needed * SQFT_IN_M2;
  // The small allowance keeps binary rounding from asking for one box too many.
  const boxes = box === null ? null : Math.ceil(inUnits / box - 1e-9);
  // With boxes and a price per area, what is paid for is what the boxes hold.
  const bought = boxes === null || box === null ? inUnits : boxes * box;
  const cost = price === null ? null : priceUnit === "box" ? (boxes ?? 0) * price : bought * price;
  return { ok: true, sqft: needed, boxes, cost };
}

/** Up to two decimals with thousands separators. */
export const figure = (value: number): string =>
  value.toLocaleString("en-US", { maximumFractionDigits: 2 });

export const money = (value: number): string =>
  value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
