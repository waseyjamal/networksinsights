import {
  CHART_PAPERS,
  CHART_TURNS,
  type ChartPaper,
  type ChartTurn,
} from "@networksinsights/tool-sdk/chart";
import {
  asFlag,
  asList,
  asOneOf,
  asRecord,
  asText,
  asWhole,
  BadWork,
  MAX_ID,
  nextId,
  uniqueIds,
} from "@networksinsights/tool-sdk/saved-work";

// The room of "Seating Chart Planner" (ADR 0096): tables with numbered seats, measured in centimetres,
// the guests, and the rules about who sits together or apart. A seat holds one guest, always. Pure.

export const LIMITS = {
  guests: 500,
  tables: 60,
  rules: 200,
  name: 80,
  group: 60,
  note: 80,
  tableName: 40,
  front: 40,
  heading: 100,
  /** The sides of the room, in centimetres. */
  least: 300,
  most: 6000,
} as const;
export const VERSION = 1;

export const SHAPES = ["round", "long", "desk"] as const;
export type Shape = (typeof SHAPES)[number];
export const SEATS: Readonly<Record<Shape, { least: number; most: number }>> = {
  round: { least: 2, most: 20 },
  long: { least: 2, most: 40 },
  desk: { least: 1, most: 4 },
};

export interface Table {
  id: number;
  name: string;
  shape: Shape;
  seats: number;
  /** The middle of the table. */
  x: number;
  y: number;
  /** A quarter turn. */
  turned: boolean;
}

export interface Guest {
  id: number;
  name: string;
  /** A family, a side, a class: kept together where there is room. */
  group: string;
  /** Such as "vegetarian". */
  note: string;
  /** Null when not seated yet. */
  table: number | null;
  seat: number;
}

export interface Rule {
  id: number;
  kind: "together" | "apart";
  a: number;
  b: number;
}

export interface Plan {
  heading: string;
  width: number;
  depth: number;
  /** What is at the front of the room, such as a stage or a board; "" for nothing. */
  front: string;
  tables: Table[];
  guests: Guest[];
  rules: Rule[];
  /** Pages after the plan. */
  byTable: boolean;
  byName: boolean;
  colors: boolean;
  paper: ChartPaper;
  turn: ChartTurn;
}

export const emptyPlan = (): Plan => ({
  heading: "",
  width: 1200,
  depth: 800,
  front: "",
  tables: [],
  guests: [],
  rules: [],
  byTable: true,
  byName: true,
  colors: true,
  paper: "a4",
  turn: "auto",
});

// ---- Tables -------------------------------------------------------------------------------------

/** The place card of a seat, and the room for each person along a table. */
export const CARD = { width: 56, height: 30 } as const;
const EACH = 62;
const LONG_DEPTH = 76;

export interface TableShape {
  /** With its seats. */
  width: number;
  height: number;
  /** The table alone, around the middle. */
  top: { width: number; height: number };
  /** The middle of each place card, from the middle of the table. */
  seats: { x: number; y: number }[];
}

export function shapeOf({
  shape,
  seats,
  turned,
}: Pick<Table, "shape" | "seats" | "turned">): TableShape {
  const each = Array.from({ length: seats }, (_, index) => index);
  if (shape === "round") {
    // Far enough out that two neighbours have room for their cards.
    const out = Math.max(72, (seats * (EACH + 2)) / (2 * Math.PI));
    const across = 2 * (out - 36);
    return {
      width: 2 * out + CARD.width,
      height: 2 * out + CARD.height,
      top: { width: across, height: across },
      seats: each.map((index) => {
        const angle = (index / seats) * 2 * Math.PI - Math.PI / 2 + (turned ? Math.PI / seats : 0);
        return { x: out * Math.cos(angle), y: out * Math.sin(angle) };
      }),
    };
  }
  if (shape === "desk") {
    const row = (turned ? CARD.height + 8 : EACH) * seats;
    const width = turned ? CARD.width + 14 : row + 8;
    const height = turned ? row + 8 : 48;
    return {
      width,
      height,
      top: { width, height },
      seats: each.map((index) => {
        const along = (index - (seats - 1) / 2) * (row / seats);
        return turned ? { x: 0, y: along } : { x: along, y: 0 };
      }),
    };
  }
  // Two rows that face each other; the first has one more when the number is odd.
  const first = Math.ceil(seats / 2);
  const length = first * EACH + 10;
  const out = LONG_DEPTH / 2 + (turned ? CARD.width : CARD.height) / 2 + 5;
  const places = each.map((index) => {
    const across = index < first;
    const along = ((across ? index : index - first) - (first - 1) / 2) * EACH;
    return turned ? { x: across ? -out : out, y: along } : { x: along, y: across ? -out : out };
  });
  const deep = 2 * out + (turned ? CARD.width : CARD.height);
  return {
    width: turned ? deep : length,
    height: turned ? length : deep,
    top: turned ? { width: LONG_DEPTH, height: length } : { width: length, height: LONG_DEPTH },
    seats: places,
  };
}

