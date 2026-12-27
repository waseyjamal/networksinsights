// Text drawn into the pictures of a video (ADR 0091): the font, the letters it has, and lines cut
// to a width. Burn Subtitles into Video and Audio to Video with Waveform share it. The font is the
// Noto Sans Bold this site already serves (ADR 0087); it holds Devanagari too, so Hindi is drawn
// with its own joined letters. Pure: the caller loads the font and hands in the measuring.

import { FONT_FILES, scriptName } from "./pdf-fonts";

/** The family name the worker registers the font under. */
export const TEXT_FONT = "NI Text";
export const TEXT_FONT_URL = FONT_FILES["sans-bold"];

/** A CSS font string: the device's own fonts only fill in emoji and symbols. */
export const textFont = (pixels: number) => `700 ${pixels}px "${TEXT_FONT}", sans-serif`;

/** Letters Noto Sans Bold 0.4.2 has, from its character map: Latin, Greek, Cyrillic, Devanagari. */
const LETTERS: ReadonlyArray<readonly [number, number]> = [
  [0x0000, 0x0377],
  [0x037a, 0x037f],
  [0x0384, 0x03e1],
  [0x03f0, 0x052f],
  [0x0900, 0x097f],
  [0x1ab0, 0x1ac0],
  [0x1c80, 0x1c88],
  [0x1d00, 0x1fff],
  [0x2000, 0x209c],
  [0x20f0, 0x20f0],
  [0x2100, 0x215f],
  [0x2183, 0x2184],
  [0x2c60, 0x2c7f],
  [0x2de0, 0x2dff],
  [0xa640, 0xa69f],
  [0xa700, 0xa7ff],
  [0xa92e, 0xa92e],
  [0xab30, 0xab6b],
  [0xfb00, 0xfb06],
  [0xfe00, 0xfe2f],
];

/**
 * The names of the scripts in a text that the font has no letters for, each once, such as "Tamil".
 * Only letters, their marks and digits count: emoji and symbols come from the device's own fonts.
 */
export function missingScripts(text: string): string[] {
  const names = new Set<string>();
  for (const one of text) {
    const code = one.codePointAt(0) ?? 0;
    if (code < 0x370 || LETTERS.some(([from, to]) => code >= from && code <= to)) continue;
    if (!/^[\p{L}\p{M}\p{Nd}]$/u.test(one)) continue;
    const name = scriptName(code);
    names.add(name === "Other symbols" ? "another script" : name);
  }
  return [...names];
}

/** The text cut at spaces into lines no wider than `width`. A longer single word stays whole. */
export function wrapToWidth(
  text: string,
  width: number,
  measure: (text: string) => number,
): string[] {
  const out: string[] = [];
  for (const paragraph of text.split("\n")) {
    let line = "";
    for (const word of paragraph.split(" ").filter((one) => one !== "")) {
      const longer = line === "" ? word : `${line} ${word}`;
      if (line !== "" && measure(longer) > width) {
        out.push(line);
        line = word;
      } else line = longer;
    }
    if (line !== "") out.push(line);
  }
  return out;
}
