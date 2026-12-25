import type { Mark, TextEnv } from "@networksinsights/tool-sdk/pdf-marks";
import { packWork, unpackWork } from "@networksinsights/tool-sdk/saved-work";
import { describe, expect, it } from "vitest";
import {
  addGuest,
  addRule,
  addTable,
  allPages,
  broken,
  CARD,
  drawRoom,
  editTable,
  emptyPlan,
  fillSeats,
  type Guest,
  guessColumns,
  guestsFrom,
  isNear,
  type Layout,
  LIMITS,
  layOut,
  overlaps,
  type Plan,
  readPlan,
  removeGuest,
  removeTable,
  resizeRoom,
  SEATS,
  SHAPES,
  type Shape,
  seat,
  seated,
  shapeOf,
} from "./logic";

const env = (): TextEnv => ({
  measurer: { has: () => true, width: (text, _key, size) => ([...text].length * size) / 2 },
  tally: { missing: {} },
});
const people = (count: number, group: (index: number) => string = () => ""): Guest[] =>
  Array.from({ length: count }, (_, index) => ({
    id: index + 1,
    name: `G${index + 1}`,
    group: group(index),
    note: "",
    table: null,
    seat: 0,
  }));
const room = (layout: Partial<Layout>, guests: Guest[] = []): Plan =>
  layOut({ ...emptyPlan(), guests }, { shape: "round", tables: 4, seats: 8, across: 0, ...layout });
const withRules = (plan: Plan, rules: ["together" | "apart", number, number][]) =>
  rules.reduce((now, [kind, a, b]) => addRule(now, kind, a, b) ?? now, plan);
/** Every seat holds one guest at most, and every guest sits on a seat there is. */
function check(plan: Plan) {
  const taken = new Set<string>();
  for (const guest of plan.guests) {
    if (guest.table === null) continue;
    const table = plan.tables.find((one) => one.id === guest.table);
    expect(guest.seat).toBeLessThan(table?.seats ?? 0);
    const key = `${guest.table} ${guest.seat}`;
    expect(taken.has(key)).toBe(false);
    taken.add(key);
  }
}
const tableOf = (plan: Plan, id: number) => plan.guests.find((one) => one.id === id)?.table ?? null;

