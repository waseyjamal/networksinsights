import type { TextEnv } from "@networksinsights/tool-sdk/pdf-marks";
import { packWork, unpackWork } from "@networksinsights/tool-sdk/saved-work";
import { describe, expect, it } from "vitest";
import {
  type Added,
  addAlone,
  addChild,
  addParent,
  addPartner,
  addSibling,
  ancestors,
  blankPerson,
  dateFromGedcom,
  dateToGedcom,
  drawFamily,
  editPerson,
  editTie,
  emptyFamily,
  type Family,
  firstLoop,
  gedcomText,
  joinChild,
  joinPartners,
  LIMITS,
  lookup,
  mayBeLiving,
  moveChild,
  type Refused,
  readFamily,
  readGedcom,
  removePerson,
  TooMany,
  untie,
  withoutLiving,
  writeGedcom,
} from "./logic";

const env = (): TextEnv => ({
  measurer: {
    has: (code) => code < 0x2100,
    width: (text, _key, size) => ([...text].length * size) / 2,
  },
  tally: { missing: {} },
});

const ok = (made: Added | Refused): Added => {
  if ("error" in made) throw new Error(made.error);
  return made;
};
const fine = (made: Family | Refused): Family => {
  if ("error" in made) throw new Error(made.error);
  return made;
};

/** 1 Asha, her parents 2 and 3, her husband 4, their children 5 and 6, and her brother 7. */
function small(): Family {
  let family = ok(addAlone(emptyFamily())).family;
  family = editPerson(family, 1, { given: "Asha", surname: "Rao", sex: "female" });
  family = ok(addParent(family, 1, "male")).family;
  family = ok(addParent(family, 1, "female")).family;
  family = ok(addPartner(family, 1)).family;
  family = editPerson(family, 4, { given: "Tom", surname: "Hill" });
  const couple = lookup(family).unionsOf(1)[0]?.id ?? 0;
  family = ok(addChild(family, 1, couple)).family;
  family = ok(addChild(family, 1, couple)).family;
  return ok(addSibling(family, 1)).family;
}
const ties = (family: Family) =>
  family.unions.map(({ a, b, children }) => `${a}+${b}: ${children.map((one) => one.id)}`);

describe("building a family", () => {
  it("adds parents, a partner, children and a brother in their places", () => {
    const family = small();
    expect(ties(family)).toEqual(["2+3: 1,7", "1+4: 5,6"]);
    const person = (id: number) => lookup(family).person(id);
    expect(person(2)).toMatchObject({ sex: "male", surname: "Rao" });
    expect(person(3)).toMatchObject({ sex: "female", surname: "" });
    expect(person(4)?.sex).toBe("male");
    // The father's surname, whoever the child was added to.
    expect(person(5)?.surname).toBe("Hill");
    expect(family.center).toBe(1);
  });

  it("says why something cannot be", () => {
    const family = small();
    expect(addParent(family, 1, "male")).toEqual({
      error: expect.stringContaining("Both parents"),
    });
    expect(addSibling(family, 4)).toEqual({ error: expect.stringContaining("Add a father") });
    expect(joinPartners(family, 1, 4)).toEqual({ error: expect.stringContaining("couple") });
    expect(joinPartners(family, 1, 1)).toHaveProperty("error");
    // Her own child as a child of her parents is odd but possible; her father as her child is not.
    expect(joinChild(family, 2, 2, "birth")).toEqual({
      error: expect.stringContaining("ancestor"),
    });
    expect(joinChild(family, 2, 5, "birth")).toHaveProperty("error");
    expect(joinChild(family, 2, 7, "adopted")).not.toHaveProperty("error");
    const full = {
      ...family,
      people: Array.from({ length: LIMITS.people }, (_, i) => blankPerson(i + 1)),
    };
    for (const made of [addAlone(full), addPartner(full, 1), addChild(full, 1, null)])
      expect(made).toEqual({ error: expect.stringContaining("1,000 people") });
  });

  it("keeps children when a parent is removed, and drops couples of nobody", () => {
    const family = small();
    expect(ties(removePerson(family, 2))).toEqual(["3+null: 1,7", "1+4: 5,6"]);
    expect(ties(removePerson(family, 5))).toEqual(["2+3: 1,7", "1+4: 6"]);
    const without = removePerson(family, 1);
    expect(ties(without)).toEqual(["2+3: 7", "4+null: 5,6"]);
    expect(without.center).toBe(4);
    let last = family;
    for (const { id } of family.people) last = removePerson(last, id);
    expect(last).toMatchObject({ people: [], unions: [], center: null });
  });

  it("unties a couple or a child, and moves children along the row", () => {
    const family = small();
    expect(ties(untie(family, 2, null))).toEqual(["2+3: 1,7", "1+null: 5,6"]);
    expect(ties(untie(family, 2, 5))).toEqual(["2+3: 1,7", "1+4: 6"]);
    const moved = moveChild(family, 6, -1);
    expect(moved && ties(moved)[1]).toBe("1+4: 6,5");
    expect(moveChild(family, 6, 1)).toBeNull();
    expect(moveChild(family, 4, 1)).toBeNull();
  });

  it("finds ancestors, and someone who is their own", () => {
    const family = small();
    expect([...ancestors(lookup(family), 5)].sort()).toEqual([1, 2, 3, 4]);
    expect(firstLoop(family)).toBeNull();
    const circle = {
      ...family,
      unions: [
        ...family.unions,
        {
          id: 9,
          a: 5,
          b: null,
          kind: "partners" as const,
          date: "",
          children: [{ id: 2, tie: "birth" as const }],
        },
      ],
    };
    expect([1, 2, 5]).toContain(firstLoop(circle));
  });
});

