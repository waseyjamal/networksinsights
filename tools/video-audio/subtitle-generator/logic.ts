// Pure logic of "Auto Subtitle Generator": the file and length rules, the prompt, the stretches of
// speech Whisper finds turned into subtitle lines (at most two lines of 42 characters, 1 to 7
// seconds each, our own choice after common practice), and those lines written as SRT, WebVTT or
// plain text. No DOM, no network and no top-level statements (docs/tool-contract.md). Whisper
// itself is shared with Speech to Text in @networksinsights/tool-sdk/whisper (ADR 0066, ADR 0068);
// worker.ts reads the sound with Mediabunny (ADR 0061) and runs the model.

import { safeFilename } from "@networksinsights/tool-sdk/download";
import { TOKENS } from "@networksinsights/tool-sdk/whisper";

export {
  ENGINE,
  isOutOfMemory,
  MODEL,
  modelBytes,
  modelFiles,
} from "@networksinsights/tool-sdk/whisper";

export const LIMITS = {
  /** 1 GB per file: our own choice. Only the sound track is read, piece by piece. */
  maxInputBytes: 1024 * 1024 * 1024,
  /** Three minutes of sound, as Speech to Text allows (ADR 0068). */
  maxSeconds: 180,
} as const;

/** The subtitle rules, our own choice after common practice for readable subtitles. */
export const CUE = {
  maxLineChars: 42,
  maxLines: 2,
  maxSeconds: 7,
  minSeconds: 1,
} as const;

const MAX_CUE_CHARS = CUE.maxLineChars * CUE.maxLines;

/** The prompt of every window: English, transcribe, with timestamps. */
export const PROMPT = [TOKENS.startOfTranscript, TOKENS.english, TOKENS.transcribe] as const;

/** Kept for the manifest's input schema: the visitor makes no choice but the file. */
export type Input = Record<string, never>;

/** A stretch of speech with its times in seconds from the start of the file. */
export interface Segment {
  start: number;
  end: number;
  text: string;
}

/** One subtitle: its times in seconds, and its text with a line break between its lines. */
export interface Cue {
  start: number;
  end: number;
  text: string;
}

export interface Probe {
  durationSeconds: number;
}

export type Job =
  | { kind: "status" }
  | { kind: "probe"; file: Blob }
  | { kind: "subtitle"; file: Blob };

export type JobResult =
  | { kind: "status"; loaded: boolean }
  | { kind: "probe"; probe: Probe }
  | { kind: "subtitle"; cues: Cue[]; durationSeconds: number };

export type Format = "srt" | "vtt" | "txt";

export const MESSAGES = {
  notMedia:
    "This file is not a video or recording this tool reads. Choose an MP4, MOV, WebM, MKV, MP3, WAV or M4A file.",
  tooLarge: (limit: string) => `This file is larger than ${limit}.`,
  tooLong: (seconds: number) =>
    `This file is ${formatSeconds(seconds)} long. The limit is 3 minutes: cut it into shorter parts first, for example with Video Trimmer.`,
  noAudio: "This file has no sound track, so there is nothing to make subtitles from.",
  unreadable:
    "This file could not be read. It may be damaged, or use a format this tool cannot open.",
  cannotDecode:
    "Your browser cannot decode the sound of this file. Try a recent Chrome or Edge on a computer, or a WAV file.",
  modelFailed:
    "The model could not be downloaded, or a file did not match its checksum. Nothing was kept. Check your connection, then try again.",
  outOfMemory:
    "This device ran out of memory while running the model. Close other tabs and try again, or use a computer.",
  silent: "No speech was found in this file.",
  failed: "The subtitles could not be made.",
  empty: "Every subtitle line is empty. Type some text, or make the subtitles again.",
} as const;

const MEDIA_TYPES = new Set([
  "video/mp4",
  "video/quicktime",
  "video/webm",
  "video/x-matroska",
  "video/x-m4v",
  "audio/wav",
  "audio/x-wav",
  "audio/wave",
  "audio/vnd.wave",
  "audio/mpeg",
  "audio/mp3",
  "audio/mp4",
  "audio/x-m4a",
  "audio/ogg",
  "audio/opus",
  "audio/webm",
]);

