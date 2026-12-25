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

// The family of "Family Tree Maker" (ADR 0096): people, and the couples (or single parents) that have
// children together. A person may be a child of more than one couple, by birth and by adoption, and
// may have several partners. Nobody can be their own ancestor. Pure.

export const LIMITS = {
  people: 1000,
  photos: 100,
  name: 60,
  date: 40,
  place: 80,
  note: 500,
  heading: 100,
  /** Characters of one small photo as text: about 45 KB of JPEG. */
  photo: 60_000,
} as const;
export const VERSION = 1;

export const SEXES = ["female", "male", "other"] as const;
export type Sex = (typeof SEXES)[number];
export const KINDS = ["married", "partners", "divorced"] as const;
export type UnionKind = (typeof KINDS)[number];
export const TIES = ["birth", "adopted", "foster", "step"] as const;
export type Tie = (typeof TIES)[number];

export interface Person {
  id: number;
  given: string;
  surname: string;
  sex: Sex;
  birth: string;
  birthPlace: string;
  /** Has died, even when nobody knows when. */
  died: boolean;
  death: string;
  note: string;
  /** A small JPEG as a data address, or "". */
  photo: string;
}

export interface Union {
  id: number;
  a: number;
  /** Null for a parent whose partner is not known. */
  b: number | null;
  kind: UnionKind;
  date: string;
  /** In the order they stand. */
  children: { id: number; tie: Tie }[];
}

export interface Family {
  heading: string;
  people: Person[];
  unions: Union[];
  /** Whom the tree is drawn around. */
  center: number | null;
  /** Generations above and below. */
  up: number;
  down: number;
  siblings: boolean;
  photos: boolean;
  places: boolean;
  /** Shows only the names of people who may be alive. */
  hideLiving: boolean;
  paper: ChartPaper;
  turn: ChartTurn;
}
export const MOST_GENERATIONS = 10;

export const emptyFamily = (): Family => ({
  heading: "",
  people: [],
  unions: [],
  center: null,
  up: 3,
  down: 3,
  siblings: true,
  photos: true,
  places: false,
  hideLiving: false,
  paper: "a4",
  turn: "auto",
});

export const blankPerson = (id: number): Person => ({
  id,
  given: "",
  surname: "",
  sex: "other",
  birth: "",
  birthPlace: "",
  died: false,
  death: "",
  note: "",
  photo: "",
});

export const fullName = (person: Person) =>
  `${person.given} ${person.surname}`.replace(/\s+/g, " ").trim();
export const nameOf = (person: Person | null | undefined) =>
  (person && fullName(person)) || "No name yet";

/** Quick answers about a family. */
export interface Lookup {
  person(id: number | null): Person | null;
  /** The couples a person is one of. */
  unionsOf(id: number): Union[];
  /** The couples a person is a child of, by birth first. */
  parentsOf(id: number): Union[];
}

export function lookup(family: Pick<Family, "people" | "unions">): Lookup {
  const people = new Map(family.people.map((person) => [person.id, person]));
  const own = new Map<number, Union[]>();
  const from = new Map<number, { union: Union; tie: Tie }[]>();
  for (const union of family.unions) {
    for (const id of [union.a, union.b])
      if (id !== null) own.set(id, [...(own.get(id) ?? []), union]);
    for (const { id, tie } of union.children)
      from.set(id, [...(from.get(id) ?? []), { union, tie }]);
  }
  return {
    person: (id) => (id === null ? null : (people.get(id) ?? null)),
    unionsOf: (id) => own.get(id) ?? [],
    parentsOf: (id) =>
      [...(from.get(id) ?? [])]
        .sort((x, y) => Number(x.tie !== "birth") - Number(y.tie !== "birth"))
        .map(({ union }) => union),
  };
}

export const partnerIn = (union: Union, id: number): number | null =>
  union.a === id ? union.b : union.a;

/** Every ancestor of a person. */
export function ancestors(find: Lookup, id: number): Set<number> {
  const found = new Set<number>();
  const open = [id];
  for (let next = open.pop(); typeof next === "number"; next = open.pop())
    for (const union of find.parentsOf(next))
      for (const parent of [union.a, union.b])
        if (parent !== null && !found.has(parent)) {
          found.add(parent);
          open.push(parent);
        }
  return found;
}

// ---- Changing it --------------------------------------------------------------------------------

export type Added = { family: Family; id: number };
/** Why something cannot be done, for the visitor. */
export type Refused = { error: string };

const FULL: Refused = { error: `A tree holds up to ${LIMITS.people.toLocaleString("en")} people.` };

