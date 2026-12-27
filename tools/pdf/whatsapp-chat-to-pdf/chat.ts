// Reading an exported WhatsApp chat (ADR 0093). Each message starts a line with its date and time, in
// the form of the phone it came from; lines without them belong to the message above. The forms were
// checked against the MIT-licensed whatsapp-chat-parser; the code is our own. Pure.

export type DateOrder = "dmy" | "mdy" | "ymd";

export interface Message {
  /** "2026-03-05". */
  day: string;
  /** As the phone wrote it, without seconds: "9:05 pm" or "21:05". */
  time: string;
  /** Null for WhatsApp's own lines, such as "Asha added Ravi". */
  author: string | null;
  text: string;
  /** The file sent with the message, by its name in the export. */
  file: string | null;
}

export interface Chat {
  messages: Message[];
  order: DateOrder;
  /** False when every date fits both day first and month first, so the order is a guess. */
  certain: boolean;
}

/** Marks that only steer the direction of text; phones put them around dates and names. */
const DIRECTION = /[\u200e\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g;

/** The date and time a message starts with: "[05/03/26, 9:05:33 pm] " or "05/03/2026, 21:05 - ". */
const HEAD =
  /^(\[?)([\d०-९]{1,4})[-/.]\s?([\d०-९]{1,2})[-/.]\s?([\d०-९]{1,4})\.?,?\s[^\d०-९[\]]{0,12}?([\d०-९]{1,2}[:.][\d०-९]{2})(?:[:.][\d०-९]{2})?(?:\s?([\p{L}\p{M}][\p{L}\p{M}.\s]{0,14}?))?(?:\]\s?|\s[-–]\s)/u;

const latinDigits = (text: string) =>
  text.replace(/[०-९]/g, (digit) => String(digit.charCodeAt(0) - 0x966));

interface Raw {
  parts: readonly [number, number, number];
  time: string;
  rest: string;
  line: string;
}

/** The start of a message in a line, or null when the line goes on with the message above. */
export function readHead(line: string): Raw | null {
  // Phones part the time and "pm" with a narrow space that does not break.
  const plain = line.replace(DIRECTION, "").replace(/[\u00a0\u202f]/g, " ");
  const match = HEAD.exec(plain);
  if (!match) return null;
  const [whole, bracket, a = "", b = "", c = "", time = "", half = ""] = match;
  if ((bracket === "[") !== whole.trimEnd().endsWith("]")) return null;
  const parts = [a, b, c].map((part) => Number(latinDigits(part)));
  return {
    parts: [parts[0] ?? 0, parts[1] ?? 0, parts[2] ?? 0],
    time: `${latinDigits(time)}${half ? ` ${half.trim()}` : ""}`,
    rest: plain.slice(whole.length),
    line: plain,
  };
}

const two = (value: number) => String(value).padStart(2, "0");

/** A date in this order as "2026-03-05", or "" when there is no such day. */
export function dayOf(parts: Raw["parts"], order: DateOrder): string {
  const [a, b, c] = parts;
  const [year, month, day] = order === "ymd" ? [a, b, c] : order === "dmy" ? [c, b, a] : [c, a, b];
  const full = year < 100 ? 2000 + year : year;
  const days = [
    31,
    full % 4 === 0 && (full % 100 !== 0 || full % 400 === 0) ? 29 : 28,
    31,
    30,
    31,
    30,
    31,
    31,
    30,
    31,
    30,
    31,
  ];
  if (full < 2009 || full > 2100 || month < 1 || day < 1 || day > (days[month - 1] ?? 0)) return "";
  return `${full}-${two(month)}-${two(day)}`;
}

/** Which way round the dates are: what only one order allows, then which order runs forward. */
export function findOrder(dates: ReadonlyArray<Raw["parts"]>): {
  order: DateOrder;
  certain: boolean;
} {
  const fits = (order: DateOrder) => dates.filter((date) => dayOf(date, order) !== "").length;
  if (dates.length > 0 && dates.every(([a]) => a > 31)) return { order: "ymd", certain: true };
  const [dmy, mdy] = [fits("dmy"), fits("mdy")];
  if (dmy !== mdy) return { order: dmy > mdy ? "dmy" : "mdy", certain: true };
  const backwards = (order: DateOrder) => {
    let count = 0;
    let before = "";
    for (const date of dates) {
      const day = dayOf(date, order);
      if (day < before) count++;
      before = day;
    }
    return count;
  };
  const [dmyBack, mdyBack] = [backwards("dmy"), backwards("mdy")];
  if (dmyBack !== mdyBack) return { order: dmyBack < mdyBack ? "dmy" : "mdy", certain: true };
  return { order: "dmy", certain: false };
}

/** Names WhatsApp gives the files it sends. */
const OWN_NAME =
  /^(?:IMG|VID|AUD|PTT|STK|DOC)-\d{8}-WA\d+\.|^\d{8}-(?:PHOTO|VIDEO|AUDIO|STICKER|GIF)-/;

/** The file sent with a message, and the text left when its line is taken out. */
function takeFile(text: string, files: ReadonlySet<string>): { file: string | null; text: string } {
  // iPhone: "<attached: 00000012-PHOTO-2026-03-05-10-11-12.jpg>", the word in the phone's language.
  const tag = /<[^<>:\n]{1,30}:\s*([^<>\n]+\.\w{2,5})>/.exec(text);
  const tagged = tag?.[1]?.trim();
  if (tag && tagged && (files.has(tagged) || /^\d{8}-/.test(tagged)))
    return { file: tagged, text: text.replace(tag[0], "").trim() };
  // Android: "IMG-20260305-WA0001.jpg (file attached)", with a caption on the next line.
  const line = /^([^\n]{1,200}?\.\w{2,5}) \([^()\n]{3,40}\)(?:\n([\s\S]*))?$/.exec(text);
  const named = line?.[1];
  if (named && (files.has(named) || OWN_NAME.test(named)))
    return { file: named, text: (line?.[2] ?? "").trim() };
  return { file: null, text };
}

/**
 * Who wrote a line and what: a name, a colon and a space. WhatsApp's own lines have no name; one that
 * holds a colon only inside a quoted title, such as a renamed group, is still WhatsApp's.
 */
function splitAuthor(rest: string): { author: string | null; text: string } {
  const match = /^([^:\n]{1,100}):(?:\s|$)([\s\S]*)$/.exec(rest);
  const author = match?.[1]?.trim();
  if (!match || !author || /["“”„«]/.test(author)) return { author: null, text: rest };
  return { author, text: match[2] ?? "" };
}

/** The messages of an exported chat. `files` are the names in the ZIP; `order` is the visitor's choice. */
export function readChat(
  text: string,
  { files = new Set(), order }: { files?: ReadonlySet<string>; order?: DateOrder | undefined } = {},
): Chat {
  const heads: Array<{ head: Raw; more: string[] }> = [];
  for (const line of text.split(/\r\n|\n|\r/)) {
    const head = readHead(line);
    if (head) heads.push({ head, more: [] });
    else heads.at(-1)?.more.push(line.replace(DIRECTION, ""));
  }
  const found = findOrder(heads.map(({ head }) => head.parts));
  const used = order ?? found.order;
  const raws: Array<{ day: string; time: string; body: string }> = [];
  for (const { head, more } of heads) {
    const day = dayOf(head.parts, used);
    const last = raws.at(-1);
    if (day !== "") raws.push({ day, time: head.time, body: [head.rest, ...more].join("\n") });
    // Not a day at all: a line of the message above that only looks like the start of one.
    else if (last) last.body += `\n${[head.line, ...more].join("\n")}`;
  }
  const messages = raws.map(({ day, time, body }): Message => {
    const { author, text: said } = splitAuthor(body.trimEnd());
    // iPhones put the notice about encryption under the name of the chat.
    if (author !== null && /^[^\n]*end-to-end encrypted/i.test(said))
      return { day, time, author: null, text: said, file: null };
    const { file, text: rest } =
      author === null ? { file: null, text: said } : takeFile(said, files);
    return { day, time, author, text: rest.trim(), file };
  });
  return { messages, order: used, certain: found.certain };
}

/** The chat's text file among the names in a ZIP, best first. */
export function chatFiles(names: readonly string[]): string[] {
  const texts = names.filter((name) => /\.txt$/i.test(name) && !name.startsWith("__MACOSX"));
  const rank = (name: string) =>
    /(?:^|\/)_chat\.txt$/i.test(name) ? 0 : /whatsapp/i.test(name) ? 1 : 2;
  return texts.sort((a, b) => rank(a) - rank(b));
}

/** Who the chat is with, from the name of the file: "WhatsApp Chat with Asha.txt", "WhatsApp Chat - Asha.zip". */
export function chatName(fileName: string): string {
  const stem = fileName.replace(/\.[^.]*$/, "").replace(/\s*\(\d+\)$/, "");
  const match = /^whatsapp chat\s*(?:with|-|–)\s*(.+)$/i.exec(stem);
  return (match?.[1] ?? (/^_?chat$/i.test(stem) ? "" : stem)).trim();
}

export type FileKind = "picture" | "sticker" | "video" | "audio" | "other";

export function fileKind(name: string): FileKind {
  if (/^STK-|STICKER/.test(name)) return "sticker";
  if (/\.(?:jpe?g|png|webp|gif)$/i.test(name)) return "picture";
  if (/\.(?:mp4|3gp|mov|mkv|avi)$/i.test(name)) return "video";
  if (/\.(?:opus|m4a|mp3|aac|ogg|amr|wav)$/i.test(name)) return "audio";
  return "other";
}

/** How many messages people wrote: WhatsApp's own lines are not messages. */
export const written = (messages: readonly Message[]): number =>
  messages.filter(({ author }) => author !== null).length;

/** The people of a chat with how much each wrote, in the order they appear. */
export function peopleOf(messages: readonly Message[]): Array<{ name: string; messages: number }> {
  const counts = new Map<string, number>();
  for (const { author } of messages)
    if (author !== null) counts.set(author, (counts.get(author) ?? 0) + 1);
  return [...counts].map(([name, count]) => ({ name, messages: count }));
}

/** The messages from one day to another, both included; an empty day is no limit. */
export const between = (messages: readonly Message[], from: string, to: string): Message[] =>
  messages.filter(({ day }) => (from === "" || day >= from) && (to === "" || day <= to));