describe("people who may be alive", () => {
  const person = (change: object) => ({ ...blankPerson(1), given: "Asha", ...change });
  it("are those nobody said died, born in the last 110 years or nobody knows when", () => {
    expect(mayBeLiving(person({}), 2026)).toBe(true);
    expect(mayBeLiving(person({ birth: "12 Mar 1950" }), 2026)).toBe(true);
    expect(mayBeLiving(person({ birth: "about 1915" }), 2026)).toBe(false);
    expect(mayBeLiving(person({ birth: "1950", died: true }), 2026)).toBe(false);
    expect(mayBeLiving(person({ birth: "1950", death: "2001" }), 2026)).toBe(false);
  });

  it("have only their names left", () => {
    let family = editPerson(small(), 1, {
      birth: "1980",
      note: "secret",
      photo: "x",
      birthPlace: "Pune",
    });
    family = editPerson(family, 2, { birth: "1900", death: "1970", note: "kept" });
    family = { ...family, unions: family.unions.map((union) => ({ ...union, date: "2005" })) };
    const hidden = withoutLiving(family, 2026);
    expect(lookup(hidden).person(1)).toEqual({
      ...blankPerson(1),
      given: "Asha",
      surname: "Rao",
      sex: "female",
    });
    expect(lookup(hidden).person(2)).toMatchObject({ birth: "1900", note: "kept" });
    expect(hidden.unions.map((union) => union.date)).toEqual(["", ""]);
  });
});

describe("GEDCOM dates", () => {
  it.each([
    ["12 JAN 1950", "12 Jan 1950"],
    ["ABT 1900", "about 1900"],
    ["BEF MAR 1871", "before Mar 1871"],
    ["BET 1890 AND 1895", "between 1890 and 1895"],
    ["FROM 1901 TO 1903", "from 1901 to 1903"],
    ["(at harvest time)", "at harvest time"],
    ["1950", "1950"],
  ])("%s reads as %s, and goes back", (gedcom, words) => {
    expect(dateFromGedcom(gedcom)).toBe(words);
    expect(dateToGedcom(words)).toBe(gedcom);
  });

  it("are written from what people type, and never guessed", () => {
    expect(dateToGedcom("1950-01-12")).toBe("12 JAN 1950");
    expect(dateToGedcom("January 12, 1950")).toBe("12 JAN 1950");
    expect(dateToGedcom("3rd September 1950")).toBe("3 SEP 1950");
    expect(dateToGedcom("circa 1820")).toBe("ABT 1820");
    expect(dateToGedcom("3/4/1950")).toBe("(3/4/1950)");
    expect(dateToGedcom("45 Jan 1950")).toBe("(45 Jan 1950)");
    expect(dateToGedcom("Ma 1950")).toBe("(Ma 1950)");
    expect(dateToGedcom(" ")).toBe("");
  });
});

const bytes = (text: string) => new TextEncoder().encode(text);