const clamp = (value: number, least: number, most: number) =>
  Math.round(least > most ? (least + most) / 2 : Math.min(most, Math.max(least, value)));

/** A table inside the walls of the room. */
export function within(room: Pick<Plan, "width" | "depth">, table: Table): Table {
  const { width, height } = shapeOf(table);
  return {
    ...table,
    x: clamp(table.x, width / 2, room.width - width / 2),
    y: clamp(table.y, height / 2, room.depth - height / 2),
  };
}

/** How far two tables are from each other on each axis, seats included; below 0 they overlap. */
function gaps(a: Table, b: Table): { x: number; y: number } {
  const [one, two] = [shapeOf(a), shapeOf(b)];
  return {
    x: Math.abs(a.x - b.x) - (one.width + two.width) / 2,
    y: Math.abs(a.y - b.y) - (one.height + two.height) / 2,
  };
}

/** Pairs of tables that stand in each other's way. */
export function overlaps(plan: Plan): [Table, Table][] {
  const found: [Table, Table][] = [];
  plan.tables.forEach((a, index) => {
    for (const b of plan.tables.slice(index + 1)) {
      const gap = gaps(a, b);
      if (gap.x >= 0 || gap.y >= 0) continue;
      // The corners around two round tables are free.
      const round = a.shape === "round" && b.shape === "round";
      const reach = (shapeOf(a).width + shapeOf(b).width) / 2;
      if (!round || Math.hypot(a.x - b.x, a.y - b.y) < reach - 10) found.push([a, b]);
    }
  });
  return found;
}

export const nameOf = (guest: Guest) => guest.name.trim() || "Guest without a name";
export const tableName = (table: Table | null | undefined) =>
  table?.name.trim() || "Table without a name";
const word = (shape: Shape) => (shape === "desk" ? "Desk" : "Table");

const freeName = (tables: readonly Table[], shape: Shape) => {
  const taken = new Set(tables.map((table) => table.name.trim().toLowerCase()));
  let number = tables.length + 1;
  while (taken.has(`${word(shape)} ${number}`.toLowerCase())) number++;
  return `${word(shape)} ${number}`;
};

export interface Layout {
  shape: Shape;
  tables: number;
  seats: number;
  /** Tables in a row; 0 chooses. */
  across: number;
}

const AISLE = { round: 70, long: 90, desk: 60 } as const;
/** Free space at the front, for the stage or the board. */
const FRONT = 90;

/** Even rows of the same table. The room grows when they need it. Everybody has to be seated again. */
export function layOut(plan: Plan, layout: Layout): Plan {
  const count = Math.min(LIMITS.tables, Math.max(1, layout.tables));
  const seats = Math.min(
    SEATS[layout.shape].most,
    Math.max(SEATS[layout.shape].least, layout.seats),
  );
  const { width, height } = shapeOf({ shape: layout.shape, seats, turned: false });
  const aisle = AISLE[layout.shape];
  const [wide, deep] = [width + aisle, height + aisle];
  // As many in a row as keep the room about half as wide again as it is deep.
  const across =
    layout.across > 0
      ? Math.min(count, layout.across)
      : Math.min(count, Math.max(1, Math.round(Math.sqrt((1.5 * count * deep) / wide))));
  const rows = Math.ceil(count / across);
  const top = plan.front.trim() === "" ? 0 : FRONT;
  const room = {
    width: Math.min(
      LIMITS.most,
      Math.max(LIMITS.least, Math.ceil((across * wide + aisle) / 50) * 50),
    ),
    depth: Math.min(
      LIMITS.most,
      Math.max(LIMITS.least, Math.ceil((rows * deep + aisle + top) / 50) * 50),
    ),
  };
  const tables = Array.from({ length: count }, (_, index): Table => {
    const row = Math.floor(index / across);
    const inRow = Math.min(across, count - row * across);
    // A last row that is not full stands in the middle; desks begin at the left.
    const from = layout.shape === "desk" ? across : inRow;
    return within(room, {
      id: index + 1,
      name: `${word(layout.shape)} ${index + 1}`,
      shape: layout.shape,
      seats,
      x: room.width / 2 + ((index % across) - (from - 1) / 2) * wide,
      y: top + (room.depth - top) / 2 + (row - (rows - 1) / 2) * deep,
      turned: false,
    });
  });
  return {
    ...plan,
    ...room,
    tables,
    guests: plan.guests.map((guest) => ({ ...guest, table: null, seat: 0 })),
  };
}

