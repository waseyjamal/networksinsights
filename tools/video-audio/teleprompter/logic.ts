// Pure logic of "Teleprompter": the words of a script, where the reader is at a moment of the clock,
// the place on the screen that belongs to it, the keys, and the settings this browser keeps. No DOM,
// no network and no top-level statements (docs/tool-contract.md). ui.tsx draws and moves the text.

import {
  asFlag,
  asOneOf,
  asRecord,
  asText,
  asWhole,
  packWork,
  unpackWork,
} from "@networksinsights/tool-sdk/saved-work";

/** The words a minute the script scrolls at. 130 is an unhurried speaking pace to start from. */
export const SPEED = { min: 60, max: 300, step: 5, usual: 130 } as const;
/** The height of the letters, in pixels. */
export const SIZES = [24, 32, 40, 48, 56, 64, 80, 96, 120, 160] as const;
/** The empty part at each side, in hundredths of the width. */
export const MARGINS = [0, 5, 10, 15, 20, 25, 30] as const;
/** Seconds before the script starts to move. */
export const COUNTDOWNS = [0, 3, 5, 10] as const;
/** Where the line being read stands, in hundredths of the height from the top. */
export const LINES = { near: 20, third: 35, middle: 50 } as const;
export type LinePlace = keyof typeof LINES;
export const LOOKS = { dark: "White on black", light: "Black on white" } as const;
export type LookId = keyof typeof LOOKS;

export const LIMITS = {
  /** About three hours of speech. */
  maxCharacters: 200_000,
  maxFileBytes: 20 * 1024 * 1024,
} as const;

export const ARCHIVE_LIMITS = { maxEntries: 10_000, maxUnpackedBytes: 200 * 1024 * 1024 } as const;

export const MESSAGES = {
  tooLong: "A script may have up to 200,000 characters.",
  notText: "Choose a plain text file (.txt) or a Word file (.docx).",
  tooBig: "This file is larger than 20 MB.",
  protected: "This Word file is protected with a password. Remove the password in Word first.",
  damaged: "This file is damaged and could not be read.",
  empty: "There is no text in this file.",
} as const;

/** What the tool accepts, and what it keeps in this browser. In step with `input` in tool.config.ts. */
export interface Input {
  script: string;
  speed: number;
  size: number;
  margin: number;
  line: LinePlace;
  look: LookId;
  countdown: number;
  /** Turned over left to right, for the glass of a teleprompter. */
  mirror: boolean;
  /** Turned over top to bottom, for a glass seen from above. */
  flip: boolean;
  screenOn: boolean;
}

export const emptyWork = (): Input => ({
  script: "",
  speed: SPEED.usual,
  size: 48,
  margin: 10,
  line: "third",
  look: "dark",
  countdown: 3,
  mirror: false,
  flip: false,
  screenOn: true,
});

const TOOL = "teleprompter";
const VERSION = 1;

export const packed = (work: Input): string => packWork(TOOL, VERSION, work);

const among = <T extends number>(value: unknown, options: readonly T[], usual: T): T =>
  options.find((option) => option === value) ?? usual;

/** What this browser kept, or a fresh start when there is nothing or it is not ours. */
export function unpacked(text: string | null): Input {
  if (text === null) return emptyWork();
  const usual = emptyWork();
  const read = unpackWork<Input>(text, TOOL, VERSION, (data) => {
    const work = asRecord<Input>(data);
    return {
      script: asText(work.script, LIMITS.maxCharacters),
      speed: asWhole(work.speed, SPEED.min, SPEED.max),
      size: among(work.size, SIZES, 48),
      margin: among(work.margin, MARGINS, 10),
      line: asOneOf(work.line, Object.keys(LINES) as LinePlace[]),
      look: asOneOf(work.look, Object.keys(LOOKS) as LookId[]),
      countdown: among(work.countdown, COUNTDOWNS, 3),
      mirror: asFlag(work.mirror),
      flip: asFlag(work.flip),
      screenOn: asFlag(work.screenOn),
    };
  });
  return read.ok ? read.work : usual;
}

/** The words of a text, also in languages that write no spaces, where the browser can tell. */
export function wordsIn(text: string): number {
  if (typeof Intl.Segmenter === "function") {
    let words = 0;
    for (const part of new Intl.Segmenter("en", { granularity: "word" }).segment(text))
      if (part.isWordLike) words += 1;
    return words;
  }
  return text.split(/\s+/).filter((word) => /[\p{L}\p{N}]/u.test(word)).length;
}

export interface Paragraph {
  /** Its place in the script, which is its key too. */
  id: number;
  text: string;
  words: number;
  /** An empty line stood before it. */
  apart: boolean;
}

