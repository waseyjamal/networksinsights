// The comparing half of "Compare Two Excel Files". Columns are matched by the names in the header
// row, so a column that was added or moved does not make every row a change; without names they are
// matched by their letters. Rows are matched by the value in an ID column, or by order with the
// SDK's sequence matcher, and a row that only changed a little is told apart from a new one. Pure.

import { matchAll } from "@networksinsights/tool-sdk/diff";
import { columnName } from "@networksinsights/tool-sdk/xlsx-write";
import type { Cell, RowCells, Table } from "./table";

export interface CompareOptions {
  /** How rows find each other: an ID column found by itself, one by name, or their order. */
  match: { by: "auto" } | { by: "order" } | { by: "column"; name: string };
  ignoreCase: boolean;
  ignoreSpaces: boolean;
}

export type RowKind = "same" | "added" | "removed" | "changed";

export interface DiffCell {
  /** What the cell held before and holds now; null for a column that file does not have. */
  before: string | null;
  after: string | null;
  changed: boolean;
}

export interface DiffRow {
  kind: RowKind;
  /** Row numbers as Excel counts them, or null where the row is not. */
  before: number | null;
  after: number | null;
  /** What names the row for a person: its ID, or its first filled cell. */
  label: string;
  cells: DiffCell[];
}

export interface DiffColumn {
  name: string;
  /** "same" when both have it; it may have moved. */
  kind: "same" | "added" | "removed";
}

export interface SheetDiff {
  name: string;
  /** The other sheet's name, when it is not the same. */
  otherName: string;
  columns: DiffColumn[];
  rows: DiffRow[];
  counts: Record<RowKind, number>;
  changedCells: number;
  /** The column rows were matched by, or null when they were matched by order. */
  idColumn: string | null;
  /** IDs that stand in more than one row of the same sheet. */
  repeatedIds: number;
  /** Too different to match every row: some may be shown as removed and added. */
  approximate: boolean;
}

/** A union column and where each table keeps it. */
interface Place {
  name: string;
  left: number;
  right: number;
}

const tidy = (text: string) => text.trim().replace(/\s+/g, " ");
const nameKey = (text: string) => tidy(text).toLowerCase();

const headerRow = (table: Table): RowCells => table.rows[table.header]?.cells ?? [];

/** The names of a table's columns, or none when it has no header row. */
export function headerNames(table: Table): string[] {
  return headerRow(table).flatMap((cell) => (cell ? [tidy(cell.text)] : []));
}

/** The columns of both tables: the new one's order, with each removed one after its old neighbour. */
function matchColumns(left: Table, right: Table): Place[] {
  const places: Place[] = [];
  const letters = (index: number) => `Column ${columnName(index)}`;
  if (left.header === -1 || right.header === -1) {
    for (let i = 0; i < Math.max(left.width, right.width); i++)
      places.push({
        name: letters(i),
        left: i < left.width ? i : -1,
        right: i < right.width ? i : -1,
      });
    return places;
  }
  const names = (table: Table) => {
    const header = headerRow(table);
    return Array.from({ length: table.width }, (_, i) => header[i]?.text ?? "");
  };
  const before = names(left);
  const after = names(right);
  const used = new Set<number>();
  for (const [index, name] of after.entries()) {
    const at = before.findIndex((old, i) => !used.has(i) && nameKey(old) === nameKey(name));
    if (at !== -1) used.add(at);
    places.push({ name: tidy(name) || letters(index), left: at, right: index });
  }
  for (const [index, name] of before.entries()) {
    if (used.has(index)) continue;
    const after = places.findIndex((place) => place.left === index - 1);
    places.splice(index === 0 ? 0 : after === -1 ? places.length : after + 1, 0, {
      name: tidy(name) || letters(index),
      left: index,
      right: -1,
    });
  }
  return places;
}

