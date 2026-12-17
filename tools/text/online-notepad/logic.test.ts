import { describe, expect, it } from "vitest";
import {
  addNote,
  countText,
  deleteNote,
  editActive,
  emptyState,
  fileNameOf,
  findAll,
  findNext,
  loadState,
  MAX_NOTES,
  MAX_TOTAL_CHARACTERS,
  type NotepadState,
  replaceAll,
  savedAgo,
  saveState,
  titleOf,
} from "./logic";

const exact = { matchCase: true, wholeWord: false };
const loose = { matchCase: false, wholeWord: false };

describe("the kept value", () => {
  it("starts fresh when nothing is kept, and reads back what it saved", () => {
    expect(loadState(null, 5)).toEqual({ ok: true, state: emptyState(5), fresh: true });
    const state: NotepadState = {
      notes: [
        { id: 3, text: "Shopping\nmilk", updated: 10 },
        { id: 1, text: "पुणे 🙂", updated: 9 },
      ],
      activeId: 1,
      monospace: true,
    };
    expect(loadState(saveState(state), 99)).toEqual({ ok: true, state, fresh: false });
  });

  it("reports a damaged or foreign value instead of trusting it", () => {
    for (const raw of ["{", "42", '"x"', '{"version":2,"notes":[]}', '{"version":1}']) {
      const loaded = loadState(raw, 7);
      expect(loaded.ok, raw).toBe(false);
      expect(loaded.state).toEqual(emptyState(7));
    }
  });

  it("drops broken and repeated notes and fixes a missing active note", () => {
    const raw = JSON.stringify({
      version: 1,
      notes: [
        { id: 2, text: "a", updated: 1 },
        { id: 2, text: "dup", updated: 1 },
        { id: "x", text: "bad", updated: 1 },
        { id: 4, text: 5, updated: 1 },
        { id: 5, text: "b", updated: 1 },
      ],
      activeId: 99,
      monospace: "yes",
    });
    const loaded = loadState(raw, 0);
    expect(loaded.ok).toBe(true);
    expect(loaded.state.notes.map((n) => n.id)).toEqual([2, 5]);
    expect(loaded.state.activeId).toBe(2);
    expect(loaded.state.monospace).toBe(false);
  });
});

describe("notes", () => {
  it("adds, edits and deletes notes, always keeping one", () => {
    let state = emptyState(0);
    const added = addNote(state, 1, "second");
    if (typeof added === "string") throw new Error(added);
    state = added;
    expect(state.activeId).toBe(2);
    const edited = editActive(state, "second, edited", 2);
    if (typeof edited === "string") throw new Error(edited);
    expect(edited.notes.find((n) => n.id === 2)).toEqual({
      id: 2,
      text: "second, edited",
      updated: 2,
    });
    const one = deleteNote(edited, 2, 3);
    expect(one.notes.map((n) => n.id)).toEqual([1]);
    expect(one.activeId).toBe(1);
    expect(deleteNote(one, 1, 4)).toEqual(emptyState(4));
  });

  it("refuses more notes or text than it can keep, saying why", () => {
    let state = emptyState(0);
    for (let i = 1; i < MAX_NOTES; i += 1) {
      const next = addNote(state, i);
      if (typeof next === "string") throw new Error(next);
      state = next;
    }
    expect(addNote(state, 99)).toContain(`holds ${MAX_NOTES} notes`);
    expect(editActive(emptyState(0), "x".repeat(MAX_TOTAL_CHARACTERS + 1), 1)).toContain(
      "2,000,000 characters",
    );
  });

  it("titles a note by its first line with words", () => {
    expect(titleOf({ text: "\n\n  Groceries  \nmilk" })).toBe("Groceries");
    expect(titleOf({ text: "   \n" })).toBe("Untitled note");
    expect([...titleOf({ text: "a".repeat(60) })]).toHaveLength(40);
  });

  it("names a file safely", () => {
    expect(fileNameOf({ text: "Plan: A/B?\nmore" })).toBe("Plan A B.txt");
    expect(fileNameOf({ text: "" })).toBe("note.txt");
  });
});

describe("counts", () => {
  it("counts words, symbols and lines as a reader does", () => {
    expect(countText("")).toEqual({ words: 0, characters: 0, lines: 0 });
    // पुणे is two syllables (पु णे), so two characters; 👍🏽 is one, though it is two code points.
    expect(countText("It's a fact.\nपुणे शहर 👍🏽")).toEqual({
      words: 5,
      characters: 21,
      lines: 2,
    });
  });
});

describe("find and replace", () => {
  const text = "Cat, cat and concatenate. CAT? (cat)";

  it("finds plain text, with or without case, and as whole words", () => {
    expect(findAll(text, "cat", exact)).toEqual([
      [5, 8],
      [16, 19],
      [32, 35],
    ]);
    expect(findAll(text, "cat", loose)).toHaveLength(5);
    expect(findAll(text, "cat", { matchCase: false, wholeWord: true })).toHaveLength(4);
    expect(findAll(text, "", loose)).toEqual([]);
  });

  it("treats the search as text, never as a pattern", () => {
    expect(findAll("a.b axb (x)", ".", exact)).toEqual([[1, 2]]);
    expect(findAll("a.b axb (x)", "(x)", exact)).toEqual([[8, 11]]);
    expect(replaceAll("price $5", "$5", "$1", exact)).toEqual({ text: "price $1", count: 1 });
  });

  it("finds the next match from the caret, wrapping around", () => {
    expect(findNext(text, "cat", exact, 6)).toEqual([16, 19]);
    expect(findNext(text, "cat", exact, 34)).toEqual([5, 8]);
    expect(findNext(text, "dog", exact, 0)).toBeNull();
  });

  it("replaces every match and counts them", () => {
    expect(replaceAll(text, "cat", "dog", { matchCase: false, wholeWord: true })).toEqual({
      text: "dog, dog and concatenate. dog? (dog)",
      count: 4,
    });
  });
});

it("says how long ago a note was saved", () => {
  expect(savedAgo(0, 10_000)).toBe("just now");
  expect(savedAgo(0, 61_000)).toBe("1 minute ago");
  expect(savedAgo(0, 3 * 3_600_000)).toBe("3 hours ago");
  expect(savedAgo(0, 2 * 86_400_000)).toBe("2 days ago");
});
