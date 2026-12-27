import type { TextEnv } from "@networksinsights/tool-sdk/pdf-marks";
import { packWork, unpackWork } from "@networksinsights/tool-sdk/saved-work";
import { describe, expect, it } from "vitest";
import {
  another,
  type Crossword,
  drawPuzzle,
  emptyPuzzle,
  hides,
  inShape,
  LEVELS,
  type Level,
  LIMITS,
  make,
  makeCrossword,
  makeSearch,
  type Puzzle,
  places,
  readPuzzle,
  readWords,
  SHAPES,
  type Shape,
  splitLine,
} from "./logic";

const PLANETS =
  "mercury\nvenus\nearth\nmars\njupiter\nsaturn\nuranus\nneptune\ncomet\nmoon\nstar\norbit";
const HINDI = "सूरज\nचंद्रमा\nपृथ्वी\nमंगल\nशनि";
const env = (): TextEnv => ({
  measurer: { has: () => true, width: (text, _key, size) => ([...text].length * size) / 2 },
  tally: { missing: {} },
});
const search = (text: string, change: Partial<Puzzle> = {}) => {
  const { entries } = readWords(text);
  return { entries, made: makeSearch(entries, { ...emptyPuzzle(), ...change }) };
};

describe("the list", () => {
  it("splits a word from its clue, and keeps hyphens inside a word", () => {
    expect(splitLine("moon: It circles us: nightly")).toEqual({
      word: "moon",
      clue: "It circles us: nightly",
    });
    expect(splitLine("T-shirt - worn in summer")).toEqual({
      word: "T-shirt",
      clue: "worn in summer",
    });
    expect(splitLine("  star ")).toEqual({ word: "star", clue: "" });
  });

  it("puts letters in the squares, and counts the parts of a phrase", () => {
    const [ice, hindi] = readWords("ice-cream van\nपृथ्वी").entries;
    expect(ice?.cells.join("")).toBe("ICECREAMVAN");
    expect(ice?.parts).toEqual([3, 5, 3]);
    expect(hindi?.cells).toEqual(["पृ", "थ्वी"]);
  });

  it("names every line it leaves out", () => {
    const { entries, problems } = readWords(`a\nmoon\nMoon\n${"x".repeat(21)}\n: only a clue`);
    expect(entries.map((entry) => entry.word)).toEqual(["moon"]);
    expect(problems).toHaveLength(4);
    const many = Array.from({ length: 45 }, (_, i) => `word${i}`).join("\n");
    expect(readWords(many).entries).toHaveLength(LIMITS.words);
    expect(readWords(many).problems).toEqual(["5 more words: a puzzle holds up to 40."]);
  });
});

describe("a word search", () => {
  it.each(
    (Object.keys(SHAPES) as Shape[]).flatMap((shape) =>
      (Object.keys(LEVELS) as Level[]).map((level) => ({ shape, level })),
    ),
  )("holds each word exactly once: $shape, $level", ({ shape, level }) => {
    for (const text of [PLANETS, HINDI])
      for (let seed = 1; seed <= 4; seed += 1) {
        const { entries, made } = search(text, { shape, level, seed });
        expect(made.left).toEqual([]);
        for (const entry of entries)
          expect(places(made.cells, made.size, entry.cells)).toHaveLength(1);
        made.cells.forEach((cell, at) => {
          const inside = inShape(shape, made.size, at % made.size, Math.floor(at / made.size));
          expect(cell !== null).toBe(inside);
        });
      }
  });

  it("goes only the ways of its level, and says where each word is", () => {
    const { entries, made } = search(PLANETS, { level: "easy" });
    for (const { id, x, y, dx, dy } of made.placed) {
      expect([dx, dy]).toEqual(dx === 1 ? [1, 0] : [0, 1]);
      entries[id]?.cells.forEach((cell, index) => {
        expect(made.cells[x + dx * index + (y + dy * index) * made.size]).toBe(cell);
      });
    }
  });

  it("is the same again for the same number, and another one for the next", () => {
    const first = search(PLANETS).made;
    expect(search(PLANETS).made).toEqual(first);
    expect(search(PLANETS, { seed: another(emptyPuzzle()).seed }).made).not.toEqual(first);
  });

  it("names the words a small grid has no room for", () => {
    const made = make({ ...emptyPuzzle(), text: PLANETS, size: 6 });
    expect(made.kind === "search" && made.search.left.length).toBeGreaterThan(0);
    expect(made.notes.join()).toContain("neptune");
  });

  it("says when a word is also inside another", () => {
    expect(hides([..."CATALOG"], [..."CAT"])).toBe(true);
    expect(hides([..."CATALOG"], [..."TAC"])).toBe(true);
    expect(hides([..."CATALOG"], [..."DOG"])).toBe(false);
    const made = make({ ...emptyPuzzle(), text: "cat\ncatalog\nhorse" });
    expect(made.notes).toEqual([
      "cat can be found twice: it is also inside catalog. Every other word is there once.",
    ]);
  });

  it("fills the largest grid with the longest list", () => {
    const text = Array.from({ length: 40 }, (_, i) =>
      [...`word${String(i * 7919).padStart(5, "0")}`]
        .map((c) => (/\d/.test(c) ? String.fromCharCode(97 + Number(c) * 2) : c))
        .join(""),
    ).join("\n");
    const { entries, made } = search(text, { level: "hard" });
    expect(entries).toHaveLength(40);
    expect(made.left).toEqual([]);
  });
});

