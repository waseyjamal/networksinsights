// The visitor's puzzle (ADR 0101): the list and every choice, as it is kept in the browser and in a
// saved file, and the making of it. Pure.

import {
  CHART_PAPERS,
  CHART_TURNS,
  type ChartPaper,
  type ChartTurn,
} from "@networksinsights/tool-sdk/chart";
import {
  asFlag,
  asOneOf,
  asRecord,
  asText,
  asWhole,
  BadWork,
} from "@networksinsights/tool-sdk/saved-work";
import { type Crossword, makeCrossword } from "./crossword";
import { type Entry, LIMITS, readWords } from "./words";
import {
  GRID,
  hides,
  LEVELS,
  type Level,
  makeSearch,
  type Search,
  SHAPES,
  type Shape,
} from "./wordsearch";

export const VERSION = 1;
export const KINDS = ["search", "crossword"] as const;
export type Kind = (typeof KINDS)[number];
/** What stands under a word search. */
export const LISTS = ["words", "clues", "none"] as const;
export type ListKind = (typeof LISTS)[number];
const MOST_SEEDS = 1_000_000_000;

export interface Puzzle {
  heading: string;
  kind: Kind;
  text: string;
  /** Squares on a side of a word search; 0 chooses by itself. */
  size: number;
  level: Level;
  shape: Shape;
  list: ListKind;
  /** A line for the name and the date. */
  named: boolean;
  /** Another number is another puzzle from the same words. */
  seed: number;
  paper: ChartPaper;
  turn: ChartTurn;
}

export const emptyPuzzle = (): Puzzle => ({
  heading: "",
  kind: "search",
  text: "",
  size: 0,
  level: "medium",
  shape: "square",
  list: "words",
  named: false,
  seed: 1,
  paper: "a4",
  turn: "portrait",
});

/** The next puzzle from the same words. */
export const another = (puzzle: Puzzle): Puzzle => ({
  ...puzzle,
  seed: (puzzle.seed % MOST_SEEDS) + 1,
});

export function readPuzzle(data: unknown): Puzzle {
  const from = asRecord<Puzzle>(data);
  const size = asWhole(from.size, 0, GRID.max);
  if (size !== 0 && size < GRID.min) throw new BadWork();
  return {
    heading: asText(from.heading, LIMITS.heading),
    kind: asOneOf(from.kind, KINDS),
    text: asText(from.text, LIMITS.text),
    size,
    level: asOneOf(from.level, Object.keys(LEVELS) as Level[]),
    shape: asOneOf(from.shape, Object.keys(SHAPES) as Shape[]),
    list: asOneOf(from.list, LISTS),
    named: asFlag(from.named),
    seed: asWhole(from.seed, 1, MOST_SEEDS),
    paper: asOneOf(from.paper, Object.keys(CHART_PAPERS) as ChartPaper[]),
    turn: asOneOf(from.turn, CHART_TURNS),
  };
}

export type Made = { entries: Entry[]; notes: string[] } & (
  | { kind: "search"; search: Search }
  | { kind: "crossword"; crossword: Crossword }
);

const LIST = (words: readonly string[]) => new Intl.ListFormat("en").format(words);

/** Makes the puzzle, and says in words what is not as the visitor may expect. */
export function make(puzzle: Puzzle): Made {
  const { entries, problems } = readWords(puzzle.text);
  const notes = problems.length > 0 ? [`Not used from your list. ${problems.join(" ")}`] : [];
  const names = (ids: readonly number[]) =>
    LIST(entries.filter((entry) => ids.includes(entry.id)).map((entry) => entry.word));
  if (puzzle.kind === "crossword") {
    const crossword = makeCrossword(entries, puzzle.seed);
    if (crossword.left.length > 0)
      notes.push(
        `Left out, because they share no letter where they could cross: ${names(crossword.left)}. Another puzzle may hold them, or add words that share their letters.`,
      );
    const silent = entries.filter(
      (entry) => entry.clue === "" && !crossword.left.includes(entry.id),
    );
    if (silent.length > 0)
      notes.push(`No clue yet for ${LIST(silent.map((entry) => entry.word))}.`);
    return { kind: "crossword", entries, notes, crossword };
  }
  const search = makeSearch(entries, puzzle);
  if (search.left.length > 0)
    notes.push(
      `Left out, because there is no room: ${names(search.left)}. Choose a larger grid or another shape.`,
    );
  const placed = entries.filter((entry) => !search.left.includes(entry.id));
  for (const entry of placed) {
    const outer = placed.find((other) => hides(other.cells, entry.cells));
    if (outer)
      notes.push(
        `${entry.word} can be found twice: it is also inside ${outer.word}. Every other word is there once.`,
      );
  }
  return { kind: "search", entries, notes, search };
}