/** Adds the first person, or one with no tie to anyone yet. */
export function addAlone(family: Family): Added | Refused {
  if (family.people.length >= LIMITS.people) return FULL;
  const id = nextId(family.people);
  return {
    family: {
      ...family,
      people: [...family.people, blankPerson(id)],
      center: family.center ?? id,
    },
    id,
  };
}

const opposite = (sex: Sex | null): Sex =>
  sex === "female" ? "male" : sex === "male" ? "female" : "other";

const withUnion = (family: Family, id: number, change: (union: Union) => Union): Family => ({
  ...family,
  unions: family.unions.map((union) => (union.id === id ? change(union) : union)),
});

/** Adds a father or a mother, beside the other parent when there is one. */
export function addParent(family: Family, child: number, sex: Sex): Added | Refused {
  const made = addAlone(family);
  if ("error" in made) return made;
  const [parents] = lookup(family).parentsOf(child);
  if (parents && parents.b !== null) return { error: "Both parents are in the tree already." };
  const surname = family.people.find((person) => person.id === child)?.surname ?? "";
  const next: Family = {
    ...made.family,
    people: made.family.people.map((person) =>
      person.id === made.id ? { ...person, sex, surname: sex === "male" ? surname : "" } : person,
    ),
  };
  if (parents)
    return {
      family: withUnion(next, parents.id, (union) => ({ ...union, b: made.id })),
      id: made.id,
    };
  const union: Union = {
    id: nextId(family.unions),
    a: made.id,
    b: null,
    kind: "married",
    date: "",
    children: [{ id: child, tie: "birth" }],
  };
  return { family: { ...next, unions: [...next.unions, union] }, id: made.id };
}

/** Adds a partner; children of the person alone stay with the person alone. */
export function addPartner(family: Family, id: number): Added | Refused {
  const made = addAlone(family);
  if ("error" in made) return made;
  const sex = opposite(family.people.find((person) => person.id === id)?.sex ?? null);
  const union: Union = {
    id: nextId(family.unions),
    a: id,
    b: made.id,
    kind: "married",
    date: "",
    children: [],
  };
  return {
    family: {
      ...made.family,
      people: made.family.people.map((person) =>
        person.id === made.id ? { ...person, sex } : person,
      ),
      unions: [...made.family.unions, union],
    },
    id: made.id,
  };
}

/** Adds a child of a person, with one of their partners or, with `union` null, with nobody known. */
export function addChild(family: Family, parent: number, union: number | null): Added | Refused {
  const made = addAlone(family);
  if ("error" in made) return made;
  const people = new Map(family.people.map((person) => [person.id, person]));
  const alone = family.unions.find((one) => one.a === parent && one.b === null);
  const target = union ?? alone?.id ?? null;
  const couple = family.unions.find((one) => one.id === target);
  const father = [parent, couple?.a, couple?.b].find(
    (id) => typeof id === "number" && people.get(id)?.sex === "male",
  );
  const surname = (father ? people.get(father) : people.get(parent))?.surname ?? "";
  const child = { id: made.id, tie: "birth" as const };
  const next: Family = {
    ...made.family,
    people: made.family.people.map((person) =>
      person.id === made.id ? { ...person, surname } : person,
    ),
  };
  if (target !== null)
    return {
      family: withUnion(next, target, (one) => ({ ...one, children: [...one.children, child] })),
      id: made.id,
    };
  const single: Union = {
    id: nextId(family.unions),
    a: parent,
    b: null,
    kind: "partners",
    date: "",
    children: [child],
  };
  return { family: { ...next, unions: [...next.unions, single] }, id: made.id };
}

/** Adds a brother or a sister, a child of the same parents. */
export function addSibling(family: Family, id: number): Added | Refused {
  const [parents] = lookup(family).parentsOf(id);
  if (!parents) return { error: "Add a father or a mother first: brothers and sisters share one." };
  return addChild(family, parents.a, parents.id);
}

/** Ties two people who are both in the tree already, as partners. */
export function joinPartners(family: Family, id: number, other: number): Family | Refused {
  if (id === other) return { error: "A person cannot be their own partner." };
  const already = family.unions.some(
    (union) => (union.a === id && union.b === other) || (union.a === other && union.b === id),
  );
  if (already) return { error: "These two are a couple in the tree already." };
  const union: Union = {
    id: nextId(family.unions),
    a: id,
    b: other,
    kind: "married",
    date: "",
    children: [],
  };
  return { ...family, unions: [...family.unions, union] };
}

