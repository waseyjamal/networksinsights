// Work a visitor keeps and comes back to (ADR 0096): a family tree, a seating plan. It is one JSON
// text, the same in the browser's storage and in the file they save, and it names its tool and its
// version. A file from outside is never trusted: a tool reads it field by field with the readers
// below, which build new values and throw `BadWork` on anything else. Also the steps of Undo.
// Pure, and it imports nothing: it is part of the page's own script.

const FORMAT = "networksinsights-work";
/** The largest file opened. Far more than a browser keeps for one site. */
export const MAX_WORK_BYTES = 8 * 1024 * 1024;

export const WORK_MESSAGES = {
  tooBig: "This file is larger than 8 MB, so it is not one this page saved.",
  notWork: "This file was not saved by this page.",
  otherTool: "This file was saved by another tool of this site.",
  newer: "This file was saved by a newer version of this page. Reload the page and try again.",
  damaged: "This file is damaged or was changed, so it cannot be opened.",
} as const;

/** Something in the work is not what it should be. */
export class BadWork extends Error {}

interface Package {
  format: string;
  tool: string;
  version: number;
  data: unknown;
}

/** The work as one text. */
export const packWork = (tool: string, version: number, data: unknown): string =>
  JSON.stringify({ format: FORMAT, tool, version, data } satisfies Package);

export type Unpacked<T> = { ok: true; work: T } | { ok: false; error: string };

/** The work in a text, read by the tool's own reader. */
export function unpackWork<T>(
  text: string,
  tool: string,
  version: number,
  read: (data: unknown, version: number) => T,
): Unpacked<T> {
  if (text.length > MAX_WORK_BYTES) return { ok: false, error: WORK_MESSAGES.tooBig };
  let whole: ReturnType<typeof asRecord<Package>>;
  try {
    whole = asRecord<Package>(JSON.parse(text));
  } catch {
    return { ok: false, error: WORK_MESSAGES.notWork };
  }
  if (whole.format !== FORMAT) return { ok: false, error: WORK_MESSAGES.notWork };
  if (whole.tool !== tool) return { ok: false, error: WORK_MESSAGES.otherTool };
  const found = whole.version;
  if (typeof found !== "number" || !Number.isInteger(found) || found < 1)
    return { ok: false, error: WORK_MESSAGES.damaged };
  if (found > version) return { ok: false, error: WORK_MESSAGES.newer };
  try {
    return { ok: true, work: read(whole.data, found) };
  } catch (caught) {
    // A stack that runs out is a hostile file too.
    if (caught instanceof BadWork || caught instanceof RangeError)
      return { ok: false, error: WORK_MESSAGES.damaged };
    throw caught;
  }
}

// ---- Readers ------------------------------------------------------------------------------------

/** An object that should be a `T`; each of its fields is still to be read. */
export function asRecord<T>(value: unknown): { readonly [Key in keyof T]?: unknown } {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new BadWork();
  return value;
}

/** A text of at most `max` characters, without control characters but tabs and line breaks. */
export function asText(value: unknown, max: number): string {
  if (typeof value !== "string" || value.length > max) throw new BadWork();
  // biome-ignore lint/suspicious/noControlCharactersInRegex: they are what is looked for
  return value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "");
}

export function asNumber(value: unknown, min: number, max: number): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < min || value > max)
    throw new BadWork();
  return value;
}

export function asWhole(value: unknown, min: number, max: number): number {
  const number = asNumber(value, min, max);
  if (!Number.isInteger(number)) throw new BadWork();
  return number;
}

export function asFlag(value: unknown): boolean {
  if (typeof value !== "boolean") throw new BadWork();
  return value;
}

export function asOneOf<T extends string>(value: unknown, options: readonly T[]): T {
  const found = options.find((option) => option === value);
  if (found === undefined) throw new BadWork();
  return found;
}

export function asList<T>(value: unknown, max: number, each: (item: unknown) => T): T[] {
  if (!Array.isArray(value) || value.length > max) throw new BadWork();
  return value.map((item) => each(item));
}

/** Refuses ids that are used twice. */
export function uniqueIds<T extends { id: number }>(items: T[]): T[] {
  if (new Set(items.map((item) => item.id)).size !== items.length) throw new BadWork();
  return items;
}

/** The first number no item uses. */
export const nextId = (items: readonly { id: number }[]): number =>
  items.reduce((most, item) => Math.max(most, item.id), 0) + 1;

/** The largest id a file may use, so that the next one is still a whole number. */
export const MAX_ID = 1_000_000_000;

// ---- Undo ---------------------------------------------------------------------------------------

/** How many steps back are kept. */
export const MAX_STEPS = 100;

export interface History<T> {
  past: readonly T[];
  now: T;
  future: readonly T[];
  /** What the last change was about: more of the same, such as typing in one box, is one step. */
  key: string | null;
}

export const startHistory = <T>(now: T): History<T> => ({ past: [], now, future: [], key: null });

export function stepHistory<T>(history: History<T>, now: T, key: string | null): History<T> {
  if (Object.is(now, history.now)) return history;
  if (key !== null && key === history.key) return { ...history, now, future: [] };
  return { past: [...history.past, history.now].slice(-MAX_STEPS), now, future: [], key };
}

export function undo<T>(history: History<T>): History<T> {
  const before = history.past.at(-1);
  if (history.past.length === 0) return history;
  return {
    past: history.past.slice(0, -1),
    now: before as T,
    future: [history.now, ...history.future],
    key: null,
  };
}

export function redo<T>(history: History<T>): History<T> {
  const [next, ...future] = history.future;
  if (history.future.length === 0) return history;
  return { past: [...history.past, history.now], now: next as T, future, key: null };
}
