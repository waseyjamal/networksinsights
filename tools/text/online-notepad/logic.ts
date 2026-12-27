// Online Notepad: the notes, the one value they are kept in, counts, and find and replace.
//
// Everything the visitor writes is kept in one JSON value under the tool's own key (ADR 0086). The
// value is read defensively: a damaged or foreign value is never trusted, and the page says it could
// not read the old notes instead of losing the visitor's new ones. Find and replace treats the
// search as plain text, never as a pattern, unless the visitor asks for whole words.

/** Most notes kept at once. */
export const MAX_NOTES = 50;
/**
 * Most characters across all notes. Browsers give a site about 5 MB of local storage and keep text
 * as UTF-16, so two million characters leaves room for everything else the site keeps.
 */
export const MAX_TOTAL_CHARACTERS = 2_000_000;
/** Longest title shown for a note, taken from its first line. */
export const MAX_TITLE = 40;
/** The version of the stored value; a value of another version is not read. */
export const STORE_VERSION = 1;

export interface Note {
  id: number;
  text: string;
  /** When the note last changed, in milliseconds since 1970. */
  updated: number;
}

export interface NotepadState {
  notes: Note[];
  activeId: number;
  monospace: boolean;
}

export type Loaded =
  | { ok: true; state: NotepadState; fresh: boolean }
  | { ok: false; state: NotepadState; problem: string };

/** A notepad with one empty note. */
export function emptyState(now: number): NotepadState {
  return { notes: [{ id: 1, text: "", updated: now }], activeId: 1, monospace: false };
}

const isNote = (value: unknown): value is Note => {
  if (typeof value !== "object" || value === null) return false;
  const note = value as Partial<Record<"id" | "text" | "updated", unknown>>;
  return (
    typeof note.id === "number" &&
    Number.isInteger(note.id) &&
    note.id > 0 &&
    typeof note.text === "string" &&
    typeof note.updated === "number" &&
    Number.isFinite(note.updated)
  );
};

/** Reads the kept value. Nothing kept gives a fresh notepad; a damaged value is reported. */
export function loadState(raw: string | null, now: number): Loaded {
  if (raw === null || raw === "") return { ok: true, state: emptyState(now), fresh: true };
  const problem =
    "The notes kept in this browser could not be read, so the notepad starts empty. Nothing is overwritten until you type.";
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return { ok: false, state: emptyState(now), problem };
  }
  if (typeof value !== "object" || value === null)
    return { ok: false, state: emptyState(now), problem };
  const data = value as Partial<Record<"version" | "notes" | "activeId" | "monospace", unknown>>;
  if (data.version !== STORE_VERSION || !Array.isArray(data.notes)) {
    return { ok: false, state: emptyState(now), problem };
  }
  const notes = data.notes.filter(isNote).slice(0, MAX_NOTES);
  const ids = new Set<number>();
  const unique = notes.filter((note) => !ids.has(note.id) && ids.add(note.id));
  if (unique.length === 0) return { ok: true, state: emptyState(now), fresh: true };
  const activeId =
    typeof data.activeId === "number" && ids.has(data.activeId)
      ? data.activeId
      : (unique[0]?.id ?? 1);
  return {
    ok: true,
    state: { notes: unique, activeId, monospace: data.monospace === true },
    fresh: false,
  };
}

/** The one value the notes are kept in. */
export function saveState(state: NotepadState): string {
  return JSON.stringify({ version: STORE_VERSION, ...state });
}

/** Characters across every note. */
export function totalCharacters(notes: readonly Note[]): number {
  return notes.reduce((sum, note) => sum + note.text.length, 0);
}

/** The next free note id. */
export function nextId(notes: readonly Note[]): number {
  return notes.reduce((max, note) => Math.max(max, note.id), 0) + 1;
}

/** A note's title: its first line with words in it, shortened, or "Untitled note". */
export function titleOf(note: Pick<Note, "text">): string {
  const line = note.text.split(/\r?\n/).find((candidate) => candidate.trim() !== "");
  if (!line) return "Untitled note";
  const characters = [...line.trim()];
  return characters.length <= MAX_TITLE
    ? line.trim()
    : `${characters.slice(0, MAX_TITLE - 1).join("")}…`;
}

