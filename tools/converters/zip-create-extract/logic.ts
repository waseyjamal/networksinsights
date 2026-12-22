// Pure logic of "ZIP create and extract": the limits, a reader of a ZIP's central directory, the
// cleaning of the names inside it, the duplicate names, the checks against zip bombs and the CRC-32
// that proves a file came out whole, with no DOM, no network and no top-level statements
// (docs/tool-contract.md, "logic.ts: what pure means"). worker.ts reads the bytes and runs fflate.

import { safeFilename } from "@networksinsights/tool-sdk/download";
import {
  crc32,
  dataOffset,
  decodeName,
  locateDirectory as locate,
  readDirectory as read,
  TAIL_BYTES,
  type ZipDirectory,
  type ZipProblem,
  type ZipRecord,
} from "@networksinsights/tool-sdk/zip";

// The central-directory reader is shared with every tool that opens a ZIP (ADR 0087).
export { crc32, dataOffset, decodeName, TAIL_BYTES, type ZipDirectory, type ZipRecord };

/** The limits the manifest declares and the page enforces: one source for both. */
export const LIMITS = {
  /** 500 MB: the largest ZIP opened, and the most a new ZIP may hold before compression. */
  maxInputBytes: 500 * 1024 * 1024,
  /** 1,000 entries in a ZIP, folders included, and 1,000 files in a new ZIP. */
  maxFiles: 1000,
  /** 1 GB: the most all files of a ZIP may unpack to, by what the ZIP itself declares. */
  maxUnpackedBytes: 1024 * 1024 * 1024,
} as const;

/** How a new ZIP stores its files. */
export const METHODS = {
  deflate: { label: "Compressed (deflate)", level: 6 },
  store: { label: "Stored (no compression)", level: 0 },
} as const;
export type Method = keyof typeof METHODS;

/** Kept for the manifest's input schema: the choice a visitor makes. */
export interface Input {
  mode: "create" | "extract";
  method: Method;
}

export const MESSAGES = {
  notZip: "This file is not a ZIP file this tool can read.",
  tooLarge: (limit: string) => `This file is larger than ${limit}.`,
  tooMany: (count: number, limit: number) =>
    `This ZIP holds ${count.toLocaleString("en")} entries; the limit is ${limit.toLocaleString("en")}.`,
  tooBig: (declared: number, limit: string) =>
    `This ZIP says its files unpack to ${declared.toLocaleString("en")} bytes, more than the ${limit} this tool unpacks. It may be a zip bomb.`,
  encrypted:
    "This ZIP is protected with a password. This tool does not open encrypted ZIP files, so nothing was extracted.",
  zip64:
    "This ZIP uses the ZIP64 format for very large archives, which this tool does not read. Open it with the archive program on your computer.",
  multiDisk: "This ZIP is split across several files, which this tool does not read.",
  damaged: "This ZIP is damaged: its list of files does not match its contents.",
  bomb: (name: string) =>
    `${name} unpacks to more than the ZIP says, so it was stopped. The ZIP may be a zip bomb.`,
  badCrc: (name: string) =>
    `${name} did not come out whole: its checksum does not match. The ZIP may be damaged.`,
  unsupported: (method: string) => `It uses ${method} compression, which this tool cannot unpack.`,
  link: "It is a link to another file, which this tool does not follow.",
  createTooMany: (limit: number) => `A new ZIP may hold up to ${limit.toLocaleString("en")} files.`,
  createTooLarge: (limit: string) => `The files together are larger than ${limit}.`,
  failed: "The browser could not finish the ZIP file.",
} as const;

const PROBLEM_MESSAGES: Record<"notZip" | "zip64" | "multiDisk" | "damaged", string> = {
  notZip: MESSAGES.notZip,
  zip64: MESSAGES.zip64,
  multiDisk: MESSAGES.multiDisk,
  damaged: MESSAGES.damaged,
};
const messageOf = (problem: ZipProblem) =>
  PROBLEM_MESSAGES[problem as keyof typeof PROBLEM_MESSAGES] ?? MESSAGES.damaged;

export type Located = { ok: true; directory: ZipDirectory } | { ok: false; message: string };

/** Where the central directory is, from the last bytes of the ZIP; see the SDK's reader. */
export function locateDirectory(tail: Uint8Array, fileSize: number): Located {
  const found = locate(tail, fileSize);
  return found.ok ? found : { ok: false, message: messageOf(found.problem) };
}

export type Parsed = { ok: true; records: ZipRecord[] } | { ok: false; message: string };

/** Every record of a central directory; any record that does not fit is damage. */
export function readDirectory(bytes: Uint8Array, expected: number): Parsed {
  const parsed = read(bytes, expected);
  return parsed.ok ? parsed : { ok: false, message: messageOf(parsed.problem) };
}

/**
 * A name made safe to show and save: backslashes become slashes, a drive letter and leading
 * slashes go, "." and ".." folders go (no file can climb out of its folder), and control
 * characters are dropped. Returns the cleaned path and whether anything changed.
 */
export function cleanPath(name: string): { path: string; changed: boolean } {
  const parts = name
    .replaceAll("\\", "/")
    .replace(/^[a-zA-Z]:/, "")
    .split("/")
    .map((part) =>
      [...part].filter((char) => char.charCodeAt(0) >= 32 && char.charCodeAt(0) !== 127).join(""),
    )
    .filter((part) => part !== "" && part !== "." && part !== "..");
  const path = parts.join("/");
  return { path, changed: path !== name.replace(/\/$/, "") };
}

