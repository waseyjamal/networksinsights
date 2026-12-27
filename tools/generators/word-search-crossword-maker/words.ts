// The visitor's list for "Word Search and Crossword Maker": a word on each line, with its clue after a
// colon, an equals sign, a dash or a tab. A square of a puzzle holds one letter with the marks that
// belong to it, so Hindi words keep their syllables whole. Pure.

import { clusters } from "@networksinsights/tool-sdk/pdf-marks";

export const LIMITS = {
  /** Words in one puzzle. */
  words: 40,
  /** Squares of the longest word. */
  letters: 20,
  text: 12_000,
  clue: 200,
  heading: 100,
} as const;

export interface Entry {
  /** Its place in the list. */
  id: number;
  /** As typed, without the clue. */
  word: string;
  clue: string;
  /** What goes in the squares, in capitals. */
  cells: string[];
  /** The lengths of its parts: "ICE CREAM" gives 3 and 5. */
  parts: number[];
}

export interface WordList {
  entries: Entry[];
  /** What was left out of the list, and why, in words. */
  problems: string[];
}

const letters = (text: string): string[] =>
  clusters(
    text
      .normalize("NFC")
      .toLocaleUpperCase("en")
      .replace(/[^\p{L}\p{M}\p{N}]/gu, ""),
  );

/** A line as a word and its clue. A dash counts only with spaces around it: "T-shirt" is a word. */
export function splitLine(line: string): { word: string; clue: string } {
  const found = /\t|[:=]|\s[-–—]\s/.exec(line);
  if (!found) return { word: line.trim(), clue: "" };
  return {
    word: line.slice(0, found.index).trim(),
    clue: line
      .slice(found.index + found[0].length)
      .trim()
      .slice(0, LIMITS.clue),
  };
}

export function readWords(text: string): WordList {
  const entries: Entry[] = [];
  const problems: string[] = [];
  const seen = new Set<string>();
  let over = 0;
  for (const line of text.split(/\r\n|\r|\n/)) {
    if (line.trim() === "") continue;
    const { word, clue } = splitLine(line);
    const cells = letters(word);
    const name = word || line.trim();
    if (cells.length < 2) problems.push(`${name}: a word needs two letters or more.`);
    else if (cells.length > LIMITS.letters)
      problems.push(`${name}: longer than ${LIMITS.letters} letters.`);
    else if (seen.has(cells.join(""))) problems.push(`${name}: it is in the list twice.`);
    else if (entries.length === LIMITS.words) over += 1;
    else {
      seen.add(cells.join(""));
      const parts = word
        .split(/[\s-]+/)
        .map((part) => letters(part).length)
        .filter((length) => length > 0);
      entries.push({ id: entries.length, word, clue, cells, parts });
    }
  }
  if (over > 0)
    problems.push(
      `${over} more ${over === 1 ? "word" : "words"}: a puzzle holds up to ${LIMITS.words}.`,
    );
  return { entries, problems };
}

/** Numbers from 0 up to 1, the same ones for the same seed (mulberry32). */
export function randomFrom(seed: number): () => number {
  let state = seed | 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 2 ** 32;
  };
}

export const pick = <T>(items: readonly T[], random: () => number): T | undefined =>
  items[Math.floor(random() * items.length)];

export function shuffled<T>(items: readonly T[], random: () => number): T[] {
  const result = [...items];
  for (let index = result.length - 1; index > 0; index -= 1) {
    const other = Math.floor(random() * (index + 1));
    [result[index], result[other]] = [result[other] as T, result[index] as T];
  }
  return result;
}
