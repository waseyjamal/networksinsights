// The pages of a chat (ADR 0093): a title, a line for each new day, and every message in a box with
// its writer, its text or photo, and its time. The marks are the SDK's, so the preview and the PDF are
// drawn from the same ones. Pure: text is measured through a `Measurer`.

import type { Measurer } from "@networksinsights/tool-sdk/pdf-fonts";
import {
  cutPieces,
  drawPieces,
  type Look,
  lookOf,
  type Mark,
  type PdfPage,
  type Piece,
  type TextEnv,
  widthOf,
  wrapPieces,
} from "@networksinsights/tool-sdk/pdf-marks";
import { fileKind, type Message, written } from "./chat";
import { cutEmoji, type EmojiSet, emojiSet, isStandIn, withEmoji } from "./emoji";

export type Paper = "a4" | "letter";

export const PAPERS: Readonly<Record<Paper, { width: number; height: number; name: string }>> = {
  a4: { width: 595.28, height: 841.89, name: "A4" },
  letter: { width: 612, height: 792, name: "Letter" },
};

export interface LayoutOptions {
  title: string;
  paper: Paper;
  /** Whose messages stand on the right, as on that person's own phone; "" for nobody. */
  me: string;
  /** The size of each photo that can be drawn, by its name in the export, in pixels. */
  photos: ReadonlyMap<string, { width: number; height: number }>;
  /** Stop after this many pages. */
  maxPages: number;
}

export interface LaidChat {
  pages: PdfPage[];
  /** The emoji drawn, which the worker must have pictures of: the image path is `emojiPath`. */
  emoji: string[];
  /** True when `maxPages` cut the chat short. */
  cut: boolean;
}

export const emojiPath = (emoji: string) => `emoji:${emoji}`;
export const photoPath = (name: string) => `photo:${name}`;

const MARGIN = 42;
const FOOTER = 24;
const TEXT = 10;
const SMALL = 7.5;
const LEADING = 1.4;
const PAD = 6;
const GAP = 5;
/** The widest a box gets, as a share of the page between its margins. */
const WIDEST = 0.78;
const INK = "1F2937";
const FAINT = "5B6472";
const BOX = "F1F3F6";
const MY_BOX = "E1F3E6";
/** Colours of the names: dark enough on both boxes to read (4.5 to 1). */
const NAMES = ["1D4ED8", "B42318", "166534", "6D28D9", "92400E", "0E6377", "9D174D", "3F4A5A"];

const MONTHS =
  "January February March April May June July August September October November December".split(
    " ",
  );

/** "2026-03-05" as "5 March 2026": the name of the month leaves no doubt about the order. */
export function dayName(day: string): string {
  const [year, month, date] = day.split("-").map(Number);
  return `${date} ${MONTHS[(month ?? 1) - 1]} ${year}`;
}

/** One line of a box: pieces of text or a photo, with the height it takes. */
type Row =
  | { kind: "text"; pieces: Piece[]; height: number; ascent: number }
  | { kind: "photo"; name: string; width: number; height: number };

const FILE_WORDS = {
  picture: "Photo",
  sticker: "Sticker",
  video: "Video",
  audio: "Audio",
  other: "File",
};