/** Compares two tables. */
export function compareTables(old: Table, now: Table, options: CompareOptions): SheetDiff {
  // Names help only when both tables have them; otherwise every row is an ordinary one.
  const named = old.header !== -1 && now.header !== -1;
  const left = named ? old : { ...old, header: -1 };
  const right = named ? now : { ...now, header: -1 };
  const places = matchColumns(left, right);
  const keyOf = (cell: Cell | undefined): string => {
    if (!cell) return "";
    let { key } = cell;
    if (!key.startsWith("t:")) return key;
    if (options.ignoreSpaces) key = `t:${tidy(key.slice(2))}`;
    return options.ignoreCase ? key.toLowerCase() : key;
  };
  const shared = places.filter((place) => place.left !== -1 && place.right !== -1);

  const id = findId(left, right, shared, options, keyOf);
  const start = (table: Table) => (table.header === -1 ? 0 : table.header + 1);
  const body = (table: Table) =>
    Array.from({ length: table.rows.length - start(table) }, (_, i) => i + start(table));
  const top = (table: Table) => Array.from({ length: start(table) }, (_, i) => i);

  const cellsAt = (table: Table, index: number) => table.rows[index]?.cells ?? [];
  /** The keys of a row in the shared columns, by side. */
  const keys = (table: Table, side: "left" | "right", index: number) => {
    const cells = cellsAt(table, index);
    // Titles above the header stand in no column: they are compared by their letters.
    const at = index < table.header ? "left" : side;
    return shared.map((place) => keyOf(cells[place[at]]));
  };

  const pairs = new Map<number, number>();
  let approximate = false;
  let repeatedIds = 0;

  /** Pairs rows by their order, equal ones first, then those that are mostly alike. */
  const byOrder = (olds: readonly number[], news: readonly number[]) => {
    const ids = new Map<string, number>();
    const number = (row: readonly string[]) => {
      const text = row.join("\u0000");
      const known = ids.get(text);
      if (known !== undefined) return known;
      ids.set(text, ids.size);
      return ids.size - 1;
    };
    const oldKeys = olds.map((index) => keys(left, "left", index));
    const newKeys = news.map((index) => keys(right, "right", index));
    const matched = matchAll(oldKeys.map(number), newKeys.map(number));
    approximate ||= matched.approximate;
    let a = 0;
    let b = 0;
    for (let i = 0; i <= matched.a.length; i++) {
      const nextA = matched.a[i] ?? olds.length;
      const nextB = matched.b[i] ?? news.length;
      for (const [x, y] of alike(oldKeys.slice(a, nextA), newKeys.slice(b, nextB)))
        pairs.set(olds[a + x] as number, news[b + y] as number);
      if (i < matched.a.length) pairs.set(olds[nextA] as number, news[nextB] as number);
      a = nextA + 1;
      b = nextB + 1;
    }
  };

  // Titles above the header and the header itself, then the rows under it.
  byOrder(top(left), top(right));
  if (left.header !== -1 && right.header !== -1) pairs.set(left.header, right.header);
  if (id) {
    const group = (table: Table, side: "left" | "right") => {
      const groups = new Map<string, number[]>();
      for (const index of body(table)) {
        const key = keyOf(cellsAt(table, index)[id[side]]);
        const rows = groups.get(key);
        if (rows) rows.push(index);
        else groups.set(key, [index]);
      }
      return groups;
    };
    const olds = group(left, "left");
    const news = group(right, "right");
    for (const [key, rows] of olds) {
      const others = news.get(key) ?? [];
      if (key !== "" && (rows.length > 1 || others.length > 1)) repeatedIds++;
      if (rows.length === 1 && others.length === 1)
        pairs.set(rows[0] as number, others[0] as number);
      else if (others.length > 0) byOrder(rows, others);
    }
    for (const [key, rows] of news)
      if (key !== "" && rows.length > 1 && !olds.has(key)) repeatedIds++;
  } else byOrder(body(left), body(right));

  return build(left, right, places, pairs, keyOf, {
    id,
    repeatedIds,
    approximate,
  });
}

/** Names people give an ID column: they settle it when two columns would do equally well. */
const ID_NAME = /\b(?:id|sku|code|key|no|number|nr|ref|reference|isbn|ean|upc)\b|#/i;

/**
 * The column that tells rows apart: the one asked for, or, of those with a value of its own in every
 * row, the one that shares the most values with the other sheet. An ID stays with its row; a column
 * of measurements may be unique too, but its values change.
 */
function findId(
  left: Table,
  right: Table,
  shared: readonly Place[],
  options: CompareOptions,
  keyOf: (cell: Cell | undefined) => string,
): Place | null {
  const { match } = options;
  if (match.by === "order" || left.header === -1 || right.header === -1) return null;
  if (match.by === "column")
    return shared.find((place) => nameKey(place.name) === nameKey(match.name)) ?? null;
  const values = (table: Table, column: number) => {
    const rows = table.rows.slice(table.header + 1);
    return rows.map((row) => keyOf(row.cells[column]));
  };
  // In a list of one column a different value is a changed one, not another row.
  if (shared.length < 2) return null;
  let best: Place | null = null;
  let most = 0;
  for (const place of shared.slice(0, 12)) {
    const before = values(left, place.left);
    const after = values(right, place.right);
    if (before.length < 2 || after.length < 2) return null;
    const distinct = (keys: readonly string[]) =>
      keys.every((key) => key !== "") && new Set(keys).size === keys.length;
    if (!distinct(before) || !distinct(after)) continue;
    const known = new Set(before);
    const kept = after.filter((key) => known.has(key)).length;
    const share = kept / Math.min(before.length, after.length);
    const score = share + (ID_NAME.test(place.name) ? 0.05 : 0);
    if (share >= 0.5 && score > most) {
      best = place;
      most = score;
    }
  }
  return best;
}

/** How many of the filled cells of two rows agree, from 0 to 1. */
function likeness(a: readonly string[], b: readonly string[]): number {
  let filled = 0;
  let equal = 0;
  for (let i = 0; i < a.length; i++) {
    if (a[i] === "" && b[i] === "") continue;
    filled++;
    if (a[i] === b[i]) equal++;
  }
  return filled === 0 ? 0 : equal / filled;
}

