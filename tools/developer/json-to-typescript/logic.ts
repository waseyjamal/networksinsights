// Pure logic of JSON to TypeScript: a JSON sample read with JSON.parse, every value's shape
// inferred and merged (all the items of an array, all the times a key appears), and TypeScript
// interfaces or type aliases written for it. A key missing from some objects becomes optional, a
// key with values of more than one kind becomes a union, and objects with the same shape share
// one name.

/** The largest sample the page reads, in characters (about 2 MB of ASCII). */
export const MAX_CHARS = 2_000_000;
/** How deep objects and arrays may nest. */
export const MAX_DEPTH = 100;
export const STYLES = ["interface", "type"] as const;
export type Style = (typeof STYLES)[number];

export interface Options {
  style: Style;
  exported: boolean;
  rootName: string;
}

export type Shape =
  | { kind: "string" | "number" | "boolean" | "null" }
  | { kind: "array"; item: Shape | null }
  | { kind: "object"; fields: Map<string, { shape: Shape; count: number }>; seen: number }
  | { kind: "union"; members: Shape[] };

export type Result =
  | { ok: true; code: string; types: number; optional: number }
  | { ok: false; error: string };

/** Turn JSON text into TypeScript. */
export function convert(text: string, options: Options): Result {
  if (text.trim() === "") return { ok: false, error: "Paste a JSON sample." };
  if (text.length > MAX_CHARS) {
    return {
      ok: false,
      error: `The sample is over ${MAX_CHARS.toLocaleString("en-US")} characters.`,
    };
  }
  const rootName = typeName(options.rootName.trim() || "Root");
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (error) {
    const reason = error instanceof Error ? error.message : "";
    return { ok: false, error: `This is not valid JSON. ${reason}`.trim() };
  }
  let shape: Shape;
  try {
    shape = infer(value, 0);
  } catch {
    return {
      ok: false,
      error: `The sample nests objects and arrays more than ${MAX_DEPTH} levels deep.`,
    };
  }
  return write(shape, rootName, options);
}

/** The shape of one JSON value. */
export function infer(value: unknown, depth: number): Shape {
  if (depth > MAX_DEPTH) throw new RangeError("too deep");
  if (value === null) return { kind: "null" };
  if (typeof value === "string") return { kind: "string" };
  if (typeof value === "number") return { kind: "number" };
  if (typeof value === "boolean") return { kind: "boolean" };
  if (Array.isArray(value)) {
    let item: Shape | null = null;
    for (const entry of value) {
      const next = infer(entry, depth + 1);
      item = item ? merge(item, next) : next;
    }
    return { kind: "array", item };
  }
  const fields = new Map<string, { shape: Shape; count: number }>();
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    fields.set(key, { shape: infer(entry, depth + 1), count: 1 });
  }
  return { kind: "object", fields, seen: 1 };
}

/** Two shapes as one: objects merge their keys, arrays their items, the rest become a union. */
export function merge(a: Shape, b: Shape): Shape {
  const members = [...flatten(a), ...flatten(b)];
  const out: Shape[] = [];
  for (const member of members) {
    const index = out.findIndex((known) => known.kind === member.kind);
    const known = out[index];
    if (!known) {
      out.push(member);
      continue;
    }
    if (known.kind === "object" && member.kind === "object")
      out[index] = mergeObjects(known, member);
    else if (known.kind === "array" && member.kind === "array") {
      const item =
        known.item && member.item ? merge(known.item, member.item) : (known.item ?? member.item);
      out[index] = { kind: "array", item };
    }
  }
  return out.length === 1 && out[0] ? out[0] : { kind: "union", members: out };
}

function flatten(shape: Shape): Shape[] {
  return shape.kind === "union" ? shape.members : [shape];
}

function mergeObjects(
  a: Extract<Shape, { kind: "object" }>,
  b: Extract<Shape, { kind: "object" }>,
): Shape {
  const fields = new Map<string, { shape: Shape; count: number }>();
  for (const [key, field] of a.fields) fields.set(key, { ...field });
  for (const [key, field] of b.fields) {
    const known = fields.get(key);
    fields.set(
      key,
      known
        ? { shape: merge(known.shape, field.shape), count: known.count + field.count }
        : { ...field },
    );
  }
  return { kind: "object", fields, seen: a.seen + b.seen };
}

