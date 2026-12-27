// Pure logic of "WhatsApp Chat to PDF": the file rules, the limits, the messages and what the page and
// the worker say to each other. Reading the export is chat.ts, emoji are emoji.ts and the pages are
// layout.ts (ADR 0093).

import type { ArchiveLimits, ZipProblem } from "@networksinsights/tool-sdk/zip";
import type { DateOrder } from "./chat";
import type { Paper } from "./layout";

export {
  between,
  type Chat,
  chatFiles,
  chatName,
  type DateOrder,
  dayOf,
  fileKind,
  findOrder,
  type Message,
  peopleOf,
  readChat,
  readHead,
  written,
} from "./chat";
export { emojiSet, withEmoji } from "./emoji";
export {
  dayName,
  emojiPath,
  type LaidChat,
  layOutChat,
  missingScripts,
  PAPERS,
  type Paper,
  photoPath,
} from "./layout";

export const LIMITS = {
  /** A ZIP is read piece by piece, so a big one with videos costs little. */
  maxInputBytes: 500 * 1024 * 1024,
  maxFiles: 1,
  /** The chat's text, about 400,000 messages. */
  maxTextBytes: 30 * 1024 * 1024,
  maxPhotoBytes: 40 * 1024 * 1024,
  /** Photos in one PDF. */
  maxPhotos: 500,
  maxPages: 2000,
  /** Messages looked at for the preview: more than a page holds. */
  previewMessages: 60,
} as const;

/** What the ZIP may hold. Only the text and the photos shown are ever unpacked. */
export const ARCHIVE_LIMITS: ArchiveLimits = {
  maxEntries: 50_000,
  maxUnpackedBytes: 4 * 1024 * 1024 * 1024,
};

export interface Options {
  title: string;
  /** Days, both included, as "2026-03-05"; "" for no limit. */
  from: string;
  to: string;
  me: string;
  paper: Paper;
  photos: boolean;
  /** The visitor's choice; undefined lets the dates decide. */
  order: DateOrder | undefined;
}

export type Job =
  | { kind: "open"; file: File; order: DateOrder | undefined }
  | { kind: "preview"; file: File; options: Options }
  | { kind: "pdf"; file: File; options: Options };

export interface Facts {
  name: string;
  messages: number;
  people: Array<{ name: string; messages: number }>;
  first: string;
  last: string;
  /** Photos and stickers of the chat that are in the ZIP. */
  photos: number;
  order: DateOrder;
  certain: boolean;
}

export type JobResult =
  | ({ kind: "open" } & Facts)
  | {
      kind: "preview";
      picture: Blob | null;
      messages: number;
      photos: number;
      /** Characters that cannot be drawn, by script. */
      missing: Record<string, number>;
    }
  | {
      kind: "pdf";
      bytes: Uint8Array<ArrayBuffer>;
      pages: number;
      messages: number;
      photos: number;
    };

export const MESSAGES = {
  notAnExport:
    "This is not an exported chat. In WhatsApp, open the chat, choose Export chat, and use the .txt or .zip file you get.",
  noMessages:
    "No messages were found in this file. Use the .txt or .zip file that WhatsApp's Export chat makes, unchanged.",
  noText: "This ZIP holds no exported chat: there is no .txt file in it.",
  tooLarge: (limit: string) => `This file is larger than ${limit}.`,
  tooLongText: "The text of this chat is too long to read here.",
  encrypted: "This ZIP is protected with a password. Unpack it first, then choose the .txt file.",
  zip: "This ZIP file could not be read. Export the chat again, or unpack it and choose the .txt file.",
  noneInRange: "There are no messages between these days.",
  tooManyPhotos: (photos: number) =>
    `These days hold ${photos.toLocaleString("en")} photos, and one PDF takes up to ${LIMITS.maxPhotos}. Choose fewer days, or leave the photos out.`,
  tooManyPages: `This would be more than ${LIMITS.maxPages.toLocaleString("en")} pages. Choose fewer days and make a PDF for each part.`,
  failed: "The PDF could not be made from this chat.",
} as const;

export function zipMessage(problem: ZipProblem): string {
  return problem === "encrypted"
    ? MESSAGES.encrypted
    : problem === "notZip"
      ? MESSAGES.notAnExport
      : MESSAGES.zip;
}

export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  const mb = bytes / (1024 * 1024);
  return `${mb >= 10 ? Math.round(mb) : mb.toFixed(1)} MB`;
}

export const isZip = (file: { name: string }) => /\.zip$/i.test(file.name);

export function checkFile(file: { name: string; size: number }): string | undefined {
  if (!/\.(?:txt|zip)$/i.test(file.name)) return MESSAGES.notAnExport;
  const most = isZip(file) ? LIMITS.maxInputBytes : LIMITS.maxTextBytes;
  if (file.size > most) return MESSAGES.tooLarge(formatSize(most));
  return;
}

/** The scripts that cannot be drawn, as a list a sentence can hold: "Tamil and Bengali". */
export function scriptList(missing: Readonly<Record<string, number>>): string {
  const names = Object.keys(missing).sort((a, b) => (missing[b] ?? 0) - (missing[a] ?? 0));
  const last = names.pop();
  return names.length > 0 ? `${names.join(", ")} and ${last}` : (last ?? "");
}

/** The PDF's name, without what a file name cannot hold. */
export function outputName(title: string): string {
  const safe = title
    .replace(/[\\/:*?"<>|\p{Cc}\p{Cf}]/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80)
    .trim();
  return `${safe || "WhatsApp chat"}.pdf`;
}