describe("tables", () => {
  it("have room for every place card, whatever their shape and size", () => {
    for (const shape of SHAPES)
      for (let seats = SEATS[shape].least; seats <= SEATS[shape].most; seats++)
        for (const turned of [false, true]) {
          const { seats: places, width, height } = shapeOf({ shape, seats, turned });
          expect(places).toHaveLength(seats);
          places.forEach((a, index) => {
            expect(Math.abs(a.x) + CARD.width / 2).toBeLessThanOrEqual(width / 2 + 0.01);
            expect(Math.abs(a.y) + CARD.height / 2).toBeLessThanOrEqual(height / 2 + 0.01);
            for (const b of places.slice(index + 1)) {
              const apart =
                Math.abs(a.x - b.x) >= CARD.width - 0.01 ||
                Math.abs(a.y - b.y) >= CARD.height - 0.01;
              expect(apart, `${shape} ${seats} ${turned}`).toBe(true);
            }
          });
        }
  });

  it("stand in rows without touching, inside the walls", () => {
    for (const shape of SHAPES)
      for (const tables of [1, 2, 5, 10, 17, 60])
        for (const across of [0, 5])
          for (const front of ["", "Stage"]) {
            const plan = layOut(
              { ...emptyPlan(), front },
              { shape, tables, seats: shape === "desk" ? 2 : 10, across },
            );
            expect(plan.tables).toHaveLength(tables);
            expect(overlaps(plan), `${shape} ${tables} ${across}`).toEqual([]);
            for (const table of plan.tables) {
              const { width, height } = shapeOf(table);
              expect(table.x - width / 2).toBeGreaterThanOrEqual(-1);
              expect(table.x + width / 2).toBeLessThanOrEqual(plan.width + 1);
              expect(table.y - height / 2).toBeGreaterThanOrEqual(front ? 42 : -1);
              expect(table.y + height / 2).toBeLessThanOrEqual(plan.depth + 1);
            }
          }
  });

  it("come where there is room, and keep their guests when they shrink", () => {
    const plan = room({ tables: 2 });
    const wide = resizeRoom(plan, { width: 2000 });
    const more = addTable(wide, { shape: "round", seats: 8, turned: false });
    expect(more?.plan.tables.at(-1)?.name).toBe("Table 3");
    expect(more && overlaps(more.plan)).toEqual([]);
    const full = room({ tables: LIMITS.tables, seats: 2 });
    expect(addTable(full, { shape: "desk", seats: 1, turned: false })).toBeNull();

    let one = room({ tables: 1, seats: 4 }, people(3));
    one = seat(seat(seat(one, 1, 1, 0), 2, 1, 2), 3, 1, 3);
    const smaller = editTable(one, 1, { seats: 2 });
    check(smaller);
    expect(smaller.guests.map((guest) => [guest.table, guest.seat])).toEqual([
      [1, 0],
      [1, 1],
      [null, 0],
    ]);
    expect(editTable(one, 1, { shape: "desk", seats: 40 }).tables[0]?.seats).toBe(4);
    expect(removeTable(one, 1).guests.every((guest) => guest.table === null)).toBe(true);
    // A table cannot leave the room.
    const [moved] = editTable(one, 1, { x: 99999, y: -5 }).tables;
    expect(moved && moved.x + shapeOf(moved).width / 2).toBeLessThanOrEqual(one.width + 1);
    expect(moved && moved.y - shapeOf(moved).height / 2).toBeGreaterThanOrEqual(-1);
  });
});

describe("guests", () => {
  it("take the first free seat, or change places", () => {
    let plan = room({ tables: 2, seats: 2 }, people(4));
    plan = seat(seat(seat(plan, 1, 1, null), 2, 1, null), 3, 2, null);
    expect(seat(plan, 4, 1, null)).toBe(plan);
    const swapped = seat(plan, 3, 1, 0);
    check(swapped);
    expect(tableOf(swapped, 3)).toBe(1);
    expect(tableOf(swapped, 1)).toBe(2);
    // Someone without a seat takes one: the other stands up.
    expect(tableOf(seat(plan, 4, 1, 0), 1)).toBeNull();
    expect(seat(plan, 4, 1, 7)).toBe(plan);
  });

  it("come from a list once, with their group and note", () => {
    const columns = guessColumns(["First Name", "Surname", "Party", "Dietary requirements"]);
    expect(columns).toEqual({ name: 0, last: 1, group: 2, note: 3 });
    const rows = [
      ["Asha", "Rao", "Bride", "Vegan"],
      ["", "", "Bride", ""],
      ["Sam", "Lee", "", ""],
      ["Sam", "Lee", "", ""],
    ];
    const first = guestsFrom(emptyPlan(), rows, columns);
    expect(first).toMatchObject({ added: 3, known: 0, left: 0 });
    expect(first.plan.guests[0]).toMatchObject({ name: "Asha Rao", group: "Bride", note: "Vegan" });
    expect(guestsFrom(first.plan, rows, columns)).toMatchObject({ added: 0, known: 3 });
    const many = Array.from({ length: 510 }, (_, index) => [`P${index}`]);
    expect(guestsFrom(emptyPlan(), many, guessColumns(["Column 1"]))).toMatchObject({
      added: 500,
      left: 10,
    });
    expect(addGuest({ ...emptyPlan(), guests: people(500) }, "One more")).toBeNull();
  });

  it("take their rules with them when they leave", () => {
    const plan = withRules(room({}, people(3)), [
      ["together", 1, 2],
      ["apart", 2, 3],
      ["apart", 2, 1],
    ]);
    // The last word counts for the same two.
    expect(plan.rules.map((rule) => [rule.kind, rule.a, rule.b])).toEqual([
      ["apart", 2, 3],
      ["apart", 2, 1],
    ]);
    expect(addRule(plan, "apart", 1, 1)).toBeNull();
    expect(removeGuest(plan, 2).rules).toEqual([]);
  });
});

