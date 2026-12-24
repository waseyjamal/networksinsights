// Pure logic of "Readability Checker": how a text is cut into sentences and words, and six published
// readability formulas worked out from the counts, with no DOM, no network and no top-level
// statements (docs/tool-contract.md). The formulas, as their authors published them:
//
// - Flesch Reading Ease: R. Flesch, "A new readability yardstick", 1948.
// - Flesch-Kincaid Grade Level and Automated Readability Index: J. P. Kincaid and others,
//   "Derivation of new readability formulas for Navy enlisted personnel", 1975.
// - Gunning Fog Index: R. Gunning, "The Technique of Clear Writing", 1952.
// - SMOG: G. H. McLaughlin, "SMOG grading: a new readability formula", 1969.
// - Coleman-Liau Index: M. Coleman and T. L. Liau, 1975.

import { syllables } from "./syllables";

export { syllables } from "./syllables";

export const LIMITS = {
  /** About 80,000 words, a full novel. */
  maxCharacters: 500_000,
  /** Sentences listed as hard to read. */
  listed: 15,
  /** Hard words listed. */
  words: 30,
} as const;

/** Below this many words the scores jump with every edit, so the page says so. */
export const STEADY_WORDS = 100;
/** SMOG was worked out on samples of 30 sentences. */
export const SMOG_SENTENCES = 30;
/** Sentences with more words than these are marked long and very long. */
export const LONG_SENTENCE = 25;
export const VERY_LONG_SENTENCE = 35;
/** The Gunning Fog Index calls a word hard from this many syllables. */
const HARD_SYLLABLES = 3;

export interface Input {
  text: string;
}

export interface Word {
  text: string;
  syllables: number;
  /** Counted as hard by the Gunning Fog Index: three syllables or more, with its exceptions. */
  hard: boolean;
}

export interface Sentence {
  text: string;
  words: Word[];
}

export interface Counts {
  words: number;
  sentences: number;
  syllables: number;
  /** Letters and digits, as Coleman-Liau and ARI count characters. */
  characters: number;
  /** Words of three syllables or more, as SMOG counts them. */
  polysyllables: number;
  /** Hard words as the Gunning Fog Index counts them. */
  hardWords: number;
}

export type FormulaId = "fleschKincaid" | "gunningFog" | "smog" | "colemanLiau" | "ari";

export interface Report {
  counts: Counts;
  /** 0 to 100 for most texts; higher is easier. */
  readingEase: number;
  /** US school grades, one per formula. */
  grades: Record<FormulaId, number>;
  /** The middle one of the five grades. */
  grade: number;
  /** The longest sentences over LONG_SENTENCE words, longest first. */
  longSentences: Sentence[];
  longCount: number;
  /** Hard words by how often they are used, then by syllables. */
  hardWords: Array<{ word: string; count: number; syllables: number }>;
}

/** Short forms whose full stop does not end a sentence, in lower case. */
const ABBREVIATIONS =
  /^(?:mr|mrs|ms|dr|prof|sr|jr|st|rev|hon|gen|col|capt|lt|sgt|vs|etc|e\.g|i\.e|cf|al|approx|no|nos|vol|pp?|fig|figs|eq|ch|sec|inc|ltd|co|corp|dept|est|ave|blvd|rd|jan|feb|mar|apr|jun|jul|aug|sept?|oct|nov|dec|a\.m|p\.m|u\.s|u\.k|u\.n|ph\.d|[a-z])$/;

/** Short forms that often do end one: the next word decides, by its capital letter. */
const MAY_END = /^(?:etc|inc|ltd|co|corp|a\.m|p\.m|u\.s|u\.k|u\.n|ph\.d|jr|sr)$/;