const EXTENSIONS = /\.(mp4|m4v|mov|webm|mkv|wav|wave|mp3|m4a|ogg|oga|opus|weba)$/i;

/** Null when the file can be tried, or why not. */
export function checkFile(file: { name: string; type: string; size: number }): string | null {
  const type = file.type.toLowerCase();
  const known =
    MEDIA_TYPES.has(type) ||
    ((type === "" || type === "application/octet-stream") && EXTENSIONS.test(file.name));
  if (!known) return MESSAGES.notMedia;
  if (file.size > LIMITS.maxInputBytes) return MESSAGES.tooLarge(formatSize(LIMITS.maxInputBytes));
  return null;
}

/** Null when the file fits in three minutes (exactly three is fine), or the message. */
export function checkDuration(seconds: number): string | null {
  if (!Number.isFinite(seconds) || seconds <= 0) return MESSAGES.unreadable;
  if (Math.round(seconds * 1000) > LIMITS.maxSeconds * 1000) return MESSAGES.tooLong(seconds);
  return null;
}

const tidy = (text: string) => text.replace(/\s+/g, " ").trim();

/**
 * The segments in time order, with their text tidied, empty ones left out, and each one ending
 * no later than the next one starts.
 */
export function cleanSegments(segments: readonly Segment[]): Segment[] {
  const sorted = segments
    .map((segment) => ({ ...segment, text: tidy(segment.text) }))
    .filter((segment) => segment.text !== "" && Number.isFinite(segment.start))
    .sort((a, b) => a.start - b.start);
  return sorted.map((segment, index) => {
    const next = sorted[index + 1];
    const end = Math.max(segment.start, next ? Math.min(segment.end, next.start) : segment.end);
    return { start: segment.start, end, text: segment.text };
  });
}

const length = (words: readonly string[]) =>
  words.reduce((sum, word) => sum + word.length, 0) + Math.max(0, words.length - 1);

