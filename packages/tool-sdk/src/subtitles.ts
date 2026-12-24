// Subtitles as data (ADR 0091): the lines with their times, SRT and WebVTT written and read, and
// long text wrapped. Auto Subtitle Generator writes the files; Burn Subtitles into Video reads them
// and draws the lines. Pure: no DOM, no Node, no network.

/** One subtitle: its times in seconds, and its text with a line break between its lines. */
export interface Cue {
  start: number;
  end: number;
  text: string;
}

/** Characters in a line of a generated subtitle: our own choice after common practice. */
export const MAX_LINE_CHARS = 42;

export const tidy = (text: string) => text.replace(/\s+/g, " ").trim();

/**
 * A subtitle's text in at most two lines of 42 characters, cut at the space that leaves the two
 * lines closest in length. Text that cannot fit, such as one very long word, stays as it is.
 */
export function wrapLines(text: string): string {
  const line = tidy(text);
  if (line.length <= MAX_LINE_CHARS) return line;
  let best = -1;
  let bestScore = Infinity;
  for (let i = line.indexOf(" "); i >= 0; i = line.indexOf(" ", i + 1)) {
    const left = i;
    const right = line.length - i - 1;
    const over = Math.max(0, left - MAX_LINE_CHARS) + Math.max(0, right - MAX_LINE_CHARS);
    const score = over * 1000 + Math.abs(left - right);
    if (score < bestScore) {
      bestScore = score;
      best = i;
    }
  }
  return best < 0 ? line : `${line.slice(0, best)}\n${line.slice(best + 1)}`;
}

/** A subtitle's text as the visitor left it: lines tidied, empty lines dropped. */
export function cueText(text: string): string {
  return text
    .split(/\r\n|\r|\n/)
    .map(tidy)
    .filter((line) => line !== "")
    .join("\n");
}

/** The subtitles with text, their text tidied. */
export function finalCues(cues: readonly Cue[]): Cue[] {
  return cues.map((cue) => ({ ...cue, text: cueText(cue.text) })).filter((cue) => cue.text !== "");
}

const clock = (seconds: number, separator: "," | ".") => {
  const ms = Math.max(0, Math.round(seconds * 1000));
  const h = Math.floor(ms / 3_600_000);
  const m = Math.floor((ms % 3_600_000) / 60_000);
  const s = Math.floor((ms % 60_000) / 1000);
  const pad = (value: number, width = 2) => String(value).padStart(width, "0");
  return `${pad(h)}:${pad(m)}:${pad(s)}${separator}${pad(ms % 1000, 3)}`;
};

/** Seconds as an SRT time: 00:01:02,345. */
export const srtTime = (seconds: number) => clock(seconds, ",");

/** Seconds as a WebVTT time: 00:01:02.345. */
export const vttTime = (seconds: number) => clock(seconds, ".");

/**
 * SubRip: numbered blocks with CRLF line ends, as SubRip itself wrote them. An arrow in the
 * text would read as a time line, so "-->" becomes "->".
 */
export function toSrt(cues: readonly Cue[]): string {
  return finalCues(cues)
    .map(
      (cue, index) =>
        `${index + 1}\r\n${srtTime(cue.start)} --> ${srtTime(cue.end)}\r\n${cue.text
          .replaceAll("-->", "->")
          .replaceAll("\n", "\r\n")}\r\n`,
    )
    .join("\r\n");
}

const escapeVtt = (text: string) =>
  text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

/** WebVTT: the header, then each cue's times and text, with &, < and > written as entities. */
export function toVtt(cues: readonly Cue[]): string {
  const blocks = finalCues(cues).map(
    (cue) => `${vttTime(cue.start)} --> ${vttTime(cue.end)}\n${escapeVtt(cue.text)}\n`,
  );
  return `WEBVTT\n\n${blocks.join("\n")}`;
}

/**
 * The text encoding of a subtitle file, as a TextDecoder label: a byte order mark first, then
 * UTF-8 when every byte sequence is valid, and Windows-1252 for the old files that are neither.
 */
