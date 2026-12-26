import type { Puzzle } from "./puzzle";

// The parts of "Word Search and Crossword Maker" (ADR 0101): words.ts reads the list, wordsearch.ts and
// crossword.ts make the puzzles, puzzle.ts holds the visitor's choices and drawing.ts draws the pages.
// This file names the jobs between the page and its worker. Pure: no DOM, no network.

export * from "./crossword";
export * from "./drawing";
export * from "./puzzle";
export * from "./words";
export * from "./wordsearch";

export const NO_WORDS = "Write at least two words, one on each line.";

export interface Job {
  kind: "preview" | "pdf" | "png";
  puzzle: Puzzle;
  /** The picture shows the answers. A PDF always holds both pages. */
  answers: boolean;
}

export type JobResult =
  | {
      kind: "preview";
      picture: Blob | null;
      width: number;
      height: number;
      smallest: number | null;
      /** How many words are in the puzzle. */
      words: number;
      notes: string[];
      missing: Record<string, number>;
    }
  | { kind: "pdf"; bytes: Uint8Array<ArrayBuffer> }
  | { kind: "png"; picture: Blob };