/** Adds a table where there is room for it, or in the middle. */
export function addTable(
  plan: Plan,
  like: Pick<Table, "shape" | "seats" | "turned">,
): { plan: Plan; id: number } | null {
  if (plan.tables.length >= LIMITS.tables) return null;
  const { shape, seats, turned } = like;
  const { width, height } = shapeOf(like);
  const table: Table = {
    id: nextId(plan.tables),
    name: freeName(plan.tables, shape),
    shape,
    seats,
    turned,
    x: plan.width / 2,
    y: plan.depth / 2,
  };
  const put = (place: Table) => ({
    plan: { ...plan, tables: [...plan.tables, within(plan, place)] },
    id: table.id,
  });
  for (let y = height / 2; y + height / 2 <= plan.depth; y += 40)
    for (let x = width / 2; x + width / 2 <= plan.width; x += 40) {
      const place = { ...table, x: Math.round(x), y: Math.round(y) };
      if (plan.tables.every((other) => Math.max(...Object.values(gaps(place, other))) >= 30))
        return put(place);
    }
  return put(table);
}

/** Changes a table. Guests whose seat is gone move to a free one, or stand up. */
export function editTable(plan: Plan, id: number, change: Partial<Omit<Table, "id">>): Plan {
  const old = plan.tables.find((table) => table.id === id);
  if (!old) return plan;
  const shape = change.shape ?? old.shape;
  const { least, most } = SEATS[shape];
  const seats = Math.min(most, Math.max(least, change.seats ?? old.seats));
  const table = within(plan, { ...old, ...change, shape, seats });
  const next: Plan = { ...plan, tables: plan.tables.map((one) => (one.id === id ? table : one)) };
  const lost = plan.guests.filter((guest) => guest.table === id && guest.seat >= seats);
  return lost.reduce<Plan>((now, guest) => seat(unseat(now, guest.id), guest.id, id, null), next);
}

export function removeTable(plan: Plan, id: number): Plan {
  return {
    ...plan,
    tables: plan.tables.filter((table) => table.id !== id),
    guests: plan.guests.map((guest) =>
      guest.table === id ? { ...guest, table: null, seat: 0 } : guest,
    ),
  };
}

/** Another size for the room; tables come in from the walls. */
export function resizeRoom(plan: Plan, size: Partial<Pick<Plan, "width" | "depth">>): Plan {
  const next = { ...plan, ...size };
  next.width = Math.min(LIMITS.most, Math.max(LIMITS.least, Math.round(next.width)));
  next.depth = Math.min(LIMITS.most, Math.max(LIMITS.least, Math.round(next.depth)));
  return { ...next, tables: plan.tables.map((table) => within(next, table)) };
}

// ---- Guests -------------------------------------------------------------------------------------

export function addGuest(plan: Plan, name: string, group = ""): { plan: Plan; id: number } | null {
  if (plan.guests.length >= LIMITS.guests) return null;
  const id = nextId(plan.guests);
  const guest: Guest = {
    id,
    name: name.slice(0, LIMITS.name),
    group,
    note: "",
    table: null,
    seat: 0,
  };
  return { plan: { ...plan, guests: [...plan.guests, guest] }, id };
}

export const editGuest = (
  plan: Plan,
  id: number,
  change: Partial<Pick<Guest, "name" | "group" | "note">>,
): Plan => ({
  ...plan,
  guests: plan.guests.map((guest) => (guest.id === id ? { ...guest, ...change } : guest)),
});

export const removeGuest = (plan: Plan, id: number): Plan => ({
  ...plan,
  guests: plan.guests.filter((guest) => guest.id !== id),
  rules: plan.rules.filter((rule) => rule.a !== id && rule.b !== id),
});

/** Who sits at a table, by seat. */
export function seated(plan: Pick<Plan, "guests">, table: number): Map<number, Guest> {
  return new Map(
    plan.guests.flatMap((guest) => (guest.table === table ? [[guest.seat, guest] as const] : [])),
  );
}