export function subtitleEncoding(
  bytes: Uint8Array,
): "utf-8" | "utf-16le" | "utf-16be" | "windows-1252" {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return "utf-16le";
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return "utf-16be";
  let at = 0;
  while (at < bytes.length) {
    const byte = bytes[at] ?? 0;
    const more = byte < 0x80 ? 0 : byte >= 0xf0 ? 3 : byte >= 0xe0 ? 2 : byte >= 0xc2 ? 1 : -1;
    if (more < 0 || byte > 0xf4) return "windows-1252";
    for (let i = 1; i <= more; i++)
      if (((bytes[at + i] ?? 0) & 0xc0) !== 0x80) return "windows-1252";
    at += more + 1;
  }
  return "utf-8";
}

export interface ParsedSubtitles {
  cues: Cue[];
  /** Lines of the file with a time that could not be read, or a block with no text, from 1. */
  problems: { line: number; why: "time" | "order" }[];
}

const TIME = String.raw`(?:(\d{1,3}):)?(\d{1,2}):(\d{1,2})(?:[.,](\d{1,3}))?`;

/** "01:02:03,456", "02:03.4" or "2:03" in seconds; null for anything else. */
export function parseTime(text: string): number | null {
  const found = new RegExp(`^${TIME}$`).exec(text.trim());
  if (!found) return null;
  const [, h = "0", m = "0", s = "0", fraction = "0"] = found;
  const minutes = Number(m);
  const seconds = Number(s);
  if (seconds > 59 || (found[1] !== undefined && minutes > 59)) return null;
  return Number(h) * 3600 + minutes * 60 + seconds + Number(`0.${fraction}`);
}

const ENTITIES: Readonly<Record<string, string>> = {
  amp: "&",
  lt: "<",
  gt: ">",
  nbsp: " ",
  quot: '"',
  lrm: "",
  rlm: "",
};

/** The words of a line without what only a player understands: tags, voices and {\an8} marks. */
export function plainText(text: string): string {
  return cueText(
    text
      .replace(/\{\\[^}]*\}/g, "")
      .replace(/<br\s*\/?>/gi, "\n")
      // Only what looks like a tag: "a < b" and "<3" stay as they were typed.
      .replace(/<\/?[a-z][^<>\n]*>/gi, "")
      .replace(/<\d{1,2}:\d{2}[^<>\n]*>/g, "")
      .replace(/&(amp|lt|gt|nbsp|quot|lrm|rlm);/g, (_, name: string) => ENTITIES[name] ?? ""),
  );
}

/**
 * Reads SubRip and WebVTT, told apart by the WEBVTT header. Both are blocks around a line with
 * "start --> end"; what stands before it is the number or name of the subtitle, and WebVTT's
 * NOTE, STYLE and REGION blocks have no such line, so they are passed over. A time line that
 * cannot be read is reported with its line number and its text is left out.
 */
export function parseSubtitles(source: string): ParsedSubtitles {
  const lines = source.replace(/^\ufeff/, "").split(/\r\n|\r|\n/);
  const cues: Cue[] = [];
  const problems: ParsedSubtitles["problems"] = [];
  const isBlank = (line?: string) => line === undefined || line.trim() === "";
  let at = 0;
  while (at < lines.length) {
    const line = lines[at] ?? "";
    if (!line.includes("-->")) {
      at++;
      continue;
    }
    const timeLine = at + 1;
    const [from = "", rest = ""] = line.split("-->");
    const start = parseTime(from);
    // WebVTT puts settings, such as "align:start", after the end time.
    const end = parseTime(rest.trim().split(/\s/)[0] ?? "");
    at++;
    const text: string[] = [];
    while (at < lines.length && !isBlank(lines[at]) && !(lines[at] ?? "").includes("-->")) {
      text.push(lines[at] ?? "");
      at++;
    }
    // With no empty line between two blocks, the next one's number was read as text.
    if ((lines[at] ?? "").includes("-->") && /^\s*\d+\s*$/.test(text.at(-1) ?? "")) text.pop();
    if (start === null || end === null) {
      problems.push({ line: timeLine, why: "time" });
      continue;
    }
    if (end <= start) {
      problems.push({ line: timeLine, why: "order" });
      continue;
    }
    const words = plainText(text.join("\n"));
    if (words !== "") cues.push({ start, end, text: words });
  }
  cues.sort((a, b) => a.start - b.start || a.end - b.end);
  return { cues, problems };
}