/** The lines of a script that hold anything. */
export function paragraphsOf(script: string): Paragraph[] {
  const result: Paragraph[] = [];
  let apart = false;
  for (const line of script.split(/\r\n|\r|\n/)) {
    const text = line.trim();
    if (text === "") {
      apart = result.length > 0;
      continue;
    }
    result.push({ id: result.length, text, words: wordsIn(text), apart });
    apart = false;
  }
  return result;
}

export const totalWords = (paragraphs: readonly Paragraph[]): number =>
  paragraphs.reduce((sum, one) => sum + one.words, 0);

/** Where the reader is: `at` words were read when the clock said `since`, or it stands still. */
export interface Reading {
  at: number;
  since: number | null;
}

/** The words read by now. It counts from the clock, so a slow frame never makes the script late. */
export function wordsRead(reading: Reading, now: number, speed: number, total: number): number {
  const passed = reading.since === null ? 0 : Math.max(0, now - reading.since);
  return Math.min(total, Math.max(0, reading.at + (passed * speed) / 60_000));
}

/** Milliseconds until the script starts to move, while it counts down. */
export const waitLeft = (reading: Reading, now: number): number =>
  reading.since === null ? 0 : Math.max(0, reading.since - now);

/** Goes to another word, or on at another speed, without a jump. */
export const moveTo = (reading: Reading, words: number, now: number, total: number): Reading => ({
  at: Math.min(total, Math.max(0, words)),
  since: reading.since === null ? null : Math.max(reading.since, now),
});

/** A paragraph as it is drawn: how many words it holds and where it stands, in pixels. */
export interface Mark {
  words: number;
  top: number;
  height: number;
}

/** The height in the text that belongs to a number of words read. */
export function placeOf(words: number, marks: readonly Mark[]): number {
  let before = 0;
  for (const mark of marks) {
    if (mark.words > 0 && words < before + mark.words)
      return mark.top + ((words - before) / mark.words) * mark.height;
    before += mark.words;
  }
  const last = marks.at(-1);
  return last ? last.top + last.height : 0;
}

/** The words read when the text stands at this height: the way back, for a hand that moves it. */
export function wordsAt(place: number, marks: readonly Mark[]): number {
  let before = 0;
  for (const mark of marks) {
    if (place < mark.top) return before;
    if (place < mark.top + mark.height)
      return before + ((place - mark.top) / mark.height) * mark.words;
    before += mark.words;
  }
  return before;
}

/** The start of the paragraph before or after the one being read. */
export function nextStop(words: number, paragraphs: readonly Paragraph[], way: -1 | 1): number {
  const starts: number[] = [];
  let sum = 0;
  for (const paragraph of paragraphs) {
    starts.push(sum);
    sum += paragraph.words;
  }
  if (way === 1) return starts.find((start) => start > words + 0.01) ?? sum;
  // Two words into a paragraph, "back" is its own start; at its start, the one before.
  return starts.filter((start) => start < words - 2).at(-1) ?? 0;
}

export type Action = "toggle" | "faster" | "slower" | "back" | "forward" | "restart";

/** What a key does. Small remotes for slides send Page Up and Page Down. */
export function actionOf(key: string): Action | null {
  switch (key) {
    case " ":
    case "Enter":
      return "toggle";
    case "ArrowUp":
      return "faster";
    case "ArrowDown":
      return "slower";
    case "ArrowLeft":
    case "PageUp":
      return "back";
    case "ArrowRight":
    case "PageDown":
      return "forward";
    case "Home":
      return "restart";
    default:
      return null;
  }
}

export const changeSpeed = (speed: number, by: number): number =>
  Math.min(SPEED.max, Math.max(SPEED.min, speed + by));

/** `4:05`: the time some words take, rounded up to a whole second. */
export function timeFor(words: number, speed: number): string {
  const seconds = Math.ceil((words * 60) / speed - 1e-6);
  const minutes = Math.floor(seconds / 60);
  const rest = String(seconds % 60).padStart(2, "0");
  return minutes < 60
    ? `${minutes}:${rest}`
    : `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, "0")}:${rest}`;
}

export const transformOf = ({ mirror, flip }: Pick<Input, "mirror" | "flip">): string =>
  mirror || flip ? `scale(${mirror ? -1 : 1}, ${flip ? -1 : 1})` : "none";

export interface Job {
  file: File;
}
export interface JobResult {
  text: string;
}

/** Why a file is refused before it is read, or null. */
export function fileProblem(file: { name: string; size: number }): string | null {
  if (!/\.(?:txt|docx)$/i.test(file.name)) return MESSAGES.notText;
  return file.size > LIMITS.maxFileBytes ? MESSAGES.tooBig : null;
}