/** The share of cells two rows must have in common to be one changed row, not two. */
const ALIKE = 0.4;

/** Between two matched rows: which old row became which new one, in order. */
function alike(olds: readonly string[][], news: readonly string[][]): [number, number][] {
  if (olds.length === 0 || news.length === 0) return [];
  // With one or two columns there is little to be alike in: a row in the same place is the same row.
  if (olds.length === 1 && news.length === 1) {
    const [a = [], b = []] = [olds[0], news[0]];
    return a.length <= 2 || likeness(a, b) >= ALIKE / 2 ? [[0, 0]] : [];
  }
  if (olds.length * news.length > 40_000) {
    const out: [number, number][] = [];
    for (let i = 0; i < Math.min(olds.length, news.length); i++)
      if (likeness(olds[i] ?? [], news[i] ?? []) >= ALIKE) out.push([i, i]);
    return out;
  }
  // The best total likeness, keeping the order: the classic table, filled from the end.
  const width = news.length + 1;
  const best = new Float64Array((olds.length + 1) * width);
  const like = new Float64Array(olds.length * width);
  for (let i = olds.length - 1; i >= 0; i--)
    for (let j = news.length - 1; j >= 0; j--) {
      const score = likeness(olds[i] ?? [], news[j] ?? []);
      like[i * width + j] = score;
      const pair = score >= ALIKE ? score + (best[(i + 1) * width + j + 1] ?? 0) : -1;
      best[i * width + j] = Math.max(
        pair,
        best[(i + 1) * width + j] ?? 0,
        best[i * width + j + 1] ?? 0,
      );
    }
  const out: [number, number][] = [];
  let i = 0;
  let j = 0;
  while (i < olds.length && j < news.length) {
    const score = like[i * width + j] ?? 0;
    const here = best[i * width + j] ?? 0;
    if (score >= ALIKE && here === score + (best[(i + 1) * width + j + 1] ?? 0)) {
      out.push([i, j]);
      i++;
      j++;
    } else if (here === (best[(i + 1) * width + j] ?? 0)) i++;
    else j++;
  }
  return out;
}

function build(
  left: Table,
  right: Table,
  places: readonly Place[],
  pairs: ReadonlyMap<number, number>,
  keyOf: (cell: Cell | undefined) => string,
  found: { id: Place | null; repeatedIds: number; approximate: boolean },
): SheetDiff {
  const counts: Record<RowKind, number> = { same: 0, added: 0, removed: 0, changed: 0 };
  let changedCells = 0;
  const firstText = (cells: RowCells) => cells.find((cell) => cell !== undefined)?.text ?? "";

  const row = (a: number | null, b: number | null): DiffRow => {
    const before = a === null ? null : (left.rows[a] ?? null);
    const after = b === null ? null : (right.rows[b] ?? null);
    let changed = false;
    const title = a !== null && b !== null && a < left.header && b < right.header;
    const cells = places.map((place): DiffCell => {
      const old = before?.cells[place.left];
      const now = after?.cells[title ? place.left : place.right];
      const differs = before !== null && after !== null && keyOf(old) !== keyOf(now);
      const both = title || (place.left !== -1 && place.right !== -1);
      if (differs && both) {
        changed = true;
        changedCells++;
      }
      return {
        before: before === null || place.left === -1 ? null : (old?.text ?? ""),
        after: after === null || place.right === -1 ? null : (now?.text ?? ""),
        changed: differs && both,
      };
    });
    const kind: RowKind =
      before === null ? "added" : after === null ? "removed" : changed ? "changed" : "same";
    counts[kind]++;
    const own = after ?? before;
    const id = found.id && own?.cells[after ? found.id.right : found.id.left]?.text;
    return {
      kind,
      before: before?.row ?? null,
      after: after?.row ?? null,
      label: id || firstText(own?.cells ?? []),
      cells,
    };
  };

  // The new sheet's order, with each removed row after the row it stood under before.
  const follows = new Map<number, number[]>();
  let anchor = -1;
  for (let index = 0; index < left.rows.length; index++) {
    if (pairs.has(index)) anchor = index;
    else follows.set(anchor, [...(follows.get(anchor) ?? []), index]);
  }
  const back = new Map([...pairs].map(([a, b]) => [b, a]));
  const rows = (follows.get(-1) ?? []).map((index) => row(index, null));
  for (let index = 0; index < right.rows.length; index++) {
    const old = back.get(index);
    rows.push(row(old ?? null, index));
    if (old !== undefined)
      for (const removed of follows.get(old) ?? []) rows.push(row(removed, null));
  }
  return {
    name: left.name,
    otherName: right.name,
    columns: places.map((place) => ({
      name: place.name,
      kind: place.left === -1 ? "added" : place.right === -1 ? "removed" : "same",
    })),
    rows,
    counts,
    changedCells,
    idColumn: found.id?.name ?? null,
    repeatedIds: found.repeatedIds,
    approximate: found.approximate,
  };
}
