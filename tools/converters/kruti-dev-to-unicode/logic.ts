// Pure logic of "Kruti Dev to Unicode Converter": the file rules, the limits, the messages and what
// the page and the worker say to each other. The conversion itself is convert.ts over table.ts,
// English words in pasted text are english.ts, and Word files are document.ts (ADR 0093).

import type { OfficeProblem } from "@networksinsights/tool-sdk/office";
import type { ArchiveLimits } from "@networksinsights/tool-sdk/zip";
import { toKrutiDev, toUnicode } from "./convert";
import type { FontUse } from "./document";

export { toKrutiDev, toUnicode } from "./convert";
export { convertDocument, type FontUse, isKrutiName, scanFonts } from "./document";
export { splitEnglish } from "./english";

export const LIMITS = {
  /** Pasted text. */
  maxCharacters: 200_000,
  maxInputBytes: 50 * 1024 * 1024,
  maxFiles: 1,
} as const;

/** What a Word file may hold before it is unpacked, as in Word to PDF Converter. */
export const ARCHIVE_LIMITS: ArchiveLimits = {
  maxEntries: 10_000,
  maxUnpackedBytes: 300 * 1024 * 1024,
};

/** Unicode Hindi fonts the converted Word text can be set in. */
export const FONTS = ["Nirmala UI", "Mangal", "Kokila", "Noto Sans Devanagari"] as const;

export type Direction = "toUnicode" | "toKrutiDev";

export interface Input {
  text: string;
  direction: Direction;
  keepEnglish: boolean;
  hindiDigits: boolean;
}

export function run({ text, direction, keepEnglish, hindiDigits }: Input): string {
  return direction === "toKrutiDev"
    ? toKrutiDev(text)
    : toUnicode(text, { keepEnglish, hindiDigits });
}

/** What the page asks the worker: a long text converted, the fonts of a file, or the file converted. */
export type Job =
  | { kind: "text"; input: Input }
  | { kind: "scan"; file: Blob }
  | { kind: "convert"; file: Blob; fonts: string[]; font: string; hindiDigits: boolean };

export type JobResult =
  | { kind: "text"; text: string }
  | { kind: "scan"; fonts: FontUse[] }
  | { kind: "convert"; bytes: Uint8Array<ArrayBuffer>; characters: number; sample: string };

export const MESSAGES = {
  notDocx: "This file is not a Word document (.docx).",
  oldDoc:
    "This is an older Word file (.doc). Open it in Word or LibreOffice and save it as .docx, then try again.",
  protected:
    "This Word file is protected with a password, or it is an older .doc file. Remove the password, or save it as .docx, then try again.",
  tooLarge: (limit: string) => `This file is larger than ${limit}.`,
  damaged: "This Word file is damaged and could not be read.",
  tooBig: "This file holds more than a Word document does, so it was not opened.",
  failed: "This Word document could not be converted.",
} as const;

export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  const mb = bytes / (1024 * 1024);
  return `${mb >= 10 ? Math.round(mb) : mb.toFixed(1)} MB`;
}

export function checkFile(file: { name: string; type: string; size: number }): string | undefined {
  if (/\.doc$/i.test(file.name) || file.type === "application/msword") return MESSAGES.oldDoc;
  if (
    !/\.(docx|docm|dotx)$/i.test(file.name) &&
    file.type !== "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
  )
    return MESSAGES.notDocx;
  if (file.size > LIMITS.maxInputBytes) return MESSAGES.tooLarge(formatSize(LIMITS.maxInputBytes));
  return;
}

/** The message for a package the SDK's checks refused. */
export function packageMessage(problem: OfficeProblem): string {
  switch (problem) {
    case "notZip":
      return MESSAGES.notDocx;
    case "encrypted":
    case "protected":
      return MESSAGES.protected;
    case "bomb":
    case "tooMany":
    case "tooBig":
    case "zip64":
      return MESSAGES.tooBig;
    default:
      return MESSAGES.damaged;
  }
}

/** "letter.docx" becomes "letter-unicode.docx". */
export function outputName(name: string): string {
  const dot = name.lastIndexOf(".");
  const [stem, extension] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ".docx"];
  return `${stem}-unicode${extension}`;
}