/** True when the full stop after `before` ends a sentence that `after` would follow. */
function stops(before: string, after: string): boolean {
  if (/^["'“‘(]?\p{Ll}/u.test(after)) return false;
  const word = /(\S+)$/.exec(before)?.[1]?.replace(/^["'“‘([]+/, "") ?? "";
  // "I" ends sentences ("so do I."), every other single letter is an initial.
  if (word === "I") return true;
  const lower = word.toLowerCase();
  return !ABBREVIATIONS.test(lower) || MAY_END.test(lower);
}

/**
 * The sentences of a text. A sentence ends at . ! ? or … before a space and a word that can start
 * one, at a blank line, and before a line that starts a list item, so headings and list items stand
 * on their own. Pieces with no word in them are dropped.
 */
export function splitSentences(text: string): string[] {
  const found: string[] = [];
  const blocks = text.replace(/\r\n?/g, "\n").split(/\n\s*\n|\n(?=\s*(?:[-*•–]|\d{1,3}[.)])\s)/);
  for (const raw of blocks) {
    const block = raw
      .replace(/^\s*(?:[-*•–]|\d{1,3}[.)])\s+/, "")
      .replace(/\s+/g, " ")
      .trim();
    let start = 0;
    for (const match of block.matchAll(/([.!?…]+)(["'”’)\]]*)\s+/g)) {
      const at = match.index;
      const next = at + match[0].length;
      if (match[1] === "." && !stops(block.slice(start, at), block.slice(next))) continue;
      found.push(block.slice(start, next).trim());
      start = next;
    }
    found.push(block.slice(start).trim());
  }
  return found.filter((sentence) => /[\p{L}\p{N}]/u.test(sentence));
}

const WORD = /[\p{L}\p{N}]+(?:[.,](?=\p{N})[\p{N}]+|['’\-‑][\p{L}\p{N}]+)*/gu;

/**
 * The Gunning Fog Index's hard words: three syllables or more, except names, hyphenated words made
 * of easy ones, and words that reach three only through -ed, -es or -ing.
 */
function isHard(word: string, count: number, first: boolean): boolean {
  if (count < HARD_SYLLABLES || /\p{N}/u.test(word)) return false;
  if (!first && /^\p{Lu}/u.test(word)) return false;
  if (/[-‑]/.test(word))
    return word.split(/[-‑]/).some((part) => syllables(part) >= HARD_SYLLABLES);
  if (count === HARD_SYLLABLES) {
    const stem = /^(.{3,})(?:ed|es|ing)$/i.exec(word)?.[1];
    if (stem && syllables(stem) < HARD_SYLLABLES) return false;
  }
  return true;
}

export function readSentence(text: string): Sentence {
  const words = (text.match(WORD) ?? []).map((word, index) => {
    const count = syllables(word);
    return { text: word, syllables: count, hard: isHard(word, count, index === 0) };
  });
  return { text, words };
}

/** One decimal, as the formulas are quoted. */
const round = (value: number) => Math.round(value * 10) / 10;

export function grades(counts: Counts): { readingEase: number } & Record<FormulaId, number> {
  const { words, sentences, characters } = counts;
  const perSentence = words / sentences;
  const perWord = counts.syllables / words;
  return {
    readingEase: round(206.835 - 1.015 * perSentence - 84.6 * perWord),
    fleschKincaid: round(0.39 * perSentence + 11.8 * perWord - 15.59),
    gunningFog: round(0.4 * (perSentence + (100 * counts.hardWords) / words)),
    smog: round(1.043 * Math.sqrt(counts.polysyllables * (30 / sentences)) + 3.1291),
    colemanLiau: round(
      0.0588 * ((100 * characters) / words) - 0.296 * ((100 * sentences) / words) - 15.8,
    ),
    ari: round(4.71 * (characters / words) + 0.5 * perSentence - 21.43),
  };
}

/** The scores of a text, or null when it has no words. */
export function run({ text }: Input): Report | null {
  const sentences = splitSentences(text).map(readSentence);
  const counts: Counts = {
    words: 0,
    sentences: 0,
    syllables: 0,
    characters: 0,
    polysyllables: 0,
    hardWords: 0,
  };
  const hard = new Map<string, { word: string; count: number; syllables: number }>();
  for (const sentence of sentences) {
    if (sentence.words.length === 0) continue;
    counts.sentences++;
    for (const word of sentence.words) {
      counts.words++;
      counts.syllables += word.syllables;
      counts.characters += word.text.replace(/[^\p{L}\p{N}]/gu, "").length;
      if (word.syllables >= HARD_SYLLABLES) counts.polysyllables++;
      if (!word.hard) continue;
      counts.hardWords++;
      const key = word.text.toLowerCase();
      const seen = hard.get(key);
      if (seen) seen.count++;
      else hard.set(key, { word: key, count: 1, syllables: word.syllables });
    }
  }
  if (counts.words === 0) return null;
  const { readingEase, ...byFormula } = grades(counts);
  const sorted = Object.values(byFormula).sort((a, b) => a - b);
  const long = sentences
    .filter((sentence) => sentence.words.length > LONG_SENTENCE)
    .sort((a, b) => b.words.length - a.words.length);
  return {
    counts,
    readingEase,
    grades: byFormula,
    grade: sorted[2] ?? 0,
    longSentences: long.slice(0, LIMITS.listed),
    longCount: long.length,
    hardWords: [...hard.values()]
      .sort((a, b) => b.count - a.count || b.syllables - a.syllables || (a.word < b.word ? -1 : 1))
      .slice(0, LIMITS.words),
  };
}

/** Flesch's own bands for the Reading Ease score. */
export function easeBand(score: number): string {
  if (score >= 90) return "Very easy";
  if (score >= 80) return "Easy";
  if (score >= 70) return "Fairly easy";
  if (score >= 60) return "Plain English";
  if (score >= 50) return "Fairly difficult";
  if (score >= 30) return "Difficult";
  return "Very difficult";
}

/** A US school grade in words, with the age that goes with it. */
export function gradeWords(grade: number): string {
  const whole = Math.max(1, Math.round(grade));
  if (whole > 16) return "Graduate level";
  if (whole > 12) return "College level, age 18 or over";
  return `US grade ${whole}, about age ${whole + 5} to ${whole + 6}`;
}

/** True when most letters are not Latin ones: the formulas are for English and mean nothing then. */
export function notLatin(text: string): boolean {
  const letters = text.match(/\p{L}/gu)?.length ?? 0;
  const latin = text.match(/\p{Script=Latin}/gu)?.length ?? 0;
  return letters > 0 && latin < letters / 2;
}

/** A sentence cut at its hard words, for the design system's MatchText. */
export function segments(sentence: Sentence): Array<{ text: string; match?: number }> {
  const out: Array<{ text: string; match?: number }> = [];
  let at = 0;
  let found = 0;
  for (const word of sentence.words) {
    const start = sentence.text.indexOf(word.text, at);
    if (start === -1) continue;
    const last = out.at(-1);
    const plain = last && !("match" in last) ? last : null;
    if (word.hard) {
      if (start > at) out.push({ text: sentence.text.slice(at, start) });
      out.push({ text: word.text, match: found++ });
      at = start + word.text.length;
    } else if (!plain) {
      out.push({ text: sentence.text.slice(at, start + word.text.length) });
      at = start + word.text.length;
    } else {
      plain.text += sentence.text.slice(at, start + word.text.length);
      at = start + word.text.length;
    }
  }
  if (at < sentence.text.length) out.push({ text: sentence.text.slice(at) });
  return out;
}
