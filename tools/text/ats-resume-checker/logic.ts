// Pure logic of "ATS Resume Checker": the file rules, the limits, the messages and what the page and
// the worker say to each other. Reading a file is reading.ts, what a program may miss is findings.ts,
// and the words of a job advert are words.ts (ADR 0093).

import type { OfficeProblem } from "@networksinsights/tool-sdk/office";
import type { ArchiveLimits } from "@networksinsights/tool-sdk/zip";
import type { Reading } from "./reading";

export type { TextPiece } from "@networksinsights/tool-sdk/pdf-lines";
export {
  contactIn,
  type Finding,
  findingsOf,
  phoneIn,
  sectionOf,
  shownText,
  type Tone,
} from "./findings";
export { type DocxReading, type PdfPage, type Reading, readDocx, readPdf } from "./reading";
export { advertWords, type Match, matchWords, stemOf } from "./words";

export const LIMITS = {
  maxInputBytes: 20 * 1024 * 1024,
  maxFiles: 1,
  maxPages: 30,
  /** Characters of a pasted job advert. */
  maxAdvert: 50_000,
  /** Words picked from an advert. */
  maxWords: 40,
} as const;

/** What a Word file may hold before it is unpacked. */
export const ARCHIVE_LIMITS: ArchiveLimits = {
  maxEntries: 5000,
  maxUnpackedBytes: 200 * 1024 * 1024,
};

/** PDF.js's data files, served from this site (ADR 0057). Keep the version in step with pdfjs-dist. */
export const PDFJS_ASSETS = "/vendor/pdfjs/6.3.289/";

export interface Job {
  kind: "pdf" | "docx";
  file: Blob;
}

export type Result = Reading;

export const MESSAGES = {
  notAResume: "This file is not a PDF or a Word document (.docx).",
  oldDoc:
    "This is an older Word file (.doc). Open it in Word or LibreOffice and save it as .docx, then try again.",
  tooLarge: (limit: string) => `This file is larger than ${limit}.`,
  tooManyPages: (pages: number) =>
    `This PDF has ${pages} pages, and this tool reads up to ${LIMITS.maxPages}.`,
  protected:
    "This file is protected with a password, so hiring software cannot open it either. Remove the password, then try again.",
  damaged: "This file is damaged and could not be read.",
  tooBig: "This file holds more than a resume does, so it was not opened.",
} as const;

export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  const mb = bytes / (1024 * 1024);
  return `${mb >= 10 ? Math.round(mb) : mb.toFixed(1)} MB`;
}

export type Checked = { ok: true; kind: Job["kind"] } | { ok: false; error: string };

export function checkFile(file: { name: string; type: string; size: number }): Checked {
  if (/\.doc$/i.test(file.name) || file.type === "application/msword")
    return { ok: false, error: MESSAGES.oldDoc };
  const kind =
    file.type === "application/pdf" || /\.pdf$/i.test(file.name)
      ? "pdf"
      : /\.(?:docx|docm|dotx)$/i.test(file.name) ||
          file.type === "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
        ? "docx"
        : null;
  if (!kind) return { ok: false, error: MESSAGES.notAResume };
  if (file.size > LIMITS.maxInputBytes)
    return { ok: false, error: MESSAGES.tooLarge(formatSize(LIMITS.maxInputBytes)) };
  return { ok: true, kind };
}

/** The message for a Word file the SDK's checks refused. */
export function packageMessage(problem: OfficeProblem): string {
  switch (problem) {
    case "notZip":
      return MESSAGES.notAResume;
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

/** The words typed or picked, one per line, each once. */
export function wordList(text: string): string[] {
  const seen = new Set<string>();
  return text
    .split("\n")
    .map((line) => line.trim().replace(/\s+/g, " "))
    .filter((word) => {
      const key = word.toLowerCase();
      if (word === "" || seen.has(key)) return false;
      seen.add(key);
      return true;
    });
}

/** "My CV.pdf" becomes "My CV-text.txt". */
export const textName = (name: string) => `${name.replace(/\.[^.]*$/, "") || "resume"}-text.txt`;