describe("GEDCOM files", () => {
  const people = (family: Pick<Family, "people">) =>
    family.people.map(({ id: _, ...rest }) => rest);

  it("come back with the same people and ties", () => {
    let family = editPerson(small(), 1, {
      birth: "12 Jan 1950",
      birthPlace: "Pune, India",
      note: `Wrote home @ every week.\n\n${"She kept a long diary about it. ".repeat(12)}end`,
    });
    family = editPerson(family, 2, { given: "कमल", died: true });
    family = editPerson(family, 3, { given: "Jo/Ann", death: "3/4/1999", died: true });
    family = editTie(family, 2, 6, "adopted");
    family = {
      ...family,
      unions: family.unions.map((one) => ({ ...one, kind: "divorced", date: "1975" })),
    };
    const text = gedcomText(bytes(writeGedcom(family)));
    if ("error" in text) throw new Error(text.error);
    const read = readGedcom(text.text);
    if ("error" in read) throw new Error(read.error);
    expect(read.notes).toEqual([]);
    const expected = people(editPerson(family, 3, { given: "Jo-Ann" }));
    expect(people(read)).toEqual(expected);
    expect(read.unions.map(({ children, kind, date }) => ({ children, kind, date }))).toEqual(
      family.unions.map(({ children, kind, date }) => ({ children, kind, date })),
    );
    for (const [index, { a, b }] of read.unions.entries())
      expect([a, b].sort()).toEqual([family.unions[index]?.a, family.unions[index]?.b].sort());
    for (const line of text.text.split("\r\n")) expect([...line].length).toBeLessThanOrEqual(255);
  });

  it("from other programs are read: 5.5.1 and 7.0, with what is left out counted", () => {
    const text = [
      "0 HEAD",
      "1 GEDC",
      "2 VERS 7.0",
      "0 @I1@ INDI",
      "1 NAME John /Smith/ Jr",
      "1 SEX M",
      "1 BIRT",
      "2 DATE ABT 1900",
      "2 PLAC Leeds,  England",
      "1 NOTE @N1@",
      "1 OBJE @O1@",
      "1 FAMS @F1@",
      "0 @I2@ INDI",
      "1 NAME",
      "2 GIVN Mary",
      "2 SURN Jones",
      "1 SEX F",
      "1 DEAT Y",
      "0 @I3@ INDI",
      "1 NAME Ann /Smith/",
      "1 FAMC @F1@",
      "2 PEDI ADOPTED",
      "0 @N1@ NOTE A sailor",
      "1 CONC  and a cook.",
      "0 @S1@ SOUR",
      "0 @F1@ FAM",
      "1 HUSB @I1@",
      "1 WIFE @I2@",
      "1 CHIL @I3@",
      "1 CHIL @I99@",
      "0 TRLR",
    ].join("\n");
    const read = readGedcom(text);
    if ("error" in read) throw new Error(read.error);
    expect(read.people).toMatchObject([
      {
        given: "John Jr",
        surname: "Smith",
        sex: "male",
        birth: "about 1900",
        birthPlace: "Leeds, England",
        note: "A sailor and a cook.",
      },
      { given: "Mary", surname: "Jones", sex: "female", died: true },
      { given: "Ann" },
    ]);
    expect(read.unions).toEqual([
      { id: 1, a: 1, b: 2, kind: "partners", date: "", children: [{ id: 3, tie: "adopted" }] },
    ]);
    expect(read.notes).toEqual([
      expect.stringContaining("photos of 1 person"),
      expect.stringContaining("1 source or picture record"),
    ]);
  });

  it("with a circle lose the tie that closes it", () => {
    const text =
      "0 HEAD\n0 @I1@ INDI\n0 @I2@ INDI\n0 @F1@ FAM\n1 HUSB @I1@\n1 CHIL @I2@\n0 @F2@ FAM\n1 HUSB @I2@\n1 CHIL @I1@\n0 TRLR";
    const read = readGedcom(text);
    if ("error" in read) throw new Error(read.error);
    expect(read.unions).toHaveLength(1);
    expect(firstLoop(read)).toBeNull();
    expect(read.notes[0]).toContain("own ancestor");
  });

  it("that cannot be read safely are refused", () => {
    expect(gedcomText(bytes("hello"))).toEqual({ error: expect.stringContaining("0 HEAD") });
    const ansel = new Uint8Array([
      ...bytes("0 HEAD\n1 CHAR ANSEL\n0 @I1@ INDI\n1 NAME Ren"),
      0xe2,
      0x65,
    ]);
    expect(gedcomText(ansel)).toEqual({ error: expect.stringContaining("ANSEL") });
    expect(gedcomText(bytes("0 HEAD\n1 CHAR ANSEL\n"))).toHaveProperty("text");
    const old = new Uint8Array([...bytes("0 HEAD\n1 CHAR ANSI\n0 @I1@ INDI\n1 NAME Ren"), 0xe9]);
    expect(gedcomText(old)).toEqual({ text: expect.stringContaining("René") });
    expect(readGedcom("0 HEAD\n0 TRLR")).toHaveProperty("error");
    // Levels that jump, and lines that are none, do no harm.
    expect(
      readGedcom("0 HEAD\n9 X y\n\ngarbage\n0 @I1@ INDI\n42 NAME A /B/\n0 TRLR"),
    ).toMatchObject({
      people: [{ given: "A", surname: "B" }],
    });
  });
});