// --- Writing TypeScript ---------------------------------------------------------------------------

/** Global names a generated type should not hide. */
const GLOBALS = new Set([
  "Array",
  "Boolean",
  "Date",
  "Error",
  "Function",
  "Map",
  "Number",
  "Object",
  "Promise",
  "Record",
  "RegExp",
  "Set",
  "String",
  "Symbol",
]);

/** A PascalCase type name from any key. */
export function typeName(text: string): string {
  const words = text
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean);
  let name = words.map((word) => word.charAt(0).toUpperCase() + word.slice(1)).join("");
  if (name === "") name = "Item";
  if (/^[0-9]/.test(name)) name = `T${name}`;
  if (GLOBALS.has(name)) name = `${name}Type`;
  return name;
}

/** The singular of a plural key, for the items of an array: users to User, or null. */
export function singular(name: string): string | null {
  if (/ies$/.test(name) && name.length > 3) return `${name.slice(0, -3)}y`;
  if (/(ss|x|z|ch|sh)es$/.test(name)) return name.slice(0, -2);
  if (/[^siu]s$/.test(name)) return name.slice(0, -1);
  return null;
}

/** A property key as TypeScript needs it: bare when it is an identifier, quoted otherwise. */
export function propertyKey(key: string): string {
  return /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(key) ? key : JSON.stringify(key);
}

interface Declared {
  name: string;
  body: string;
  order: number;
}

function write(root: Shape, rootName: string, options: Options): Result {
  const declared: Declared[] = [];
  const bySignature = new Map<string, string>();
  const used = new Set<string>([rootName]);
  let discovered = 0;
  const unique = (wanted: string) => {
    let name = wanted;
    for (let n = 2; used.has(name); n += 1) name = `${wanted}${n}`;
    used.add(name);
    return name;
  };

  const typeOf = (shape: Shape | null, hint: string, depth: number): string => {
    if (!shape) return "unknown";
    switch (shape.kind) {
      case "string":
      case "number":
      case "boolean":
      case "null":
        return shape.kind;
      case "array": {
        const plural = singular(hint);
        const inner = typeOf(shape.item, plural ?? `${hint}Item`, depth + 1);
        return inner.includes("|") ? `(${inner})[]` : `${inner}[]`;
      }
      case "union": {
        const order = ["string", "number", "boolean", "object", "array", "null"];
        return [...shape.members]
          .sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind))
          .map((member) => typeOf(member, hint, depth))
          .join(" | ");
      }
      case "object": {
        if (shape.fields.size === 0) return "Record<string, never>";
        const order = discovered;
        discovered += 1;
        const lines: string[] = [];
        for (const [key, field] of shape.fields) {
          const isOptional = field.count < shape.seen;
          const type = typeOf(field.shape, typeName(key), depth + 1);
          lines.push(`  ${propertyKey(key)}${isOptional ? "?" : ""}: ${type};`);
        }
        const body = lines.join("\n");
        const known = bySignature.get(body);
        if (known) return known;
        const name = depth === 0 ? rootName : unique(hint);
        bySignature.set(body, name);
        declared.push({ name, body, order });
        return name;
      }
    }
  };

  const top = typeOf(root, rootName, 0);
  const prefix = options.exported ? "export " : "";
  const blocks = declared
    .slice()
    .sort((a, b) => a.order - b.order)
    .map(({ name, body }) =>
      options.style === "interface"
        ? `${prefix}interface ${name} {\n${body}\n}`
        : `${prefix}type ${name} = {\n${body}\n};`,
    );
  if (top !== rootName) blocks.unshift(`${prefix}type ${rootName} = ${top};`);
  const optional = declared.reduce(
    (count, entry) => count + (entry.body.match(/\?: /g)?.length ?? 0),
    0,
  );
  return { ok: true, code: `${blocks.join("\n\n")}\n`, types: blocks.length, optional };
}