describe("rules", () => {
  it("are watched when seats are given by hand", () => {
    let plan = withRules(room({ tables: 2, seats: 4 }, people(3)), [
      ["together", 1, 2],
      ["apart", 1, 3],
    ]);
    plan = seat(plan, 1, 1, null);
    expect(broken(plan)).toEqual([]);
    plan = seat(seat(plan, 2, 2, null), 3, 1, null);
    expect(broken(plan).map((rule) => rule.kind)).toEqual(["together", "apart"]);
  });

  it("count the desks around as near", () => {
    const { tables } = room({ shape: "desk", tables: 15, seats: 2, across: 5 });
    const near = (id: number) =>
      tables.filter((other) => tables[id - 1] && isNear(tables[id - 1] as never, other)).length;
    expect([near(1), near(8), near(3)]).toEqual([4, 9, 6]);
  });
});

describe("seating everyone", () => {
  it("seats all who fit, keeps groups together, and moves nobody who sits", () => {
    const guests = people(32, (index) => ["Rao", "Khan", "Lee", "Work"][index % 4] ?? "");
    const start = seat(room({ tables: 4, seats: 8 }, guests), 1, 3, 5);
    const { plan, left } = fillSeats(start, 1);
    check(plan);
    expect(left).toEqual([]);
    expect(plan.guests[0]).toMatchObject({ table: 3, seat: 5 });
    for (const table of plan.tables)
      expect(new Set([...seated(plan, table.id).values()].map((one) => one.group)).size).toBe(1);
    expect(fillSeats(start, 1).plan).toEqual(plan);
  });

  it("never breaks a rule, and says who found no place", () => {
    // Three who must be apart, and two tables.
    const three = withRules(room({ tables: 2, seats: 8 }, people(6)), [
      ["apart", 1, 2],
      ["apart", 2, 3],
      ["apart", 1, 3],
    ]);
    const some = fillSeats(three, 5);
    expect(some.left).toHaveLength(1);
    expect(broken(some.plan)).toEqual([]);
    // Two who are to sit together and apart from the same table's guest.
    const tied = seat(
      withRules(room({ tables: 1, seats: 8 }, people(3)), [
        ["together", 1, 2],
        ["apart", 2, 3],
      ]),
      3,
      1,
      null,
    );
    expect(fillSeats(tied, 5).left.map((guest) => guest.id)).toEqual([1, 2]);
    // Too few seats.
    expect(fillSeats(room({ tables: 1, seats: 8 }, people(10)), 1).left).toHaveLength(2);
    expect(fillSeats({ ...emptyPlan(), guests: people(2) }, 1).left).toHaveLength(2);
  });

  it("holds for many rooms with many rules", () => {
    let seated = 0;
    for (let seed = 1; seed <= 40; seed++) {
      const shape: Shape = SHAPES[seed % 3] ?? "round";
      const seats = shape === "desk" ? 2 : 8;
      const tables = shape === "desk" ? 30 : 9;
      const plan = withRules(
        room(
          { shape, tables, seats },
          people(56, (index) => `Family ${(index * seed) % 11}`),
        ),
        Array.from({ length: 24 }, (_, index) => [
          index % 3 === 0 ? "together" : "apart",
          ((index * 7 * seed) % 56) + 1,
          ((index * 13 + seed) % 56) + 1,
        ]),
      );
      const filled = fillSeats(plan, seed);
      check(filled.plan);
      expect(broken(filled.plan), `${shape} ${seed}`).toEqual([]);
      const standing = filled.plan.guests.filter((guest) => guest.table === null);
      expect(new Set(filled.left.map((guest) => guest.id))).toEqual(
        new Set(standing.map((guest) => guest.id)),
      );
      seated += 56 - standing.length;
    }
    expect(seated).toBeGreaterThan(40 * 56 * 0.95);
  });

  it("is quick enough at the limits", () => {
    const plan = withRules(
      room(
        { tables: 60, seats: 9 },
        people(500, (index) => `Family ${index % 90}`),
      ),
      Array.from({ length: 200 }, (_, index) => [
        index % 4 === 0 ? "together" : "apart",
        index + 1,
        ((index * 3) % 290) + 205,
      ]),
    );
    const start = performance.now();
    const filled = fillSeats(plan, 9);
    expect(performance.now() - start).toBeLessThan(10_000);
    expect(filled.left).toEqual([]);
    expect(broken(filled.plan)).toEqual([]);
  });
});

