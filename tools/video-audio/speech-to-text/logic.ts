// Pure logic of "Speech to Text": the file and length rules, the prompt and the messages, with no
// DOM, no network and no top-level statements (docs/tool-contract.md). Whisper itself (the model
// files and their hashes, the sound turned into 16 kHz mono windows, the log-mel features and the
// tokens) is shared with Auto Subtitle Generator in @networksinsights/tool-sdk/whisper, re-exported
// here. worker.ts decodes the recording with Mediabunny (ADR 0061) and runs Whisper tiny with ONNX
// Runtime Web (ADR 0066); the decoder is served in two parts because no file may pass 25 MiB
// (ADR 0068).

import { safeFilename } from "@networksinsights/tool-sdk/download";
import { TOKENS } from "@networksinsights/tool-sdk/whisper";

export const LIMITS = {
  /** 100 MB per file: our own choice, far above three minutes of any format this tool reads. */
  maxInputBytes: 100 * 1024 * 1024,
  /** Three minutes of sound: six windows, our own choice (ADR 0068). */
  maxSeconds: 180,
} as const;

export {
  byteDecoder,
  DECODER_SHAPE,
  decodeTokens,
  ENGINE,
  isOutOfMemory,
  isSilent,
  joinParts,
  logMel,
  MAX_TOKENS,
  MEL,
  type MelContext,
  MIN_TAIL_SAMPLES,
  MODEL,
  type ModelFile,
  matches,
  melContext,
  melFilters,
  modelBytes,
  modelFiles,
  pickToken,
  resample,
  SAMPLE_RATE,
  SILENCE_PEAK,
  splitPoints,
  TOKENS,
  toHex,
  tokenTable,
  toMono,
  utf8,
  WINDOW_SAMPLES,
  WINDOW_SECONDS,
  type Window,
  windows,
} from "@networksinsights/tool-sdk/whisper";

/** The prompt of every window: English, transcribe, no timestamps. */
export const PROMPT = [
  TOKENS.startOfTranscript,
  TOKENS.english,
  TOKENS.transcribe,
  TOKENS.noTimestamps,
] as const;

/** Kept for the manifest's input schema: the visitor makes no choice but the recording. */
export type Input = Record<string, never>;

export interface Probe {
  durationSeconds: number;
}

export type Job =
  | { kind: "status" }
  | { kind: "probe"; file: Blob }
  | { kind: "transcribe"; file: Blob };

export type JobResult =
  | { kind: "status"; loaded: boolean }
  | { kind: "probe"; probe: Probe }
  | { kind: "transcribe"; text: string; windows: number; durationSeconds: number };

export const MESSAGES = {
  notAudio:
    "This file is not a recording this tool reads. Choose a WAV, MP3, M4A, OGG or WebM file.",
  tooLarge: (limit: string) => `This file is larger than ${limit}.`,
  tooLong: (seconds: number) =>
    `This recording is ${formatSeconds(seconds)} long. The limit is 3 minutes: cut it into shorter parts first.`,
  noAudio: "This file has no sound track.",
  unreadable:
    "This file could not be read. It may be damaged, or use a format this tool cannot open.",
  cannotDecode:
    "Your browser cannot decode this recording. Try a WAV file, or a recent Chrome or Edge on a computer.",
  modelFailed:
    "The model could not be downloaded, or a file did not match its checksum. Nothing was kept. Check your connection, then try again.",
  outOfMemory:
    "This device ran out of memory while running the model. Close other tabs and try again, or use a computer.",
  silent: "No speech was found in this recording.",
  failed: "The recording could not be transcribed.",
} as const;

const MEDIA_TYPES = new Set([
  "audio/wav",
  "audio/x-wav",
  "audio/wave",
  "audio/vnd.wave",
  "audio/mpeg",
  "audio/mp3",
  "audio/ogg",
  "audio/opus",
  "audio/mp4",
  "audio/x-m4a",
  "audio/webm",
]);

/** Null when the file can be tried, or why not. */
export function checkFile(file: { name: string; type: string; size: number }): string | null {
  const known =
    MEDIA_TYPES.has(file.type.toLowerCase()) ||
    ((file.type === "" || file.type === "application/octet-stream") &&
      /\.(wav|wave|mp3|ogg|oga|opus|m4a|weba|webm)$/i.test(file.name));
  if (!known) return MESSAGES.notAudio;
  if (file.size > LIMITS.maxInputBytes) return MESSAGES.tooLarge(formatSize(LIMITS.maxInputBytes));
  return null;
}

/** Null when the recording fits in three minutes (exactly three is fine), or the message. */
export function checkDuration(seconds: number): string | null {
  if (!Number.isFinite(seconds) || seconds <= 0) return MESSAGES.unreadable;
  if (Math.round(seconds * 1000) > LIMITS.maxSeconds * 1000) return MESSAGES.tooLong(seconds);
  return null;
}

/** The windows' texts as one, with a space at each join. */
export function joinTexts(texts: readonly string[]): string {
  return texts
    .map((text) => text.trim())
    .filter((text) => text !== "")
    .join(" ");
}

export function outputName(name: string): string {
  const base = name.replace(/\.[^.]+$/, "") || "recording";
  return safeFilename(`${base}-transcript.txt`);
}

/** Seconds as m:ss. */
export function formatSeconds(seconds: number): string {
  const whole = Math.round(seconds);
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
}

export function formatSize(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1).replace(/\.0$/, "")} MB`;
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${bytes} bytes`;
}