describe("saved trees", () => {
  const open = (family: unknown) => unpackWork(packWork("t", 1, family), "t", 1, readFamily);

  it("come back as they were", () => {
    expect(open(small())).toEqual({ ok: true, work: small() });
    expect(open(emptyFamily())).toEqual({ ok: true, work: emptyFamily() });
  });

  it("are refused when the ties make no sense or a photo is not one", () => {
    const family = small();
    const [first] = family.unions;
    if (!first) throw new Error();
    for (const wrong of [
      { ...family, unions: [{ ...first, a: 99 }] },
      { ...family, unions: [{ ...first, b: first.a }] },
      { ...family, unions: [{ ...first, children: [{ id: 2, tie: "birth" }] }] },
      { ...family, unions: [{ ...first, children: [...first.children, ...first.children] }] },
      { ...family, center: 99 },
      { ...family, center: null },
      { ...family, up: 11 },
      editPerson(family, 1, { photo: "https://example.com/a.jpg" }),
      editPerson(family, 1, { photo: "data:image/svg+xml;base64,AAAA" }),
    ])
      expect(open(wrong).ok).toBe(false);
    expect(open(editPerson(family, 1, { photo: "data:image/jpeg;base64,/9j/4A==" })).ok).toBe(true);
  });
});

// ---- The drawing --------------------------------------------------------------------------------

function touching(cards: { key: string; x: number; y: number; width: number; height: number }[]) {
  return cards.flatMap((a, i) =>
    cards
      .slice(i + 1)
      .filter(
        (b) =>
          a.x < b.x + b.width &&
          b.x < a.x + a.width &&
          a.y < b.y + b.height &&
          b.y < a.y + a.height,
      )
      .map((b) => `${a.key} ${b.key}`),
  );
}

/** Lines that run through the inside of a card. */
function struck({ page, cards }: ReturnType<typeof drawFamily>) {
  return page.marks.flatMap((mark) =>
    mark.kind === "line"
      ? cards
          .filter(
            (card) =>
              Math.min(mark.x1, mark.x2) < card.x + card.width - 1 &&
              Math.max(mark.x1, mark.x2) > card.x + 1 &&
              Math.min(mark.y1, mark.y2) < card.y + card.height - 1 &&
              Math.max(mark.y1, mark.y2) > card.y + 1,
          )
          .map((card) => card.key)
      : [],
  );
}