export const unseat = (plan: Plan, id: number): Plan => ({
  ...plan,
  guests: plan.guests.map((guest) =>
    guest.id === id ? { ...guest, table: null, seat: 0 } : guest,
  ),
});

/**
 * Seats a guest. Without a seat named it is the first free one, and nothing changes when the table is
 * full. Whoever sits on the seat named changes places with the guest.
 */
export function seat(plan: Plan, id: number, table: number, at: number | null): Plan {
  const guest = plan.guests.find((one) => one.id === id);
  const target = plan.tables.find((one) => one.id === table);
  if (!guest || !target) return plan;
  const taken = seated(plan, table);
  let place = at;
  if (place === null) {
    if (guest.table === table) return plan;
    place = 0;
    while (taken.has(place)) place++;
  }
  if (place < 0 || place >= target.seats) return plan;
  const other = taken.get(place);
  return {
    ...plan,
    guests: plan.guests.map((one) =>
      one.id === id
        ? { ...one, table, seat: place }
        : one.id === other?.id
          ? { ...one, table: guest.table, seat: guest.seat }
          : one,
    ),
  };
}

// ---- Rules --------------------------------------------------------------------------------------

/** At desks, the desks around count as near too: friends and rivals can talk across an aisle. */
const NEXT_DESK = 100;

/** Whether people at two tables sit together. */
export function isNear(a: Table, b: Table): boolean {
  if (a.id === b.id) return true;
  if (a.shape !== "desk" || b.shape !== "desk") return false;
  const gap = gaps(a, b);
  return gap.x < NEXT_DESK && gap.y < NEXT_DESK;
}

/** Adds a rule. One for the same two people takes the place of an older one. */
export function addRule(plan: Plan, kind: Rule["kind"], a: number, b: number): Plan | null {
  if (a === b) return null;
  const rules = plan.rules.filter(
    (rule) => !((rule.a === a && rule.b === b) || (rule.a === b && rule.b === a)),
  );
  if (rules.length >= LIMITS.rules) return null;
  return { ...plan, rules: [...rules, { id: nextId(plan.rules), kind, a, b }] };
}

/** The rules that the seats do not keep. A guest without a seat breaks none yet. */
export function broken(plan: Plan): Rule[] {
  const tables = new Map(plan.tables.map((table) => [table.id, table]));
  const at = new Map(
    plan.guests.map((guest) => [
      guest.id,
      guest.table === null ? null : (tables.get(guest.table) ?? null),
    ]),
  );
  return plan.rules.filter((rule) => {
    const [a, b] = [at.get(rule.a) ?? null, at.get(rule.b) ?? null];
    return a !== null && b !== null && isNear(a, b) !== (rule.kind === "together");
  });
}

export function ruleWords(plan: Plan, rule: Rule): string {
  const name = (id: number) => {
    const guest = plan.guests.find((one) => one.id === id);
    return guest ? nameOf(guest) : "";
  };
  return `${name(rule.a)} and ${name(rule.b)} should sit ${rule.kind === "together" ? "together" : "apart"}`;
}

// ---- A guest list -------------------------------------------------------------------------------

export const COLUMN_KINDS = ["name", "last", "group", "note"] as const;
export type ColumnKind = (typeof COLUMN_KINDS)[number];
export type Columns = Record<ColumnKind, number>;

export function kindOf(heading: string): ColumnKind | null {
  const text = heading
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\s._-]+/g, " ")
    .trim();
  if (/^(?:last|family) ?name$|^surname$/.test(text)) return "last";
  if (
    /^(?:(?:full|first|given|guest|student|person) ?)?names?$|^guests?$|^students?$|^नाम$|^अतिथि$/.test(
      text,
    )
  )
    return "name";
  if (
    /^(?:group|party|family|side|household|category|relation(?:ship)?|team|class|company)$|^समूह$|^परिवार$/.test(
      text,
    )
  )
    return "group";
  if (
    /^(?:notes?|meals?|diet(?:ary)?(?: (?:needs|requirements))?|food|menu|remarks?|comments?)$/.test(
      text,
    )
  )
    return "note";
  return null;
}

/** The columns by their headings; without headings, name and group in turn. */
export function guessColumns(names: readonly string[]): Columns {
  const columns: Columns = { name: -1, last: -1, group: -1, note: -1 };
  names.forEach((name, index) => {
    const kind = kindOf(name);
    if (kind && columns[kind] < 0) columns[kind] = index;
  });
  if (Object.values(columns).every((index) => index < 0))
    (["name", "group"] as const).forEach((kind, index) => {
      if (index < names.length) columns[kind] = index;
    });
  return columns;
}