/** Every run of two squares or more, across and down. */
function runs({ width, height, cells }: Crossword): string[] {
  const result: string[] = [];
  const read = (count: number, length: number, at: (line: number, index: number) => number) => {
    for (let line = 0; line < count; line += 1) {
      let word = "";
      for (let index = 0; index <= length; index += 1) {
        const cell = index < length ? cells[at(line, index)] : null;
        if (cell) word += cell;
        else {
          if (word.length > 1) result.push(word);
          word = "";
        }
      }
    }
  };
  read(height, width, (line, index) => line * width + index);
  read(width, height, (line, index) => index * width + line);
  return result.sort();
}

describe("a crossword", () => {
  it("holds nothing but the words of the list, each once", () => {
    const { entries } = readWords(PLANETS);
    for (let seed = 1; seed <= 3; seed += 1) {
      const made = makeCrossword(entries, seed);
      const placed = made.slots.map((slot) => entries[slot.id]?.cells.join("")).sort();
      expect(runs(made)).toEqual(placed);
      expect(made.left).toEqual([]);
    }
  });

  it("numbers the squares row by row, and shares a number where two words start", () => {
    const { entries } = readWords(PLANETS);
    const { slots, width } = makeCrossword(entries, 1);
    const starts = new Map(slots.map((slot) => [slot.number, slot.y * width + slot.x]));
    const squares = [...starts.entries()].sort(([a], [b]) => a - b).map(([, at]) => at);
    expect(squares).toEqual([...squares].sort((a, b) => a - b));
    expect(new Set(squares).size).toBe(squares.length);
    expect([...starts.keys()].sort((a, b) => a - b)).toEqual(squares.map((_, i) => i + 1));
  });

  it("names a word that crosses nothing, and one without a clue", () => {
    const made = make({
      ...emptyPuzzle(),
      kind: "crossword",
      text: "planet: Goes around a star\ncomet\nfizz: Bubbles",
    });
    expect(made.kind === "crossword" && made.crossword.left).toEqual([2]);
    expect(made.notes[0]).toContain("fizz");
    expect(made.notes[1]).toBe("No clue yet for comet.");
  });
});

describe("the page", () => {
  const texts = (puzzle: Puzzle, answers: boolean) =>
    drawPuzzle(puzzle, make(puzzle), answers, env()).page.marks.flatMap((mark) =>
      mark.kind === "text" ? [mark.text] : [],
    );

  it("shows the letters of a crossword only on the answer page", () => {
    const text = "planet: Goes around a star\ncomet: Has a tail";
    const puzzle: Puzzle = { ...emptyPuzzle(), kind: "crossword", text, heading: "Space" };
    const page = texts(puzzle, false);
    expect(page).toContain("Space");
    expect(page).toContain("Goes around a star (6)");
    expect(page).not.toContain("P");
    expect(texts(puzzle, true)).toContain("P");
  });

  it("lists words, clues or nothing under a word search", () => {
    const base = { ...emptyPuzzle(), text: "planet: Goes round\ncomet: Has a tail" };
    expect(texts(base, false)).toContain("planet");
    const clues = texts({ ...base, list: "clues" }, false);
    expect(clues).toContain("Has a tail");
    expect(clues).not.toContain("planet");
    expect(texts({ ...base, list: "none" }, false)).not.toContain("planet");
  });

  it("stays on its sheet", () => {
    const puzzle = { ...emptyPuzzle(), text: PLANETS, named: true, heading: "Space" };
    const { page, smallest } = drawPuzzle(puzzle, make(puzzle), true, env());
    for (const mark of page.marks)
      if (mark.kind === "text") {
        expect(mark.x).toBeGreaterThanOrEqual(0);
        expect(mark.x).toBeLessThan(page.width);
        expect(mark.y).toBeLessThan(page.height);
      }
    expect(smallest).toBeGreaterThan(8);
  });
});

describe("a saved puzzle", () => {
  const tool = "word-search-crossword-maker";
  it("comes back as it was, and is refused when anything in it is wrong", () => {
    const puzzle: Puzzle = { ...emptyPuzzle(), text: PLANETS, size: 14, shape: "heart" };
    expect(unpackWork(packWork(tool, 1, puzzle), tool, 1, readPuzzle)).toEqual({
      ok: true,
      work: puzzle,
    });
    for (const wrong of [{ size: 3 }, { shape: "star" }, { seed: 0 }, { text: 5 }])
      expect(unpackWork(packWork(tool, 1, { ...puzzle, ...wrong }), tool, 1, readPuzzle).ok).toBe(
        false,
      );
  });
});