describe("saved plans", () => {
  const open = (work: unknown) => unpackWork(packWork("t", 1, work), "t", 1, readPlan);
  it("come back as they were, and are refused when they make no sense", () => {
    const plan = withRules(
      fillSeats(room({ tables: 2, front: "Stage" } as never, people(10)), 3).plan,
      [["together", 1, 2]],
    );
    expect(open(plan)).toEqual({ ok: true, work: plan });
    const [first, second, ...others] = plan.guests;
    for (const wrong of [
      { ...plan, width: 10 },
      { ...plan, guests: [{ ...first, table: 99 }] },
      { ...plan, guests: [{ ...first, seat: 8 }] },
      {
        ...plan,
        guests: [first, { ...second, table: first?.table, seat: first?.seat }, ...others],
      },
      { ...plan, rules: [{ id: 1, kind: "apart", a: 1, b: 77 }] },
      { ...plan, tables: [{ ...plan.tables[0], seats: 21 }] },
    ])
      expect(open(wrong).ok).toBe(false);
  });
});

describe("the drawing", () => {
  const texts = (marks: readonly Mark[]) =>
    marks.flatMap((mark) => (mark.kind === "text" ? [mark] : []));

  it("writes every guest on the plan and on both lists, inside the page", () => {
    const { plan } = fillSeats(
      room(
        { tables: 60, seats: 9 },
        people(500, (index) => `Family ${index % 90}`),
      ),
      2,
    );
    const pages = allPages({ ...plan, heading: "Wedding" }, env());
    const [first, ...lists] = pages;
    expect(texts(first?.marks ?? []).filter((mark) => /^G\d+$/.test(mark.text))).toHaveLength(500);
    const words = lists.flatMap((page) => texts(page.marks).map((mark) => mark.text));
    expect(words.filter((word) => /^\d+\. G\d+$/.test(word))).toHaveLength(500);
    expect(words.filter((word) => /^G\d+$/.test(word))).toHaveLength(500);
    for (const page of pages)
      for (const mark of texts(page.marks)) {
        expect(mark.x).toBeGreaterThanOrEqual(0);
        expect(mark.x).toBeLessThanOrEqual(page.width);
        expect(mark.y).toBeLessThanOrEqual(page.height);
      }
  });

  it("leaves the lists out when asked, and marks who has no seat", () => {
    const plan = room({ tables: 1, seats: 2 }, people(3));
    expect(allPages({ ...plan, byTable: false, byName: false }, env())).toHaveLength(1);
    const filled = fillSeats(plan, 1).plan;
    const words = allPages(filled, env()).flatMap((page) =>
      texts(page.marks).map((mark) => mark.text),
    );
    expect(words).toContain("Without a seat");
    const { left, top, page } = drawRoom({ ...plan, heading: "Dinner" }, env());
    expect(left + plan.width).toBeLessThanOrEqual(page.width);
    expect(top + plan.depth).toBeLessThanOrEqual(page.height);
  });
});