export function layOutChat(
  messages: readonly Message[],
  options: LayoutOptions,
  plainMeasurer: Measurer,
): LaidChat {
  const emoji: EmojiSet = emojiSet((code) => plainMeasurer.has(code, "sans"));
  const env: TextEnv = { measurer: withEmoji(plainMeasurer), tally: { missing: {} } };
  const { width, height } = PAPERS[options.paper];
  const inner = width - 2 * MARGIN;
  const bottom = height - MARGIN - FOOTER;
  const used = new Set<string>();
  const pages: PdfPage[] = [{ width, height, marks: [] }];
  let marks: Mark[] = pages[0]?.marks ?? [];
  let y = MARGIN;
  let cut = false;

  const newPage = () => {
    if (pages.length >= options.maxPages) {
      cut = true;
      return false;
    }
    marks = [];
    pages.push({ width, height, marks });
    y = MARGIN;
    return true;
  };

  const rows = (text: string, look: Look, most: number): Row[] => {
    const lines = text
      .split("\n")
      .flatMap((line) => wrapPieces(cutPieces(emoji.encode(line), look, env), most, env));
    return lines.map((pieces) => ({
      kind: "text",
      pieces,
      height: look.size * LEADING,
      ascent: look.size * 1.05,
    }));
  };

  /** Pieces from (x, y), with each stand-in as the picture of its emoji. */
  const draw = (pieces: readonly Piece[], x: number, baseline: number) => {
    let at = x;
    for (const piece of pieces)
      for (const text of cutEmoji(piece.text)) {
        const wide = env.measurer.width(text, piece.key, piece.size);
        const found = isStandIn(text) ? emoji.emojiOf(text) : null;
        if (found) {
          used.add(found);
          const side = piece.size * 1.15;
          marks.push({
            kind: "image",
            path: emojiPath(found),
            x: at + (wide - side) / 2,
            y: baseline - side * 0.82,
            width: side,
            height: side,
            actualText: found,
          });
        } else drawPieces([{ ...piece, text, width: wide }], at, baseline, 1, 0, marks);
        at += wide;
      }
  };

  const centred = (text: string, look: Look) => {
    for (const row of rows(text, look, inner)) {
      if (row.kind !== "text") continue;
      if (y + row.height > bottom && !newPage()) return;
      draw(row.pieces, MARGIN + (inner - widthOf(row.pieces)) / 2, y + row.ascent);
      y += row.height;
    }
  };

  // The title, and what the PDF holds.
  for (const row of rows(options.title, lookOf("sans-bold", 16, INK, true), inner)) {
    if (row.kind === "text") draw(row.pieces, MARGIN, y + row.ascent);
    y += row.height;
  }
  const [first, last] = [messages[0], messages.at(-1)];
  if (first && last) {
    const days =
      first.day === last.day ? dayName(first.day) : `${dayName(first.day)} to ${dayName(last.day)}`;
    const count = written(messages);
    for (const row of rows(
      `${count.toLocaleString("en")} ${count === 1 ? "message" : "messages"}, ${days}`,
      lookOf("sans", 9, FAINT),
      inner,
    )) {
      if (row.kind === "text") draw(row.pieces, MARGIN, y + row.ascent);
      y += row.height;
    }
  }
  y += 6;

  const colours = new Map<string, string>();
  const colourOf = (author: string) => {
    let colour = colours.get(author);
    if (!colour) {
      colour = NAMES[colours.size % NAMES.length] ?? INK;
      colours.set(author, colour);
    }
    return colour;
  };

  let day = "";
  let before: string | null = null;
  for (const message of messages) {
    if (cut) break;
    if (message.day !== day) {
      day = message.day;
      before = null;
      // A day's name never stands alone at the foot of a page.
      if (y + 60 > bottom && !newPage()) break;
      y += 6;
      centred(dayName(day), lookOf("sans-bold", 8.5, FAINT, true));
      y += 4;
    }
    if (message.author === null) {
      centred(message.text, lookOf("sans", 8.5, FAINT));
      y += GAP;
      before = null;
      continue;
    }

    const mine = message.author === options.me;
    const most = inner * WIDEST - 2 * PAD;
    const content: Row[] = [];
    if (message.author !== before)
      content.push(
        ...rows(message.author, lookOf("sans-bold", 8.5, colourOf(message.author), true), most),
      );
    before = message.author;
    if (message.file !== null) {
      const size = options.photos.get(message.file);
      if (size) {
        const largest = fileKind(message.file) === "sticker" ? 80 : 230;
        const scale = Math.min(1, largest / size.width, largest / size.height);
        content.push({
          kind: "photo",
          name: message.file,
          width: size.width * scale,
          height: size.height * scale + 4,
        });
      } else {
        const word = FILE_WORDS[fileKind(message.file)];
        content.push(...rows(`${word}: ${message.file}`, lookOf("sans-italic", 9, FAINT), most));
      }
    }
    if (message.text !== "") {
      // "<Media omitted>" and the like are WhatsApp's words, not the writer's.
      const note = /^<[^<>\n]{3,60}>$/.test(message.text);
      const look = note ? lookOf("sans-italic", 9, FAINT) : lookOf("sans", TEXT, INK);
      content.push(...rows(message.text, look, most));
    }

    const [time] = rows(message.time, lookOf("sans", SMALL, FAINT), most);
    const timePieces = time?.kind === "text" ? time.pieces : [];
    const timeWidth = widthOf(timePieces);
    const lastRow = content.at(-1);
    const wide = (row: Row) => (row.kind === "photo" ? row.width : widthOf(row.pieces));
    // The time goes after the last line when there is room for it, else on a line of its own.
    const beside = lastRow?.kind === "text" && wide(lastRow) + 10 + timeWidth <= most;
    if (!beside) content.push({ kind: "text", pieces: [], height: SMALL * LEADING, ascent: SMALL });
    const boxWidth =
      2 * PAD +
      Math.max(
        timeWidth,
        ...content.map(wide),
        beside && lastRow ? wide(lastRow) + 10 + timeWidth : 0,
      );
    const left = mine ? width - MARGIN - boxWidth : MARGIN;

    const total = content.reduce((sum, row) => sum + row.height, 2 * PAD);
    // A box goes to the next page whole unless it is long; then it is parted between its lines.
    if (y + total > bottom && total < (bottom - MARGIN) * 0.4 && !newPage()) break;
    let from = 0;
    while (from < content.length) {
      let to = from;
      let tall = 2 * PAD;
      while (to < content.length && y + tall + (content[to]?.height ?? 0) <= bottom)
        tall += content[to++]?.height ?? 0;
      if (to === from) {
        if (y === MARGIN) to = from + 1;
        else if (newPage()) continue;
        else break;
      }
      marks.push({
        kind: "rect",
        x: left,
        y,
        width: boxWidth,
        height: tall,
        color: mine ? MY_BOX : BOX,
      });
      let at = y + PAD;
      for (const row of content.slice(from, to)) {
        if (row.kind === "photo")
          marks.push({
            kind: "image",
            path: photoPath(row.name),
            x: left + PAD,
            y: at,
            width: row.width,
            height: row.height - 4,
          });
        else draw(row.pieces, left + PAD, at + row.ascent);
        at += row.height;
      }
      if (to === content.length)
        draw(timePieces, left + boxWidth - PAD - timeWidth, y + tall - PAD - SMALL * 0.35);
      y += tall;
      from = to;
      if (from < content.length && !newPage()) break;
    }
    y += GAP;
  }

  // The number of pages is known only now.
  pages.forEach((page, index) => {
    marks = page.marks;
    const text = cut ? `Page ${index + 1}` : `Page ${index + 1} of ${pages.length}`;
    const pieces = cutPieces(text, lookOf("sans", 8, FAINT), env);
    draw(pieces, width - MARGIN - widthOf(pieces), height - MARGIN);
  });
  return { pages, emoji: [...used], cut };
}

/** What emoji are called among the scripts. */
const EMOJI = "Emoji";

/** Characters no font here has, by script, for all the text of a chat: known before the PDF is made. */
export function missingScripts(
  texts: Iterable<string>,
  measurer: Measurer,
  emojiDrawn: boolean,
): Record<string, number> {
  const emoji = emojiSet((code) => measurer.has(code, "sans"));
  const env: TextEnv = { measurer: withEmoji(measurer), tally: { missing: {} } };
  const counts = new Map<string, number>();
  let pictures = 0;
  for (const text of texts)
    for (const char of emoji.encode(text)) {
      if (emoji.emojiOf(char) !== null) pictures++;
      else counts.set(char, (counts.get(char) ?? 0) + 1);
    }
  const missing: Record<string, number> = {};
  for (const [char, count] of counts) {
    env.tally.missing = {};
    cutPieces(char, lookOf("sans", TEXT, INK), env);
    for (const script of Object.keys(env.tally.missing))
      missing[script] = (missing[script] ?? 0) + count;
  }
  if (!emojiDrawn && pictures > 0) missing[EMOJI] = (missing[EMOJI] ?? 0) + pictures;
  return missing;
}