/** Adds a note at the top and makes it the active one, or says why it cannot. */
export function addNote(state: NotepadState, now: number, text = ""): NotepadState | string {
  if (state.notes.length >= MAX_NOTES)
    return `The notepad holds ${MAX_NOTES} notes. Delete one to add another.`;
  if (totalCharacters(state.notes) + text.length > MAX_TOTAL_CHARACTERS) {
    return "That would pass what the notepad can keep. Delete or shorten a note first.";
  }
  const id = nextId(state.notes);
  return { ...state, notes: [{ id, text, updated: now }, ...state.notes], activeId: id };
}

/** Changes the active note's text, or says why it cannot keep it all. */
export function editActive(state: NotepadState, text: string, now: number): NotepadState | string {
  const others = state.notes.filter((note) => note.id !== state.activeId);
  if (totalCharacters(others) + text.length > MAX_TOTAL_CHARACTERS) {
    return `The notepad keeps up to 2,000,000 characters across all notes. Save this note as a .txt file or shorten it.`;
  }
  return {
    ...state,
    notes: state.notes.map((note) =>
      note.id === state.activeId ? { ...note, text, updated: now } : note,
    ),
  };
}

/** Removes a note; the notepad always keeps at least one. */
export function deleteNote(state: NotepadState, id: number, now: number): NotepadState {
  const notes = state.notes.filter((note) => note.id !== id);
  if (notes.length === 0) return emptyState(now);
  const activeId = state.activeId === id ? (notes[0]?.id ?? 1) : state.activeId;
  return { ...state, notes, activeId };
}

export interface Counts {
  words: number;
  characters: number;
  lines: number;
}

/**
 * Words, characters and lines, counted as Word Counter counts them: Unicode text segmentation
 * (UAX #29) through Intl.Segmenter, so an emoji made of several code points, or a Hindi syllable
 * with its vowel sign, is one character.
 */
export function countText(text: string): Counts {
  let words = 0;
  for (const segment of new Intl.Segmenter([], { granularity: "word" }).segment(text)) {
    if (segment.isWordLike) words += 1;
  }
  let characters = 0;
  for (const _ of new Intl.Segmenter([], { granularity: "grapheme" }).segment(text))
    characters += 1;
  return { words, characters, lines: text === "" ? 0 : text.split(/\r\n|\r|\n/).length };
}

export interface FindOptions {
  matchCase: boolean;
  wholeWord: boolean;
}

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function searchPattern(query: string, options: FindOptions): RegExp | null {
  if (query === "") return null;
  const body = escapeRegExp(query);
  const source = options.wholeWord ? `(?<![\\p{L}\\p{N}_])${body}(?![\\p{L}\\p{N}_])` : body;
  return new RegExp(source, `gu${options.matchCase ? "" : "i"}`);
}

/** Where the search text occurs, as [start, end) offsets in UTF-16 units, as a textarea counts. */
export function findAll(text: string, query: string, options: FindOptions): [number, number][] {
  const pattern = searchPattern(query, options);
  if (!pattern) return [];
  return [...text.matchAll(pattern)].map((match) => [match.index, match.index + match[0].length]);
}

/** The first match at or after `from`, wrapping to the start; null when there is none. */
export function findNext(
  text: string,
  query: string,
  options: FindOptions,
  from: number,
): [number, number] | null {
  const matches = findAll(text, query, options);
  return matches.find(([start]) => start >= from) ?? matches[0] ?? null;
}

/** Replaces every match with the replacement, taken literally; says how many it replaced. */
export function replaceAll(
  text: string,
  query: string,
  replacement: string,
  options: FindOptions,
): { text: string; count: number } {
  const pattern = searchPattern(query, options);
  if (!pattern) return { text, count: 0 };
  let count = 0;
  const replaced = text.replace(pattern, () => {
    count += 1;
    return replacement;
  });
  return { text: replaced, count };
}

/** A file name for a note: its title made safe, with .txt. */
export function fileNameOf(note: Pick<Note, "text">): string {
  const title = titleOf(note);
  const base = title === "Untitled note" ? "note" : title.replace(/…$/, "");
  const safe = base
    .replace(/[\\/:*?"<>|\p{Cc}]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  return `${safe || "note"}.txt`;
}

/** "Saved 5 minutes ago" style text for a time, from `now`. */
export function savedAgo(updated: number, now: number): string {
  const seconds = Math.max(0, Math.round((now - updated) / 1000));
  if (seconds < 45) return "just now";
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} ${minutes === 1 ? "minute" : "minutes"} ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} ${hours === 1 ? "hour" : "hours"} ago`;
  const days = Math.round(hours / 24);
  return `${days} ${days === 1 ? "day" : "days"} ago`;
}