/** "notes.txt" taken → "notes (2).txt", then "notes (3).txt". */
export function uniqueName(name: string, taken: Set<string>): string {
  const key = (value: string) => value.toLowerCase();
  if (!taken.has(key(name))) {
    taken.add(key(name));
    return name;
  }
  const dot = name.lastIndexOf(".");
  const stem = dot > 0 ? name.slice(0, dot) : name;
  const extension = dot > 0 ? name.slice(dot) : "";
  for (let n = 2; ; n++) {
    const candidate = `${stem} (${n})${extension}`;
    if (!taken.has(key(candidate))) {
      taken.add(key(candidate));
      return candidate;
    }
  }
}

const METHOD_NAMES: Record<number, string> = {
  1: "Shrink",
  6: "Implode",
  9: "Deflate64",
  12: "BZIP2",
  14: "LZMA",
  93: "Zstandard",
  95: "XZ",
  98: "PPMd",
};

/** One file of a ZIP as the page lists it. */
export interface ZipFile {
  index: number;
  /** The cleaned path inside the ZIP, shown to the visitor. */
  path: string;
  /** The name it is saved as: the last part of the path, made unique within this ZIP. */
  saveAs: string;
  /** The path was changed to make it safe. */
  cleaned: boolean;
  size: number;
  compressedSize: number;
  method: number;
  crc32: number;
  localHeaderOffset: number;
  /** Why it cannot be extracted, when it cannot. */
  problem?: string;
}

export type Plan =
  | { ok: true; files: ZipFile[]; folders: number; unpackedBytes: number }
  | { ok: false; message: string };

/**
 * The files of a ZIP and what the tool will do with each, or why it refuses the whole ZIP: too
 * many entries, more declared bytes than the limit, or any encrypted entry. Folders are counted
 * but not listed.
 */
export function planExtract(records: readonly ZipRecord[]): Plan {
  if (records.length > LIMITS.maxFiles)
    return { ok: false, message: MESSAGES.tooMany(records.length, LIMITS.maxFiles) };
  if (records.some((record) => (record.flags & 1) !== 0 || record.method === 99))
    return { ok: false, message: MESSAGES.encrypted };
  const unpackedBytes = records.reduce((sum, record) => sum + record.uncompressedSize, 0);
  if (unpackedBytes > LIMITS.maxUnpackedBytes)
    return {
      ok: false,
      message: MESSAGES.tooBig(unpackedBytes, formatSize(LIMITS.maxUnpackedBytes)),
    };
  const taken = new Set<string>();
  const files: ZipFile[] = [];
  let folders = 0;
  records.forEach((record, index) => {
    const name = decodeName(record);
    if (name.endsWith("/") || name.endsWith("\\")) {
      folders++;
      return;
    }
    const { path, changed } = cleanPath(name);
    const last = path.split("/").pop() || `file-${index + 1}`;
    const isLink = record.madeOnUnix && (record.unixMode & 0xf000) === 0xa000;
    const problem: string | null = isLink
      ? MESSAGES.link
      : record.method === 0 || record.method === 8
        ? null
        : MESSAGES.unsupported(METHOD_NAMES[record.method] ?? `method ${record.method}`);
    files.push({
      index,
      path: path || last,
      saveAs: uniqueName(safeFilename(last), taken),
      cleaned: changed,
      size: record.uncompressedSize,
      compressedSize: record.compressedSize,
      method: record.method,
      crc32: record.crc32,
      localHeaderOffset: record.localHeaderOffset,
      ...(problem ? { problem } : {}),
    });
  });
  return { ok: true, files, folders, unpackedBytes };
}

/** The files a visitor chose for a new ZIP, with the name each gets inside it. */
export type CreatePlan =
  | { ok: true; files: Array<{ index: number; name: string }>; totalBytes: number }
  | { ok: false; message: string };

/** Names in a new ZIP are the file names, made safe, with (2), (3) added to repeats. */
export function planCreate(files: ReadonlyArray<{ name: string; size: number }>): CreatePlan {
  if (files.length > LIMITS.maxFiles)
    return { ok: false, message: MESSAGES.createTooMany(LIMITS.maxFiles) };
  const totalBytes = files.reduce((sum, file) => sum + file.size, 0);
  if (totalBytes > LIMITS.maxInputBytes)
    return { ok: false, message: MESSAGES.createTooLarge(formatSize(LIMITS.maxInputBytes)) };
  const taken = new Set<string>();
  return {
    ok: true,
    files: files.map((file, index) => ({
      index,
      name: uniqueName(safeFilename(file.name) || `file-${index + 1}`, taken),
    })),
    totalBytes,
  };
}

/** Whether a file looks like a ZIP, by type or extension. */
export function isZipFile(file: { name: string; type: string }): boolean {
  return /zip/i.test(file.type) || /\.zip$/i.test(file.name);
}

/** Bytes as the page shows them: "1 GB", "12.5 MB", "980 KB", "512 bytes". */
export function formatSize(bytes: number): string {
  const units = [
    ["GB", 1024 ** 3],
    ["MB", 1024 ** 2],
    ["KB", 1024],
  ] as const;
  for (const [unit, size] of units) {
    if (bytes >= size) {
      const value = bytes / size;
      const shown = Number.isInteger(value) ? String(value) : value.toFixed(1);
      return `${shown} ${unit}`;
    }
  }
  return `${bytes} ${bytes === 1 ? "byte" : "bytes"}`;
}

/** Jobs for the worker. A ZIP is listed once, then each file is extracted when asked for. */
export type Job =
  | { kind: "list"; file: Blob }
  | { kind: "extract"; file: Blob; entry: ZipFile }
  | { kind: "create"; files: Blob[]; names: string[]; modified: number[]; method: Method };

export type JobResult =
  | { kind: "list"; plan: Plan }
  | { kind: "extract"; blob: Blob }
  | { kind: "create"; blob: Blob };