describe("the drawing", () => {
  it("puts parents above, children below, and partners side by side", () => {
    const { cards, shown } = drawFamily(small(), env());
    const at = new Map(cards.map((card) => [card.id, card]));
    const y = (id: number) => at.get(id)?.y ?? 0;
    const x = (id: number) => at.get(id)?.x ?? 0;
    expect(shown).toBe(7);
    expect(cards).toHaveLength(7);
    expect([y(2), y(1), y(1), y(5)]).toEqual([y(3), y(4), y(7), y(6)]);
    expect(y(2)).toBeLessThan(y(1));
    expect(y(1)).toBeLessThan(y(5));
    // The man of a couple at the left, whoever the tree is about.
    expect(x(2)).toBeLessThan(x(3));
    expect(x(4)).toBeLessThan(x(1));
  });

  it("shows only the generations asked for", () => {
    const ids = (change: Partial<Family>) =>
      drawFamily({ ...small(), ...change }, env())
        .cards.map((card) => card.id)
        .sort();
    expect(ids({ up: 0 })).toEqual([1, 4, 5, 6]);
    expect(ids({ down: 0 })).toEqual([1, 2, 3, 4, 7]);
    expect(ids({ siblings: false, down: 0 })).toEqual([1, 2, 3, 4]);
    expect(ids({ center: 5 })).toEqual([1, 2, 3, 4, 5, 6]);
  });

  it("draws someone who belongs in two places twice, and says so", () => {
    // Cousins who marry: both have the same grandparents.
    let family = small();
    family = ok(addChild(family, 7, null)).family;
    family = fine(joinPartners(family, 5, 8));
    family = ok(addChild(family, 5, lookup(family).unionsOf(5)[0]?.id ?? 0)).family;
    const drawn = drawFamily({ ...family, center: 9 }, env());
    const count = (id: number) => drawn.cards.filter((card) => card.id === id).length;
    expect([count(2), count(3), count(5), count(8)]).toEqual([2, 2, 1, 1]);
    const words = drawn.page.marks.filter(
      (mark) => mark.kind === "text" && mark.text === "Shown in two places",
    );
    expect(words).toHaveLength(4);
    expect(new Set(drawn.cards.map((card) => card.key)).size).toBe(drawn.cards.length);
  });

  it("leads lines over the cards to a third and fourth partner", () => {
    let family = ok(addAlone(emptyFamily())).family;
    for (let partner = 0; partner < 4; partner++) {
      const made = ok(addPartner(family, 1));
      const union = lookup(made.family).unionsOf(1).at(-1)?.id ?? 0;
      family = ok(addChild(made.family, 1, union)).family;
      family = ok(addChild(family, 1, union)).family;
    }
    family = ok(addChild(family, 1, null)).family;
    const drawn = drawFamily(family, env());
    expect(drawn.cards).toHaveLength(14);
    expect(touching(drawn.cards)).toEqual([]);
    expect(struck(drawn)).toEqual([]);
  });

  it("takes two people who married twice as one couple", () => {
    const family = small();
    const again = { id: 9, a: 4, b: 1, kind: "married" as const, date: "", children: [] };
    const drawn = drawFamily({ ...family, unions: [...family.unions, again] }, env());
    expect(drawn.cards).toHaveLength(7);
    expect(touching(drawn.cards)).toEqual([]);
  });

  it("never lets cards touch or a line cross one, in 150 random families", () => {
    let state = 5;
    const next = (below: number) => {
      state = (state * 1103515245 + 12345) % 2147483648;
      return Math.floor((state / 2147483648) * below);
    };
    for (let round = 0; round < 150; round++) {
      let family = ok(addAlone(emptyFamily())).family;
      for (let step = 0; step < 30; step++) {
        const id = 1 + next(family.people.length);
        const unions = lookup(family).unionsOf(id);
        const made = [
          () => addParent(family, id, next(2) ? "male" : "female"),
          () => addPartner(family, id),
          () => addChild(family, id, unions[next(unions.length || 1)]?.id ?? null),
          () => addSibling(family, id),
        ][next(4)]?.();
        if (made && !("error" in made)) family = made.family;
        family = editPerson(family, id, {
          given: "Anna Maria Louisa ".repeat(next(4)),
          birth: next(2) ? "12 January 1950" : "",
        });
      }
      const center = 1 + next(family.people.length);
      const drawn = drawFamily({ ...family, center, up: 4, down: 4 }, env());
      expect(touching(drawn.cards), `family ${round}`).toEqual([]);
      expect(struck(drawn), `family ${round}`).toEqual([]);
      for (const card of drawn.cards) {
        expect(card.x).toBeGreaterThanOrEqual(0);
        expect(card.x + card.width).toBeLessThanOrEqual(drawn.page.width);
        expect(card.y + card.height).toBeLessThanOrEqual(drawn.page.height);
      }
    }
  });

  it("stops before a drawing nobody could read", () => {
    let family = ok(addAlone(emptyFamily())).family;
    // Everyone with everyone: each generation is two people with the same two parents.
    for (let generation = 0; generation < 12; generation++) {
      const [a = 1, b = 0] = family.people.slice(-2).map((person) => person.id);
      const couple = b ? fine(joinPartners(family, a, b)) : ok(addPartner(family, a)).family;
      const union = couple.unions.at(-1)?.id ?? 0;
      family = ok(addChild(couple, a, union)).family;
      family = ok(addChild(family, a, union)).family;
    }
    const last = family.people.at(-1)?.id ?? 0;
    expect(() => drawFamily({ ...family, center: last, up: 10 }, env())).toThrow(TooMany);
  });
});
