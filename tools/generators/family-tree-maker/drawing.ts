import {
  chartColor,
  chartLook,
  drawLines,
  framed,
  INK,
  LINE,
  leadingOf,
  MUTED,
  moveMarks,
  roundBox,
  rule,
  smallestText,
  textLines,
  treeLines,
} from "@networksinsights/tool-sdk/chart";
import type { Mark, PdfPage, Piece, TextEnv } from "@networksinsights/tool-sdk/pdf-marks";
import { layTree, type TreeNode, type TreeOptions } from "@networksinsights/tool-sdk/tree-layout";
import {
  type Family,
  fullName,
  type Lookup,
  lookup,
  nameOf,
  type Person,
  partnerIn,
  type Union,
} from "./family";

// The tree as marks (ADR 0096), drawn around one person: ancestors above, descendants below, and the
// brothers and sisters beside them. A couple is one block, so nothing comes between two partners. The
// two halves are laid out apart (tree-layout.ts) and joined at the block they share. Someone who
// belongs in two places, as when cousins marry, is drawn in both and marked. Pure.

const CARD = 132;
const PAD = 7;
const PHOTO = 48;
/** The space between two partners, and how far below the top of their cards the line runs. */
const PAIR = 28;
const JOIN = 17;
/** The space for each line that runs over the cards to a third partner, and further. */
const OVER = 9;
const TREE: Omit<TreeOptions, "direction"> = { gap: 16, branchGap: 30, levelGap: 40 };
/** More cards than this make a drawing nobody can read, and a slow one. */
export const MOST_CARDS = 1500;

export const TOO_MANY = `More than ${MOST_CARDS.toLocaleString("en")} boxes would be drawn. Show fewer generations.`;
export class TooMany extends Error {}

interface Card {
  person: Person;
  photo: boolean;
  parts: Piece[][][];
  inside: number;
  height: number;
}

/** People side by side: one, a couple, or someone between their partners. */
interface Block {
  width: number;
  height: number;
  cards: { id: number; x: number; y: number }[];
  /** The lines between partners, and down to the lower edge where children hang on. */
  marks: Mark[];
  /** Where the children of each couple hang on, and the parents of each person. */
  anchors: Map<number, number>;
  centers: Map<number, number>;
}