/** Makes a person who is in the tree already a child of a couple. */
export function joinChild(
  family: Family,
  union: number,
  child: number,
  tie: Tie,
): Family | Refused {
  const couple = family.unions.find((one) => one.id === union);
  if (!couple) return family;
  if (couple.children.some((one) => one.id === child))
    return { error: "This person is a child of this couple already." };
  const find = lookup(family);
  for (const parent of [couple.a, couple.b])
    if (parent !== null && (parent === child || ancestors(find, parent).has(child)))
      return { error: "That would make someone their own ancestor." };
  return withUnion(family, union, (one) => ({
    ...one,
    children: [...one.children, { id: child, tie }],
  }));
}

export const editPerson = (
  family: Family,
  id: number,
  change: Partial<Omit<Person, "id">>,
): Family => ({
  ...family,
  people: family.people.map((person) => (person.id === id ? { ...person, ...change } : person)),
});

export const editUnion = (
  family: Family,
  id: number,
  change: Partial<Pick<Union, "kind" | "date">>,
): Family => withUnion(family, id, (union) => ({ ...union, ...change }));

export const editTie = (family: Family, union: number, child: number, tie: Tie): Family =>
  withUnion(family, union, (one) => ({
    ...one,
    children: one.children.map((each) => (each.id === child ? { ...each, tie } : each)),
  }));

/** Moves a child one place among its brothers and sisters; null when there is no place. */
export function moveChild(family: Family, child: number, by: -1 | 1): Family | null {
  const [parents] = lookup(family).parentsOf(child);
  if (!parents) return null;
  const at = parents.children.findIndex((one) => one.id === child);
  const [here, there] = [parents.children[at], parents.children[at + by]];
  if (!here || !there) return null;
  const children = [...parents.children];
  children[at] = there;
  children[at + by] = here;
  return withUnion(family, parents.id, (union) => ({ ...union, children }));
}

/** Couples that tie nobody to anybody are taken out. */
const swept = (unions: readonly Union[]) =>
  unions.filter((union) => union.b !== null || union.children.length > 0);

/** Takes a person out. Their children stay with the other parent, or with nobody. */
export function removePerson(family: Family, id: number): Family {
  const people = family.people.filter((person) => person.id !== id);
  const unions = family.unions.flatMap((union): Union[] => {
    const children = union.children.filter((child) => child.id !== id);
    if (union.a !== id && union.b !== id) return [{ ...union, children }];
    const left = partnerIn(union, id);
    return left === null ? [] : [{ ...union, a: left, b: null, children }];
  });
  const find = lookup(family);
  const near = [
    ...find.unionsOf(id).flatMap((union) => [partnerIn(union, id), union.children[0]?.id ?? null]),
    ...find.parentsOf(id).map((union) => union.a),
    people[0]?.id ?? null,
  ].find((one) => one !== null);
  return {
    ...family,
    people,
    unions: swept(unions),
    center: family.center === id ? (near ?? null) : family.center,
  };
}

/** Takes the tie between two partners away, or between a child and a couple. Everyone stays. */
export function untie(family: Family, union: number, child: number | null): Family {
  return {
    ...family,
    unions: swept(
      family.unions.flatMap((one): Union[] => {
        if (one.id !== union) return [one];
        if (child !== null)
          return [{ ...one, children: one.children.filter((each) => each.id !== child) }];
        // The children stay with the first of the two.
        return [{ ...one, b: null }];
      }),
    ),
  };
}

export const photoCount = (family: Family) =>
  family.people.filter((person) => person.photo !== "").length;

// ---- Who may be alive ---------------------------------------------------------------------------

/** Nobody is taken to be alive longer than this after their birth. */
const LONGEST_LIFE = 110;

/** The last year named in a date, or null. */
export function yearIn(date: string): number | null {
  const years = [...date.matchAll(/(?<!\d)\d{4}(?!\d)/g)].map(([year]) => Number(year));
  return years.at(-1) ?? null;
}

/** Whether a person may be alive in a year: nobody said they died, and they were not born long ago. */
export function mayBeLiving(person: Person, thisYear: number): boolean {
  if (person.died || person.death.trim() !== "") return false;
  const born = yearIn(person.birth);
  return born === null || thisYear - born <= LONGEST_LIFE;
}

