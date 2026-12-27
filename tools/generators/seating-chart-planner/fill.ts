import { type Guest, isNear, type Plan, type Table } from "./seating";

// Seating everyone who has no seat yet (ADR 0096). Rules are never broken: whoever finds no place
// that keeps them stays without a seat, and the page says who. Groups are kept together where there is
// room. It tries many orders and keeps the best one. The same seed gives the same plan. Pure.

const TRIES = 60;

/** A small random generator (mulberry32): fractions from 0 up to 1. */
function fractions(seed: number): () => number {
  let state = seed | 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed);
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 2 ** 32;
  };
}

/** People who are tied together by rules, however many steps, and everyone else alone. */
function bundles(plan: Plan, waiting: readonly Guest[]): Guest[][] {
  const root = new Map(waiting.map((guest) => [guest.id, guest.id]));
  const find = (id: number): number => {
    let at = id;
    while (root.get(at) !== at) at = root.get(at) ?? at;
    return at;
  };
  for (const { kind, a, b } of plan.rules)
    if (kind === "together" && root.has(a) && root.has(b)) root.set(find(a), find(b));
  const found = new Map<number, Guest[]>();
  for (const guest of waiting) {
    const id = find(guest.id);
    found.set(id, [...(found.get(id) ?? []), guest]);
  }
  return [...found.values()];
}

export interface Filled {
  plan: Plan;
  /** Who found no place. */
  left: Guest[];
}

export function fillSeats(plan: Plan, seed: number): Filled {
  const waiting = plan.guests.filter((guest) => guest.table === null);
  if (waiting.length === 0 || plan.tables.length === 0) return { plan, left: waiting };
  const random = fractions(seed);
  const { tables } = plan;
  const near = new Map(
    tables.map((table) => [
      table.id,
      tables.filter((other) => isNear(table, other)).map(({ id }) => id),
    ]),
  );
  const ties = new Map<number, { other: number; together: boolean }[]>();
  for (const { kind, a, b } of plan.rules)
    for (const [one, other] of [
      [a, b],
      [b, a],
    ] as const)
      ties.set(one, [...(ties.get(one) ?? []), { other, together: kind === "together" }]);
  const groupOf = (guest: Guest) => guest.group.trim().toLowerCase();
  const sizes = new Map<string, number>();
  for (const guest of waiting) sizes.set(groupOf(guest), (sizes.get(groupOf(guest)) ?? 0) + 1);
  const all = bundles(plan, waiting);
  /** Desks in rows let people who belong together sit at two of them. */
  const desks = tables.some((table) => table.shape === "desk");

  let best: { at: Map<number, number>; left: Guest[]; score: number } | null = null;
  for (let attempt = 0; attempt < TRIES; attempt++) {
    const at = new Map<number, number>();
    const free = new Map(tables.map((table) => [table.id, table.seats]));
    const groups = new Map(tables.map((table) => [table.id, new Map<string, number>()]));
    const put = (guest: Guest, table: number, by: 1 | -1) => {
      free.set(table, (free.get(table) ?? 0) - by);
      const here = groups.get(table);
      here?.set(groupOf(guest), (here.get(groupOf(guest)) ?? 0) + by);
      if (by === 1) at.set(guest.id, table);
      else at.delete(guest.id);
    };
    for (const guest of plan.guests) if (guest.table !== null) put(guest, guest.table, 1);
    const may = (guest: Guest, table: number) =>
      (ties.get(guest.id) ?? []).every(({ other, together }) => {
        const place = at.get(other);
        return typeof place === "undefined" || near.get(table)?.includes(place) === together;
      });

    // Large bundles first, then the groups in one piece, the larger ones first, with some luck.
    const luck = new Map(
      [...sizes.keys()].map((group) => [group, random() * (attempt === 0 ? 0 : 1)]),
    );
    const weight = (bundle: readonly Guest[]) => {
      const group = bundle[0] ? groupOf(bundle[0]) : "";
      return group === ""
        ? 0
        : (sizes.get(group) ?? 0) * (1 + (luck.get(group) ?? 0)) + (luck.get(group) ?? 0);
    };
    const tied = (bundle: readonly Guest[]) =>
      bundle.length > 1 || bundle.some((guest) => ties.has(guest.id)) ? bundle.length : 0;
    const order = [...all].sort((a, b) => tied(b) - tied(a) || weight(b) - weight(a));
    const remaining = new Map(sizes);
    const left: Guest[] = [];

    const choose = (bundle: readonly Guest[], need: number): Table | null => {
      let found: Table | null = null;
      let most = Number.NEGATIVE_INFINITY;
      for (const table of tables) {
        const room = free.get(table.id) ?? 0;
        if (room < need || !bundle.every((guest) => may(guest, table.id))) continue;
        const own = bundle.reduce(
          (sum, guest) =>
            sum + (groupOf(guest) === "" ? 0 : (groups.get(table.id)?.get(groupOf(guest)) ?? 0)),
          0,
        );
        const [first] = bundle;
        const group = first ? groupOf(first) : "";
        const coming = group === "" ? need : (remaining.get(group) ?? need);
        // With one's own people; else where the whole group fits closely; else where most of it does.
        const fit = room >= coming ? 5 - (room - coming) * 0.2 : -(coming - room) * 0.3;
        const score = own * 10 + fit + random() * (attempt === 0 ? 0.01 : 1.5);
        if (score > most) {
          most = score;
          found = table;
        }
      }
      return found;
    };
    for (const bundle of order) {
      const one = choose(bundle, bundle.length);
      if (one) for (const guest of bundle) put(guest, one.id, 1);
      else if (desks && bundle.length > 1) {
        // One after the other, each near those who sit already.
        const done: [Guest, number][] = [];
        for (const guest of bundle) {
          const table = choose([guest], 1);
          if (!table) break;
          put(guest, table.id, 1);
          done.push([guest, table.id]);
        }
        if (done.length < bundle.length) {
          for (const [guest, table] of done) put(guest, table, -1);
          left.push(...bundle);
        }
      } else left.push(...bundle);
      for (const guest of bundle)
        remaining.set(groupOf(guest), (remaining.get(groupOf(guest)) ?? 1) - 1);
    }
    // Nobody left standing counts most; then few tables for each group.
    let torn = 0;
    for (const here of groups.values())
      for (const [group, count] of here) if (group !== "" && count > 0) torn++;
    const score = -left.length * 1000 - torn;
    if (!best || score > best.score) best = { at, left, score };
  }
  if (!best) return { plan, left: waiting };

  // Seats in the order of the groups, so that people who came together sit side by side.
  const taken = new Set(
    plan.guests.flatMap((guest) => (guest.table === null ? [] : [`${guest.table} ${guest.seat}`])),
  );
  const seats = new Map<number, { table: number; seat: number }>();
  const places = best.at;
  const inOrder = all
    .map((bundle) => ({ bundle, group: bundle[0] ? groupOf(bundle[0]) : "" }))
    .sort((a, b) => a.group.localeCompare(b.group, "en"))
    .flatMap(({ bundle }) => bundle);
  for (const guest of inOrder) {
    const table = places.get(guest.id);
    if (typeof table === "undefined") continue;
    let seat = 0;
    while (taken.has(`${table} ${seat}`)) seat++;
    taken.add(`${table} ${seat}`);
    seats.set(guest.id, { table, seat });
  }
  return {
    plan: {
      ...plan,
      guests: plan.guests.map((guest) => ({ ...guest, ...(seats.get(guest.id) ?? {}) })),
    },
    left: best.left,
  };
}