export interface DrawnCard {
  /** One for every card: a person drawn twice has two. */
  key: string;
  id: number;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface DrawnFamily {
  page: PdfPage;
  cards: DrawnCard[];
  /** How many different people are drawn. */
  shown: number;
  smallest: number | null;
}

const between = (text: string, word: string) =>
  text.trim() === "" ? "" : `${word} ${text.trim()}`;

function cardOf(person: Person, family: Family, twice: boolean, env: TextEnv): Card {
  const width = CARD - 2 * PAD;
  const photo = family.photos && person.photo !== "";
  const died = between(person.death, "Died") || (person.died ? "Died" : "");
  const parts = [
    textLines(fullName(person) || "No name yet", chartLook(10.5, INK, true), width, 3, env),
    textLines(between(person.birth, "Born"), chartLook(8.5), width, 2, env),
    family.places ? textLines(person.birthPlace, chartLook(8, MUTED), width, 2, env) : [],
    textLines(died, chartLook(8.5), width, 2, env),
    twice ? textLines("Shown in two places", chartLook(8, MUTED), width, 1, env) : [],
  ].filter((lines) => lines.length > 0);
  const inside =
    parts.reduce(
      (sum, lines) => sum + lines.length * leadingOf(lines[0]?.[0]?.size ?? 0, lines),
      0,
    ) + (photo ? PHOTO + 4 : 0);
  return { person, photo, parts, inside, height: Math.max(2 * JOIN, inside + 2 * PAD - 2) };
}

/** The line between two partners: broken for partners who never married, struck when divorced. */
function pairLine(union: Union, x1: number, x2: number, y: number, marks: Mark[]) {
  marks.push(rule(x1, y, x2, y, INK, 1.4, union.kind === "partners" ? "dashed" : "solid"));
  if (union.kind !== "divorced") return;
  const middle = (x1 + x2) / 2 + 6;
  for (const at of [middle - 2, middle + 2])
    marks.push(rule(at - 2, y + 5, at + 2, y - 5, INK, 1.2));
}

/**
 * Someone with their partners. With one, the man stands at the left; with more, the first stands
 * before and the others after, and lines over the cards lead to the third and further.
 */
function blockOf(id: number, unions: readonly Union[], cards: ReadonlyMap<number, Card>): Block {
  const partner = (union: Union) => partnerIn(union, id) ?? id;
  // Two people who married each other twice are one couple here, with the children of both times.
  const pairs = unions.filter(
    (union, index) =>
      union.b !== null && unions.findIndex((one) => partner(one) === partner(union)) === index,
  );
  const [first, ...later] = pairs;
  const male = (who: number) => cards.get(who)?.person.sex === "male";
  const before = first && (pairs.length > 1 || (male(partner(first)) && !male(id))) ? [first] : [];
  const after = before.length > 0 ? later : pairs;
  const row = [...before.map(partner), id, ...after.map(partner)];
  const over = Math.max(0, after.length - 1) * OVER;
  const height = over + Math.max(...row.map((who) => cards.get(who)?.height ?? 0));
  const at = new Map(row.map((who, index) => [who, index * (CARD + PAIR)]));
  const marks: Mark[] = [];
  const anchors = new Map<number, number>();
  const middle = (at.get(id) ?? 0) + CARD / 2;
  const down = (union: Union, x: number, y: number) => {
    const same = unions.filter((one) => partner(one) === partner(union));
    for (const one of same) anchors.set(one.id, x);
    if (same.some((one) => one.children.length > 0)) marks.push(rule(x, y, x, height, LINE, 1.2));
  };
  for (const union of unions) {
    if (union.b === null) down(union, middle, over + (cards.get(id)?.height ?? 0));
  }
  for (const union of before) {
    pairLine(union, CARD, CARD + PAIR, over + JOIN, marks);
    down(union, CARD + PAIR / 2, over + JOIN);
  }
  after.forEach((union, index) => {
    const left = at.get(partner(union)) ?? 0;
    const gap = left - PAIR / 2;
    if (index === 0) {
      pairLine(union, left - PAIR, left, over + JOIN, marks);
      down(union, gap, over + JOIN);
      return;
    }
    // Further partners: up from the person, over the cards between, and down.
    const y = over - index * OVER + 1;
    const start = (at.get(id) ?? 0) + CARD - 8 - index * 8;
    marks.push(rule(start, y, start, over, INK, 1.4));
    pairLine(union, start - 0.7, left + CARD / 2 + 0.7, y, marks);
    marks.push(rule(left + CARD / 2, y, left + CARD / 2, over, INK, 1.4));
    down(union, gap, y);
  });
  // The line from the parents ends at the upper edge of the block; the card may be lower.
  if (over > 0) marks.push(rule(middle, 0, middle, over, LINE, 1.2));
  return {
    width: row.length * CARD + (row.length - 1) * PAIR,
    height,
    cards: row.map((who) => ({ id: who, x: at.get(who) ?? 0, y: over })),
    marks,
    anchors,
    centers: new Map(row.map((who) => [who, (at.get(who) ?? 0) + CARD / 2])),
  };
}

/** Everyone who will be drawn, once for each place. */
function placesOf(family: Family, find: Lookup, center: number): number[] {
  const places: number[] = [];
  const add = (id: number | null) => {
    if (id === null) return;
    places.push(id);
    if (places.length > MOST_CARDS) throw new TooMany(TOO_MANY);
  };
  const below = (id: number, left: number) => {
    add(id);
    for (const union of find.unionsOf(id)) {
      add(partnerIn(union, id));
      if (left > 0) for (const child of union.children) below(child.id, left - 1);
    }
  };
  const above = (union: Union, left: number) => {
    for (const id of [union.a, union.b]) {
      add(id);
      const [parents] = id === null || left <= 1 ? [] : find.parentsOf(id);
      if (parents) above(parents, left - 1);
    }
  };
  below(center, family.down);
  const [parents] = family.up > 0 ? find.parentsOf(center) : [];
  if (parents) {
    above(parents, family.up);
    if (family.siblings) for (const { id } of parents.children) if (id !== center) add(id);
  }
  return places;
}

export function drawFamily(family: Family, env: TextEnv): DrawnFamily {
  const find = lookup(family);
  const center = find.person(family.center)?.id ?? family.people[0]?.id;
  if (typeof center === "undefined") throw new TooMany("There is nobody in the tree yet.");
  const places = placesOf(family, find, center);
  const times = new Map<number, number>();
  for (const id of places) times.set(id, (times.get(id) ?? 0) + 1);
  const cards = new Map(
    [...times].flatMap(([id, count]) => {
      const person = find.person(id);
      return person ? [[id, cardOf(person, family, count > 1, env)] as const] : [];
    }),
  );

  const blocks = new Map<string, Block>();
  /** Ties that are not by birth: the last stretch of their line is broken. */
  const broken = new Set<string>();
  let serial = 0;
  const node = (block: Block, entry: number, children: TreeNode[]): TreeNode => {
    const id = String(++serial);
    blocks.set(id, block);
    return { id, width: block.width, height: block.height, entry, children };
  };

  /** A person with partners, and the generations under them. */
  const below = (id: number, left: number): TreeNode => {
    const block = blockOf(id, find.unionsOf(id), cards);
    // The children stand in the order of the places they hang on.
    const unions = left > 0 ? [...find.unionsOf(id)] : [];
    unions.sort((x, y) => (block.anchors.get(x.id) ?? 0) - (block.anchors.get(y.id) ?? 0));
    if (left <= 0) block.marks = block.marks.filter((mark) => !hangs(mark, block));
    return node(
      block,
      block.centers.get(id) ?? CARD / 2,
      unions.flatMap((union) =>
        union.children.map((child) => {
          const made = below(child.id, left - 1);
          if (child.tie !== "birth") broken.add(made.id);
          return { ...made, from: block.anchors.get(union.id) ?? block.width / 2 };
        }),
      ),
    );
  };
  /** A couple whose child is below, and the generations over them. */
  const pairBlock = (union: Union) => {
    const [a, b] = [find.person(union.a), find.person(union.b)];
    const swap = a?.sex === "female" && b?.sex === "male";
    return blockOf(swap && union.b !== null ? union.b : union.a, [{ ...union }], cards);
  };
  const over = (block: Block, left: number): TreeNode[] =>
    left <= 1
      ? []
      : block.cards.flatMap(({ id }) => {
          const [parents] = find.parentsOf(id);
          if (!parents) return [];
          const above = pairBlock(parents);
          const made = node(
            above,
            above.anchors.get(parents.id) ?? above.width / 2,
            over(above, left - 1),
          );
          if (parents.children.find((one) => one.id === id)?.tie !== "birth") broken.add(made.id);
          return [{ ...made, from: block.centers.get(id) ?? above.width / 2 }];
        });

  const [parents] = family.up > 0 ? find.parentsOf(center) : [];
  let lower: TreeNode;
  let upper: TreeNode | null = null;
  if (parents) {
    const block = pairBlock(parents);
    const from = block.anchors.get(parents.id) ?? block.width / 2;
    const children = parents.children
      .filter((child) => child.id === center || family.siblings)
      .map((child) => {
        const made =
          child.id === center
            ? below(center, family.down)
            : node(blockOf(child.id, [], cards), CARD / 2, []);
        if (child.tie !== "birth") broken.add(made.id);
        return { ...made, from };
      });
    lower = node(block, block.width / 2, children);
    upper = { ...lower, children: over(block, family.up) };
  } else lower = below(center, family.down);

  const under = layTree(lower, { ...TREE, direction: "down" });
  const above = upper ? layTree(upper, { ...TREE, direction: "up" }) : null;
  // Both halves hold the shared block; the lower half moves to where the upper one has it.
  const [low, high] = [under, above].map((half) => half?.boxes.find((box) => box.id === lower.id));
  const shift = { x: (high?.x ?? 0) - (low?.x ?? 0), y: (high?.y ?? 0) - (low?.y ?? 0) };
  const left = Math.min(0, shift.x);
  const halves = [
    ...(above ? [{ half: above, dx: -left, dy: 0, up: true }] : []),
    { half: under, dx: shift.x - left, dy: shift.y, up: false },
  ];

  const marks: Mark[] = [];
  const drawn: DrawnCard[] = [];
  const seen = new Map<number, number>();
  for (const { half, dx, dy, up } of halves) {
    // The line of a child who came by adoption ends in dashes, next to the child.
    const solid = half.links.map(({ child, points }) =>
      broken.has(child) ? { points: up ? points.slice(1) : points.slice(0, -1) } : { points },
    );
    marks.push(...moveMarks(treeLines(solid), 1, dx, dy));
    for (const { child, points } of half.links) {
      const [from, to] = up ? points.slice(0, 2) : points.slice(-2);
      if (broken.has(child) && from && to)
        marks.push(rule(from[0] + dx, from[1] + dy, to[0] + dx, to[1] + dy, LINE, 1.2, "dashed"));
    }
  }
  for (const { half, dx, dy, up } of halves)
    for (const box of half.boxes) {
      const block = blocks.get(box.id);
      if (!block || (up && box.id === lower.id)) continue;
      const [x, y] = [box.x + dx, box.y + dy];
      marks.push(...moveMarks(block.marks, 1, x, y));
      for (const place of block.cards) {
        const card = cards.get(place.id);
        if (!card) continue;
        const nth = (seen.get(place.id) ?? 0) + 1;
        seen.set(place.id, nth);
        const at = { x: x + place.x, y: y + place.y, width: CARD, height: card.height };
        drawCard(card, at, place.id === center, marks);
        drawn.push({ key: `${place.id}-${nth}`, id: place.id, ...at });
      }
    }

  const width = Math.max(
    ...drawn.map((card) => card.x + card.width),
    ...halves.map(({ half, dx }) => half.width + dx),
  );
  const height = Math.max(...drawn.map((card) => card.y + card.height));
  const { page, dx, dy } = framed({ width, height, marks }, family.heading, env);
  return {
    page,
    cards: drawn.map((card) => ({ ...card, x: card.x + dx, y: card.y + dy })),
    shown: times.size,
    smallest: smallestText(page),
  };
}

/** The lines on which children would hang, when no generation is drawn under a block. */
function hangs(mark: Mark, block: Block): boolean {
  return (
    mark.kind === "line" &&
    mark.x1 === mark.x2 &&
    mark.y2 === block.height &&
    [...block.anchors.values()].includes(mark.x1)
  );
}

function drawCard(
  card: Card,
  box: { x: number; y: number; width: number; height: number },
  isCenter: boolean,
  marks: Mark[],
) {
  const { person } = card;
  const color = chartColor(person.sex === "male" ? 0 : person.sex === "female" ? 3 : 9);
  marks.push(roundBox(box, 6, color.fill, { color: color.edge, width: isCenter ? 2.6 : 1.1 }));
  let y = box.y + (box.height - card.inside) / 2;
  if (card.photo) {
    marks.push({
      kind: "image",
      path: String(person.id),
      x: box.x + (CARD - PHOTO) / 2,
      y,
      width: PHOTO,
      height: PHOTO,
    });
    y += PHOTO + 4;
  }
  for (const lines of card.parts)
    y += drawLines(lines, { x: box.x + PAD, y, width: CARD - 2 * PAD }, "center", marks);
}

/** What a card says to a screen reader. */
export const labelOf = (person: Person) =>
  [nameOf(person), between(person.birth, "born"), between(person.death, "died")]
    .filter((part) => part !== "")
    .join(", ");