/** Adds the guests of a list after those there are. Someone listed already is not added again. */
export function guestsFrom(
  plan: Plan,
  rows: readonly (readonly string[])[],
  columns: Columns,
): { plan: Plan; added: number; known: number; left: number } {
  const cell = (row: readonly string[], kind: ColumnKind, most: number) =>
    (columns[kind] >= 0 ? (row[columns[kind]] ?? "") : "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, most);
  const key = (name: string, group: string) => `${name}\n${group}`.toLowerCase();
  const there = new Set(plan.guests.map((guest) => key(guest.name, guest.group)));
  const guests = [...plan.guests];
  let [added, known, left] = [0, 0, 0];
  let id = nextId(plan.guests);
  for (const row of rows) {
    const name = `${cell(row, "name", LIMITS.name)} ${cell(row, "last", LIMITS.name)}`
      .trim()
      .slice(0, LIMITS.name);
    const group = cell(row, "group", LIMITS.group);
    if (name === "") continue;
    // Only those who were there before the list: two guests of a list may share a name.
    if (there.has(key(name, group))) known++;
    else if (guests.length >= LIMITS.guests) left++;
    else {
      guests.push({ id, name, group, note: cell(row, "note", LIMITS.note), table: null, seat: 0 });
      id++;
      added++;
    }
  }
  return { plan: { ...plan, guests }, added, known, left };
}

// ---- Reading saved work -------------------------------------------------------------------------

export function readPlan(data: unknown): Plan {
  const from = asRecord<Plan>(data);
  const width = asWhole(from.width, LIMITS.least, LIMITS.most);
  const depth = asWhole(from.depth, LIMITS.least, LIMITS.most);
  const tables = uniqueIds(
    asList(from.tables, LIMITS.tables, (item): Table => {
      const table = asRecord<Table>(item);
      const shape = asOneOf(table.shape, SHAPES);
      return within(
        { width, depth },
        {
          id: asWhole(table.id, 1, MAX_ID),
          name: asText(table.name, LIMITS.tableName),
          shape,
          seats: asWhole(table.seats, SEATS[shape].least, SEATS[shape].most),
          x: asWhole(table.x, 0, LIMITS.most),
          y: asWhole(table.y, 0, LIMITS.most),
          turned: asFlag(table.turned),
        },
      );
    }),
  );
  const byId = new Map(tables.map((table) => [table.id, table]));
  const seats = new Set<string>();
  const guests = uniqueIds(
    asList(from.guests, LIMITS.guests, (item): Guest => {
      const guest = asRecord<Guest>(item);
      const table = guest.table === null ? null : asWhole(guest.table, 1, MAX_ID);
      const place = asWhole(guest.seat, 0, SEATS.long.most);
      if (table !== null) {
        const key = `${table} ${place}`;
        if (place >= (byId.get(table)?.seats ?? 0) || seats.has(key)) throw new BadWork();
        seats.add(key);
      }
      return {
        id: asWhole(guest.id, 1, MAX_ID),
        name: asText(guest.name, LIMITS.name),
        group: asText(guest.group, LIMITS.group),
        note: asText(guest.note, LIMITS.note),
        table,
        seat: table === null ? 0 : place,
      };
    }),
  );
  const ids = new Set(guests.map((guest) => guest.id));
  const rules = uniqueIds(
    asList(from.rules, LIMITS.rules, (item): Rule => {
      const rule = asRecord<Rule>(item);
      const [a, b] = [asWhole(rule.a, 1, MAX_ID), asWhole(rule.b, 1, MAX_ID)];
      if (a === b || !ids.has(a) || !ids.has(b)) throw new BadWork();
      return {
        id: asWhole(rule.id, 1, MAX_ID),
        kind: asOneOf(rule.kind, ["together", "apart"]),
        a,
        b,
      };
    }),
  );
  return {
    heading: asText(from.heading, LIMITS.heading),
    width,
    depth,
    front: asText(from.front, LIMITS.front),
    tables,
    guests,
    rules,
    byTable: asFlag(from.byTable),
    byName: asFlag(from.byName),
    colors: asFlag(from.colors),
    paper: asOneOf(from.paper, Object.keys(CHART_PAPERS) as ChartPaper[]),
    turn: asOneOf(from.turn, CHART_TURNS),
  };
}