/** A family in which people who may be alive have only their names. */
export function withoutLiving<T extends Pick<Family, "people" | "unions">>(
  family: T,
  thisYear: number,
): T {
  const living = new Set(
    family.people.filter((person) => mayBeLiving(person, thisYear)).map((person) => person.id),
  );
  return {
    ...family,
    people: family.people.map((person) =>
      living.has(person.id)
        ? {
            ...blankPerson(person.id),
            given: person.given,
            surname: person.surname,
            sex: person.sex,
          }
        : person,
    ),
    unions: family.unions.map((union) =>
      living.has(union.a) || (union.b !== null && living.has(union.b))
        ? { ...union, date: "" }
        : union,
    ),
  };
}

// ---- Reading saved work -------------------------------------------------------------------------

export const isPhoto = (text: string) =>
  text.length <= LIMITS.photo && /^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(text);

/** Whether the ties of a family make sense: known people, no doubles, nobody their own ancestor. */
export function isSound(family: Pick<Family, "people" | "unions">): boolean {
  const ids = new Set(family.people.map((person) => person.id));
  for (const { a, b, children } of family.unions) {
    if (!ids.has(a) || (b !== null && (!ids.has(b) || a === b))) return false;
    if (children.some((child) => !ids.has(child.id))) return false;
    if (new Set(children.map((child) => child.id)).size !== children.length) return false;
  }
  return firstLoop(family) === null;
}

/** Someone who is their own ancestor, or null. Takes people with no parents left away, in turn. */
export function firstLoop(family: Pick<Family, "people" | "unions">): number | null {
  const waiting = new Map(family.people.map((person) => [person.id, 0]));
  for (const { a, b, children } of family.unions)
    for (const { id } of children)
      waiting.set(id, (waiting.get(id) ?? 0) + (b === null || b === a ? 1 : 2));
  const find = lookup(family);
  const open = [...waiting].flatMap(([id, count]) => (count === 0 ? [id] : []));
  for (let id = open.pop(); typeof id === "number"; id = open.pop()) {
    waiting.delete(id);
    for (const union of find.unionsOf(id))
      for (const child of union.children) {
        const left = (waiting.get(child.id) ?? 0) - 1;
        waiting.set(child.id, left);
        if (left === 0) open.push(child.id);
      }
  }
  return waiting.keys().next().value ?? null;
}

export function readFamily(data: unknown): Family {
  const from = asRecord<Family>(data);
  const people = uniqueIds(
    asList(from.people, LIMITS.people, (item): Person => {
      const person = asRecord<Person>(item);
      const photo = asText(person.photo, LIMITS.photo);
      if (photo !== "" && !isPhoto(photo)) throw new BadWork();
      return {
        id: asWhole(person.id, 1, MAX_ID),
        given: asText(person.given, LIMITS.name),
        surname: asText(person.surname, LIMITS.name),
        sex: asOneOf(person.sex, SEXES),
        birth: asText(person.birth, LIMITS.date),
        birthPlace: asText(person.birthPlace, LIMITS.place),
        died: asFlag(person.died),
        death: asText(person.death, LIMITS.date),
        note: asText(person.note, LIMITS.note),
        photo,
      };
    }),
  );
  const unions = uniqueIds(
    asList(from.unions, LIMITS.people * 2, (item): Union => {
      const union = asRecord<Union>(item);
      return {
        id: asWhole(union.id, 1, MAX_ID),
        a: asWhole(union.a, 1, MAX_ID),
        b: union.b === null ? null : asWhole(union.b, 1, MAX_ID),
        kind: asOneOf(union.kind, KINDS),
        date: asText(union.date, LIMITS.date),
        children: asList(union.children, LIMITS.people, (each) => {
          const child = asRecord<Union["children"][number]>(each);
          return { id: asWhole(child.id, 1, MAX_ID), tie: asOneOf(child.tie, TIES) };
        }),
      };
    }),
  );
  const center = from.center === null ? null : asWhole(from.center, 1, MAX_ID);
  if (!isSound({ people, unions })) throw new BadWork();
  if (people.length > 0 && !people.some((person) => person.id === center)) throw new BadWork();
  if (people.filter((person) => person.photo !== "").length > LIMITS.photos) throw new BadWork();
  return {
    heading: asText(from.heading, LIMITS.heading),
    people,
    unions,
    center: people.length === 0 ? null : center,
    up: asWhole(from.up, 0, MOST_GENERATIONS),
    down: asWhole(from.down, 0, MOST_GENERATIONS),
    siblings: asFlag(from.siblings),
    photos: asFlag(from.photos),
    places: asFlag(from.places),
    hideLiving: asFlag(from.hideLiving),
    paper: asOneOf(from.paper, Object.keys(CHART_PAPERS) as ChartPaper[]),
    turn: asOneOf(from.turn, CHART_TURNS),
  };
}