const endsClause = (word?: string) => /[.,!?;:]["')\]]?$/.test(word ?? "");

/**
 * The words cut into `pieces` groups of about the same length, preferring cuts after a comma or
 * a full stop, with no group over 84 characters unless it is one long word. Null when that
 * cannot be done in so few groups.
 */
export function groupWords(words: readonly string[], pieces: number): string[][] | null {
  const n = words.length;
  if (pieces <= 1) return length(words) <= MAX_CUE_CHARS || n <= 1 ? [[...words]] : null;
  if (pieces > n) return null;
  const target = length(words) / pieces;
  const clausePenalty = (0.25 * target) ** 2;
  // cost[k][i]: the best cost of the first i words in k groups; from[k][i]: where its last group starts.
  const cost = Array.from({ length: pieces + 1 }, () => new Array<number>(n + 1).fill(Infinity));
  const from = Array.from({ length: pieces + 1 }, () => new Array<number>(n + 1).fill(-1));
  const row0 = cost[0];
  if (row0) row0[0] = 0;
  for (let k = 1; k <= pieces; k++) {
    const row = cost[k] ?? [];
    const before = cost[k - 1] ?? [];
    const fromRow = from[k] ?? [];
    for (let i = k; i <= n; i++) {
      for (let j = k - 1; j < i; j++) {
        const base = before[j] ?? Infinity;
        if (base === Infinity) continue;
        const group = words.slice(j, i);
        const chars = length(group);
        if (chars > MAX_CUE_CHARS && group.length > 1) continue;
        const last = i === n;
        const value =
          base + (chars - target) ** 2 + (last || endsClause(words[i - 1]) ? 0 : clausePenalty);
        if (value < (row[i] ?? Infinity)) {
          row[i] = value;
          fromRow[i] = j;
        }
      }
    }
  }
  if ((cost[pieces]?.[n] ?? Infinity) === Infinity) return null;
  const groups: string[][] = [];
  let end = n;
  for (let k = pieces; k >= 1; k--) {
    const start = from[k]?.[end] ?? 0;
    groups.unshift(words.slice(start, end));
    end = start;
  }
  return groups;
}

/**
 * A subtitle's text in at most two lines of 42 characters, cut at the space that leaves the two
 * lines closest in length. Text that cannot fit, such as one very long word, stays as it is.
 */
export function wrapLines(text: string): string {
  const line = tidy(text);
  if (line.length <= CUE.maxLineChars) return line;
  let best = -1;
  let bestScore = Infinity;
  for (let i = line.indexOf(" "); i >= 0; i = line.indexOf(" ", i + 1)) {
    const left = i;
    const right = line.length - i - 1;
    const over = Math.max(0, left - CUE.maxLineChars) + Math.max(0, right - CUE.maxLineChars);
    const score = over * 1000 + Math.abs(left - right);
    if (score < bestScore) {
      bestScore = score;
      best = i;
    }
  }
  return best < 0 ? line : `${line.slice(0, best)}\n${line.slice(best + 1)}`;
}

/**
 * The subtitles of a file: each segment cut into lines of at most 84 characters and 7 seconds
 * (unless a single word is longer), with time shared out by the length of each line, then any
 * line under 1 second stretched up to 1 second, never into the next line nor past the end.
 */
export function buildCues(segments: readonly Segment[], durationSeconds: number): Cue[] {
  const cues: Cue[] = [];
  for (const segment of cleanSegments(segments)) {
    const words = segment.text.split(" ");
    const duration = segment.end - segment.start;
    let pieces = Math.max(
      Math.ceil(length(words) / MAX_CUE_CHARS),
      Math.ceil(duration / CUE.maxSeconds),
      1,
    );
    pieces = Math.min(pieces, words.length);
    let groups = groupWords(words, pieces);
    while (!groups && pieces < words.length) groups = groupWords(words, ++pieces);
    const parts = groups ?? words.map((word) => [word]);
    const total = parts.reduce((sum, part) => sum + length(part), 0) || 1;
    let at = segment.start;
    for (const [index, part] of parts.entries()) {
      const end = index === parts.length - 1 ? segment.end : at + (duration * length(part)) / total;
      cues.push({ start: at, end, text: wrapLines(part.join(" ")) });
      at = end;
    }
  }
  return cues.map((cue, index) => {
    const limit = Math.min(cues[index + 1]?.start ?? Infinity, durationSeconds);
    const end =
      cue.end - cue.start < CUE.minSeconds ? Math.min(cue.start + CUE.minSeconds, limit) : cue.end;
    return { start: cue.start, end: Math.max(end, cue.end), text: cue.text };
  });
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

/** The words only, as one paragraph. */
export function toText(cues: readonly Cue[]): string {
  const text = finalCues(cues)
    .map((cue) => cue.text.replaceAll("\n", " "))
    .join(" ");
  return text === "" ? "" : `${text}\n`;
}

export function toFormat(cues: readonly Cue[], format: Format): string {
  if (format === "srt") return toSrt(cues);
  if (format === "vtt") return toVtt(cues);
  return toText(cues);
}

export const FORMAT_TYPES: Record<Format, string> = {
  srt: "application/x-subrip",
  vtt: "text/vtt;charset=utf-8",
  txt: "text/plain;charset=utf-8",
};

/** `talk.mp4` becomes `talk.srt`, `talk.vtt` or `talk-transcript.txt`. */
export function outputName(name: string, format: Format): string {
  const base = name.replace(/\.[^.]+$/, "") || "subtitles";
  return safeFilename(format === "txt" ? `${base}-transcript.txt` : `${base}.${format}`);
}

/** Seconds as m:ss. */
export function formatSeconds(seconds: number): string {
  const whole = Math.round(seconds);
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
}

/** Seconds as m:ss.s, for a subtitle's times on the page. */
export function formatCueTime(seconds: number): string {
  const tenths = Math.max(0, Math.round(seconds * 10));
  const minutes = Math.floor(tenths / 600);
  const rest = tenths - minutes * 600;
  return `${minutes}:${String(Math.floor(rest / 10)).padStart(2, "0")}.${rest % 10}`;
}

export function formatSize(bytes: number): string {
  if (bytes >= 1024 * 1024 * 1024)
    return `${(bytes / (1024 * 1024 * 1024)).toFixed(1).replace(/\.0$/, "")} GB`;
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1).replace(/\.0$/, "")} MB`;
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${bytes} bytes`;
}
