// Emoji in a line of text (ADR 0093). The Noto fonts of the PDF have none, so each one is a picture
// drawn by the device's own emoji font. In the layout an emoji stands as one private-use character,
// which measures as wide as its picture; the drawing puts the picture there. Pure.

import type { Measurer } from "@networksinsights/tool-sdk/pdf-fonts";

const FIRST = 0xe000;
const LAST = 0xf8ff;
/** The width of an emoji, as a share of the letters' size. */
export const EMOJI_WIDTH = 1.25;

/** One emoji with all that belongs to it: skin tone, joined people, flags, keycaps. */
const CLUSTER =
  /\p{Regional_Indicator}{2}|[0-9#*]\ufe0f?\u20e3|\p{Extended_Pictographic}(?:\p{Emoji_Modifier}|\ufe0f)?(?:[\u{e0020}-\u{e007e}]+\u{e007f})?(?:\u200d\p{Extended_Pictographic}(?:\p{Emoji_Modifier}|\ufe0f)?)*/gu;

/** The emoji of a whole chat, each with the private character that stands for it. */
export interface EmojiSet {
  /** Text with every emoji as its stand-in. */
  encode(text: string): string;
  /** The emoji a stand-in is for, or null for any other character. */
  emojiOf(char: string): string | null;
}

/** `asText` says whether the letters' font has a character, so © and ™ stay letters. */
export function emojiSet(asText: (code: number) => boolean): EmojiSet {
  const byEmoji = new Map<string, string>();
  const byChar = new Map<string, string>();
  return {
    encode(text) {
      return (
        text
          // Private characters of the text itself mean nothing here and would pass for stand-ins.
          .replace(/[\ue000-\uf8ff]/g, "\ufffd")
          .replace(CLUSTER, (emoji) => {
            const plain = [...emoji].length === 1 && !/\p{Emoji_Presentation}/u.test(emoji);
            if (plain && asText(emoji.codePointAt(0) ?? 0)) return emoji;
            let char = byEmoji.get(emoji);
            if (!char) {
              if (FIRST + byEmoji.size > LAST) return "\ufffd";
              char = String.fromCharCode(FIRST + byEmoji.size);
              byEmoji.set(emoji, char);
              byChar.set(char, emoji);
            }
            return char;
          })
          // Left-over joiners and selectors would print as boxes; Hindi's own joiners stay.
          .replace(/\ufe0f|\ufe0e|(?<![\u0900-\u097f])[\u200c\u200d]/g, "")
      );
    },
    emojiOf: (char) => byChar.get(char) ?? null,
  };
}

const STAND_IN = /[\ue000-\uf8ff]/;
const PARTS = /[\ue000-\uf8ff]|[^\ue000-\uf8ff]+/g;

/** A text cut into its stand-ins and the letters between them. */
export const cutEmoji = (text: string): string[] => text.match(PARTS) ?? [];
export const isStandIn = (text: string) => text.length === 1 && STAND_IN.test(text);

/** Measures text that holds stand-ins: each is as wide as its picture. */
export function withEmoji(measurer: Measurer): Measurer {
  return {
    ...measurer,
    has: (code, key) => (code >= FIRST && code <= LAST) || measurer.has(code, key),
    width(text, key, size) {
      if (!STAND_IN.test(text)) return measurer.width(text, key, size);
      let width = 0;
      for (const part of cutEmoji(text))
        width += isStandIn(part) ? EMOJI_WIDTH * size : measurer.width(part, key, size);
      return width;
    },
  };
}
