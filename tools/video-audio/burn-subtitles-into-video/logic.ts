// Pure logic of "Burn Subtitles into Video": the subtitles as typed or read from a file, the looks
// a visitor can choose, which lines show at a moment, and where each line of text goes in the
// picture, with no DOM, no network and no top-level statements (docs/tool-contract.md). The SRT and
// WebVTT reader, the font and the video rules are shared (ADR 0091); worker.ts draws the lines into
// every frame with Mediabunny and the browser's WebCodecs (ADR 0061).

import { missingScripts, wrapToWidth } from "@networksinsights/tool-sdk/canvas-text";
import { type Cue, parseSubtitles, srtTime } from "@networksinsights/tool-sdk/subtitles";
import type { Container, Offer, VideoProbe } from "@networksinsights/tool-sdk/video";

export const LIMITS = {
  /** 500 MB per video. The new file is built in memory. */
  maxInputBytes: 500 * 1024 * 1024,
  /** The video and its subtitles. */
  maxFiles: 2,
  maxSeconds: 600,
  maxSubtitleBytes: 2 * 1024 * 1024,
  /** The longest side of the preview, in pixels. */
  previewSide: 640,
} as const;

/** The height of the letters, as a share of the picture's shorter side. */
export const SIZES = { small: 0.042, medium: 0.056, large: 0.075, huge: 0.1 } as const;
export type Size = keyof typeof SIZES;
export const PLACES = ["bottom", "raised", "middle", "top"] as const;
export type Place = (typeof PLACES)[number];
export const LOOKS = ["outline", "box"] as const;
export type Look = (typeof LOOKS)[number];

export interface Style {
  size: Size;
  place: Place;
  look: Look;
  /** #rrggbb */
  colour: string;
}

export const DEFAULT_STYLE: Style = {
  size: "medium",
  place: "bottom",
  look: "outline",
  colour: "#ffffff",
};

/** Kept for the manifest's input schema: the choices a visitor makes. */
export interface Input extends Style {
  container: Container;
  shift: number;
}

export type Job =
  | { kind: "probe"; file: Blob }
  | {
      kind: "frame";
      /** The same number for the same video, so its last frame can be used again. */
      id: number;
      file: Blob;
      at: number;
      width: number;
      height: number;
      text: string;
      style: Style;
    }
  | {
      kind: "burn";
      file: Blob;
      cues: Cue[];
      style: Style;
      offer: Offer;
      width: number;
      height: number;
    };

export type JobResult =
  | { kind: "probe"; probe: VideoProbe }
  | { kind: "frame"; image: ImageBitmap }
  | { kind: "burn"; blob: Blob; durationSeconds: number; width: number; height: number };

export const MESSAGES = {
  notSubtitles: "This file is not a subtitle file this tool reads. Choose an .srt or .vtt file.",
  subtitlesTooLarge: "This subtitle file is larger than 2 MB.",
  noLines:
    "No subtitles were found in this file. Each one needs a line with its times, such as 00:00:01,000 --> 00:00:03,000, and its text below.",
  noText: "Add a subtitle file or type at least one line first.",
  allAfterEnd: "Every subtitle starts after the video ends, so none would be seen.",
  scripts: (names: readonly string[]) =>
    `The font of this tool has no letters for ${list(names)}. It writes Hindi and the Latin, Greek and Cyrillic alphabets.`,
  badTime: (lines: readonly number[]) =>
    `The times could not be read on ${lines.length === 1 ? "line" : "lines"} ${list(lines.slice(0, 5).map(String))}${lines.length > 5 ? " and others" : ""}, so ${lines.length === 1 ? "that subtitle is" : "those subtitles are"} left out. Write them as 00:00:01,000 --> 00:00:03,000, with the end after the start.`,
  addTimes:
    "Type both times as seconds or minutes, such as 2.5 or 1:02.5, the end after the start.",
  addText: "Type the words of the line.",
  noCanvas:
    "Your browser cannot draw video pictures in the background, which this tool needs. A recent Chrome, Edge or Firefox on a computer can.",
  noFont: "The font could not be loaded. Check the connection and try again.",
  failed: "The subtitles could not be burned into this video.",
} as const;

function list(names: readonly string[]): string {
  const last = names[names.length - 1] ?? "";
  return names.length < 2 ? last : `${names.slice(0, -1).join(", ")} and ${last}`;
}

export function checkSubtitleFile(file: { name: string; size: number }): string | null {
  if (!/\.(srt|vtt)$/i.test(file.name)) return MESSAGES.notSubtitles;
  return file.size > LIMITS.maxSubtitleBytes ? MESSAGES.subtitlesTooLarge : null;
}

export interface Reading {
  /** The subtitles that will be seen, moved by the shift and cut at the ends of the video. */
  cues: Cue[];
  /** Subtitles that start after the video ends, or end before it starts. */
  outside: number;
  /** What stops the job, or null. */
  problem: string | null;
  /** What was left out, or null. */
  warning: string | null;
}

/** Reads the text box: the subtitles, moved by `shift` seconds, and what is wrong with them. */
export function readText(text: string, shift: number, videoSeconds: number): Reading {
  const parsed = parseSubtitles(text);
  const moved = parsed.cues.map((cue) => ({
    ...cue,
    start: Math.max(0, cue.start + shift),
    end: Math.min(videoSeconds, cue.end + shift),
  }));
  const cues = moved.filter((cue) => cue.end > cue.start);
  const bad = parsed.problems.map((one) => one.line);
  const missing = missingScripts(cues.map((cue) => cue.text).join("\n"));
  let problem: string | null = null;
  if (text.trim() === "") problem = MESSAGES.noText;
  else if (parsed.cues.length === 0) problem = MESSAGES.noLines;
  else if (cues.length === 0) problem = MESSAGES.allAfterEnd;
  else if (missing.length > 0) problem = MESSAGES.scripts(missing);
  return {
    cues,
    outside: moved.length - cues.length,
    problem,
    warning: bad.length > 0 ? MESSAGES.badTime(bad) : null,
  };
}

/** "2.5", "1:02.5" or "0:01:02,5" in seconds; null for anything else. */
export function typedTime(text: string): number | null {
  const found = /^(?:(?:(\d{1,2}):)?(\d{1,3}):)?(\d{1,3}(?:[.,]\d{1,3})?)$/.exec(text.trim());
  if (!found) return null;
  const seconds = Number((found[3] ?? "").replace(",", "."));
  if (found[2] && seconds >= 60) return null;
  return Number(found[1] ?? 0) * 3600 + Number(found[2] ?? 0) * 60 + seconds;
}

/** The text box with one more subtitle at its end, or why it cannot be added. */
export function addLine(
  text: string,
  from: string,
  to: string,
  words: string,
): { text: string } | { problem: string } {
  const start = typedTime(from);
  const end = typedTime(to);
  if (start === null || end === null || end <= start) return { problem: MESSAGES.addTimes };
  if (words.trim() === "") return { problem: MESSAGES.addText };
  const number = parseSubtitles(text).cues.length + 1;
  const before = text.trim() === "" ? "" : `${text.trimEnd()}\n\n`;
  return {
    text: `${before}${number}\n${srtTime(start)} --> ${srtTime(end)}\n${words.trim()}\n`,
  };
}

/** The text on screen at a moment: every subtitle whose time it is, one under the other. */
export function textAt(cues: readonly Cue[], seconds: number): string {
  return cues
    .filter((cue) => cue.start <= seconds && seconds < cue.end)
    .map((cue) => cue.text)
    .join("\n");
}

export interface Layout {
  /** The font size in pixels. */
  size: number;
  /** Each line's middle, and its baseline. */
  lines: { text: string; x: number; y: number; width: number }[];
  /** The outline's width, and the space around a box. */
  outline: number;
  padding: number;
  lineHeight: number;
}

/** How far above the baseline the tallest letters reach, as a share of the size. */
export const ASCENT = 0.98;

/**
 * Where the lines go in a picture of this size. Lines are cut to 90% of the width; text with a
 * word too wide for that, or too many lines for the picture, is drawn smaller until it fits.
 */
export function layoutText(
  text: string,
  style: Style,
  width: number,
  height: number,
  measure: (text: string, size: number) => number,
): Layout {
  const room = width * 0.9;
  let size = Math.max(8, Math.round(Math.min(width, height) * SIZES[style.size]));
  let lines: string[] = [];
  for (;;) {
    const now = size;
    lines = wrapToWidth(text, room, (one) => measure(one, now));
    const fits =
      lines.every((line) => measure(line, now) <= room) &&
      lines.length * now * 1.35 <= height * 0.8;
    if (fits || size <= 8) break;
    size = Math.max(8, Math.floor(size * 0.9));
  }
  const lineHeight = size * 1.35;
  const block = lines.length * lineHeight;
  const margin = height * 0.05;
  const top = {
    top: margin,
    middle: (height - block) / 2,
    bottom: height - margin - block,
    // Above the buttons and the caption that short-video apps lay over the bottom.
    raised: Math.max(margin, height * 0.76 - block),
  }[style.place];
  return {
    size,
    lineHeight,
    outline: Math.max(2, size * 0.16),
    padding: size * 0.28,
    lines: lines.map((line, index) => ({
      text: line,
      x: width / 2,
      y: top + index * lineHeight + size * ASCENT,
      width: measure(line, size),
    })),
  };
}

/** Black or white, whichever a box behind text of this colour needs to be read. */
export function boxColour(colour: string): string {
  const value = Number.parseInt(colour.slice(1), 16);
  const light =
    (((value >> 16) & 255) * 299 + ((value >> 8) & 255) * 587 + (value & 255) * 114) / 1000;
  return light < 110 ? "#ffffff" : "#000000";
}

/** The preview's size: the new video's shape, its longest side at most 640. */
export function previewSize(width: number, height: number) {
  const scale = Math.min(1, LIMITS.previewSide / Math.max(width, height));
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}
