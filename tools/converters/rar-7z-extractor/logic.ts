// Pure logic of "RAR and 7Z Extractor" (ADR 0101): which files make up an archive, what 7-Zip is asked,
// what its listing and its errors mean, and the limits, with no DOM, no network and no top-level
// statements (docs/tool-contract.md). seven.ts runs 7-Zip; worker.ts reads the bytes.

import { cleanPath, uniqueName } from "@networksinsights/tool-sdk/archive-names";
import { safeFilename } from "@networksinsights/tool-sdk/download";
import { crc32 } from "@networksinsights/tool-sdk/zip";

/** Where 7-Zip's WebAssembly is served, unmodified. In step with `7z-wasm` in tools/package.json. */
export const SEVEN_ASSETS = "/vendor/7z-wasm/1.2.0/";

export const LIMITS = {
  /** 500 MB: all parts of the archive together. */
  maxInputBytes: 500 * 1024 * 1024,
  /** Parts of a split archive. */
  maxFiles: 200,
  /** Files and folders inside. */
  maxEntries: 10_000,
  /** 1 GB: the most that is unpacked at once, by what the archive says and by what really comes out. */
  maxUnpackedBytes: 1024 * 1024 * 1024,
  password: 200,
} as const;

export const MESSAGES = {
  notArchive: "This is not a RAR or 7Z file.",
  tooLarge: "These files are larger than 500 MB together.",
  tooManyParts: "An archive may have up to 200 parts.",
  tooMany: "This archive holds more than 10,000 files and folders, more than this page opens.",
  tooBig:
    "This would unpack to more than 1 GB, more than this page can hold. Save single files instead, or use an archive program on your computer.",
  bomb: "This archive unpacks to more than it says, so it was stopped. It may be made to fill up a computer.",
  noFirst:
    "The first part is missing. Choose all parts of the archive together: they end in .part1.rar, .part2.rar and so on, or in .7z.001, .7z.002.",
  missingPart: "A part of this archive is missing. Choose all of its parts together.",
  several: "Choose one archive at a time. Only the parts of a split archive go together.",
  password: "The names in this archive are locked too. Write its password to open it.",
  wrongPassword: "The password is not right for this archive.",
  wrongForFile: "The password is not right for this file.",
  damaged: "This archive is damaged and could not be read.",
  cut: "This archive is cut short, as after a download that stopped. Files may be missing from the list, and the last one is probably damaged.",
  damagedFile: "This file is damaged in the archive, so it was not saved.",
  unsupported: "It is packed with a method this tool cannot unpack.",
  memory: "This archive needs more memory to unpack than a web page may use.",
  notFound:
    "This file could not be taken out by its name. Save all files as a ZIP instead: it is in there.",
  nothing: "No file could be taken out of this archive.",
  link: "It is a link to another file, which this tool does not follow.",
} as const;

export type Format = "Rar" | "Rar5" | "7z";

/** What a file is by its first bytes; a name proves nothing. */
export function formatOf(head: Uint8Array): Format | null {
  const starts = (...bytes: number[]) => bytes.every((byte, index) => head[index] === byte);
  if (starts(0x52, 0x61, 0x72, 0x21, 0x1a, 0x07, 0x01, 0x00)) return "Rar5";
  if (starts(0x52, 0x61, 0x72, 0x21, 0x1a, 0x07, 0x00)) return "Rar";
  if (starts(0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c)) return "7z";
  return null;
}

/** Bytes at the start of a 7Z that say where its list of files is. */
export const SEVEN_HEAD = 32;

/** Where the list of files of a 7Z is, or null when the start does not say. */
export function sevenIndex(head: Uint8Array): { from: number; to: number; crc: number } | null {
  if (head.length < SEVEN_HEAD) return null;
  const view = new DataView(head.buffer, head.byteOffset, head.byteLength);
  const from = SEVEN_HEAD + Number(view.getBigUint64(12, true));
  const size = Number(view.getBigUint64(20, true));
  // A packed or locked list is described in a few dozen bytes.
  return size > 0 && size <= 65_536
    ? { from, to: from + size, crc: view.getUint32(28, true) }
    : null;
}

/**
 * Whether the list of files of a 7Z is locked: it is whole, packed, and names AES (06 F1 07 01) among its
 * methods. 7-Zip breaks off without a word when the password for it is wrong.
 */
export function isLockedIndex(bytes: Uint8Array, crc: number): boolean {
  if (bytes[0] !== 0x17 || crc32(bytes) !== crc) return false;
  return bytes.some(
    (byte, at) =>
      byte === 0x06 && bytes[at + 1] === 0xf1 && bytes[at + 2] === 0x07 && bytes[at + 3] === 0x01,
  );
}

/** The number of a part, from its name: .part3.rar, .r01 (the third, after .rar and .r00), .7z.003. */
export function partOf(name: string): { base: string; number: number; joined: boolean } | null {
  const rar = /^(.*)\.part(\d{1,5})\.rar$/i.exec(name);
  if (rar) return { base: rar[1] ?? "", number: Number(rar[2]), joined: false };
  const old = /^(.*)\.([r-z])(\d{2})$/i.exec(name);
  if (old) {
    const letter = (old[2] ?? "r").toLowerCase().charCodeAt(0) - 114;
    return { base: old[1] ?? "", number: letter * 100 + Number(old[3]) + 2, joined: false };
  }
  const seven = /^(.*\.7z)\.(\d{3,5})$/i.exec(name);
  if (seven) return { base: seven[1] ?? "", number: Number(seven[2]), joined: true };
  return null;
}

export type Chosen =
  | {
      ok: true;
      /** The files by their place in the choice, the first part first. */
      order: number[];
      /** The parts are pieces of one file, to be put one after another. */
      joined: boolean;
      /** The name to show, and to name a ZIP after. */
      name: string;
    }
  | { ok: false; message: string };

/** The files a visitor chose, as the parts of one archive. */
export function arrange(files: readonly { name: string; size: number }[]): Chosen {
  const no = (message: string): Chosen => ({ ok: false, message });
  if (files.length > LIMITS.maxFiles) return no(MESSAGES.tooManyParts);
  if (files.reduce((sum, file) => sum + file.size, 0) > LIMITS.maxInputBytes)
    return no(MESSAGES.tooLarge);
  const [only] = files;
  if (!only) return no(MESSAGES.notArchive);
  const parts = files.map(({ name }, index) => {
    const part = partOf(name);
    if (part) return { index, ...part };
    // The first part of an old split archive is a plain .rar.
    return { index, base: name.replace(/\.rar$/i, ""), number: 1, joined: false };
  });
  const [first, ...others] = parts.sort((a, b) => a.number - b.number);
  if (!first) return no(MESSAGES.notArchive);
  if (others.some((part) => part.base.toLowerCase() !== first.base.toLowerCase()))
    return no(MESSAGES.several);
  if (new Set(parts.map((part) => part.number)).size !== parts.length) return no(MESSAGES.several);
  if (first.number !== 1) return no(MESSAGES.noFirst);
  if (parts.some((part, index) => part.number !== index + 1)) return no(MESSAGES.missingPart);
  return {
    ok: true,
    order: parts.map((part) => part.index),
    joined: first.joined,
    name: files[first.index]?.name ?? only.name,
  };
}

/** The name of the ZIP: the archive's own, without its ending. */
export const zipName = (name: string): string =>
  `${name.replace(/\.(?:part\d+\.rar|7z\.\d+|rar|7z)$/i, "") || "files"}.zip`;

/** A name for a part inside 7-Zip's own file system: nothing in it can mean a pattern or a folder. */
export const inside = (name: string): string => name.replace(/[*?/\\]/g, "_");

const PASSWORD_NONE = "none";

export interface Ask {
  format: Format;
  /** The first part, in 7-Zip's own file system. */
  archive: string;
  password: string;
}

// -spd: * and ? in a name are letters, not patterns. After "--" a name never means a switch or a list.
// A password is always given: without one 7-Zip would stop and ask.
const switches = ({ format, password }: Ask) => [
  "-spd",
  "-sccUTF-8",
  "-bd",
  "-y",
  `-t${format}`,
  `-p${password || PASSWORD_NONE}`,
];
export const listArguments = (ask: Ask): string[] => [
  "l",
  "-slt",
  ...switches(ask),
  "--",
  ask.archive,
];
/** One file without its folders, or everything with them. A name used twice gets a number. */
export const extractArguments = (ask: Ask, path?: string): string[] => [
  path ? "e" : "x",
  ...switches(ask),
  "-aou",
  "-o/out",
  "--",
  ask.archive,
  ...(path ? [path] : []),
];

export interface Entry {
  index: number;
  /** As 7-Zip knows it. */
  path: string;
  /** Made safe, as the page shows it. */
  shown: string;
  /** The name it is saved as. */
  saveAs: string;
  /** Null when the archive does not say. */
  size: number | null;
  locked: boolean;
  link: boolean;
  /** Which of the files with this very path it is, from 0. */
  turn: number;
}

export interface Listing {
  files: Entry[];
  folders: number;
  /** What the archive says all of it unpacks to. */
  bytes: number;
  /** Some files need a password. */
  locked: boolean;
  /** The archive ends too early: what is listed may not be all of it. */
  cut: boolean;
}

/** The complaints about an archive it could still open, which 7-Zip prints above the list of files. */
export function listErrors(lines: readonly string[]): string[] {
  const head = lines.slice(0, Math.max(lines.indexOf("----------"), 0));
  const from = head.indexOf("ERRORS:");
  const rest = from === -1 ? [] : head.slice(from + 1);
  const to = rest.findIndex((line) => line.includes(" = "));
  return [
    ...rest.slice(0, to === -1 ? rest.length : to),
    ...head.filter((line) => line.startsWith("ERROR = ")),
  ].filter((line) => line !== "");
}

/** The files in what 7-Zip printed for `l -slt`: blocks of "Name = value" after a line of dashes. */
export function readListing(lines: readonly string[]): Listing | null {
  const from = lines.indexOf("----------");
  if (from === -1) return null;
  const records: Map<string, string>[] = [];
  let record = new Map<string, string>();
  for (const line of [...lines.slice(from + 1), ""]) {
    if (line === "") {
      if (record.has("Path")) records.push(record);
      record = new Map();
      continue;
    }
    const at = line.indexOf(" =");
    const name = line.slice(0, at);
    if (at > 0 && !record.has(name)) record.set(name, line.slice(at + 3));
  }
  const taken = new Set<string>();
  const turns = new Map<string, number>();
  const files: Entry[] = [];
  let folders = 0;
  for (const one of records) {
    const path = one.get("Path") ?? "";
    const attributes = one.get("Attributes") ?? "";
    if (one.get("Folder") === "+" || /^D/.test(attributes)) {
      folders += 1;
      continue;
    }
    const shown = cleanPath(path).path || `file-${files.length + 1}`;
    const size = one.get("Size") ?? "";
    const turn = turns.get(path) ?? 0;
    turns.set(path, turn + 1);
    files.push({
      index: files.length,
      path,
      shown,
      saveAs: uniqueName(safeFilename(shown.split("/").pop() ?? shown), taken),
      size: /^\d+$/.test(size) ? Number(size) : null,
      locked: one.get("Encrypted") === "+",
      link:
        / l[r-][w-]/.test(` ${attributes}`) ||
        ["Symbolic Link", "Hard Link", "Copy Link"].some((name) => (one.get(name) ?? "") !== ""),
      turn,
    });
  }
  return {
    files,
    folders,
    bytes: files.reduce((sum, file) => sum + (file.size ?? 0), 0),
    locked: files.some((file) => file.locked),
    cut: listErrors(lines).some((line) => /unexpected end/i.test(line)),
  };
}

/** Why a listing is refused before anything is unpacked, or null. */
export const listingProblem = ({ files, folders }: Listing): string | null =>
  files.length + folders > LIMITS.maxEntries ? MESSAGES.tooMany : null;

export interface Trouble {
  message: string;
  /** The file it is about, as 7-Zip knows it; null when it is about the archive. */
  path: string | null;
}

/** What 7-Zip's error lines mean, in words for the visitor. */
export function readTroubles(lines: readonly string[], single = false): Trouble[] {
  return lines.flatMap((line, index): Trouble[] => {
    // The heading over a complaint about the archive, which says nothing more when it is only cut short.
    if (line === "ERRORS:" && /^unexpected end of archive/i.test(lines[index + 1] ?? "")) return [];
    // Links are left out in any case, and the page counts them from the list.
    if (/^ERROR: (?:Cannot (?:create|set) [^:]*(?:link|attribute)|Dangerous link)/i.test(line))
      return [];
    if (/^unexpected end of archive/i.test(line)) return [{ message: MESSAGES.cut, path: null }];
    if (/encrypted archive/i.test(line)) return [{ message: MESSAGES.wrongPassword, path: null }];
    // About the archive: "ERROR: /in/name : reason". About a file: "ERROR: reason : name", and a name may
    // hold " : " itself, so the reason ends at the first one.
    const about = line.startsWith("ERROR: /in/") ? null : /^ERROR: (.+?) : (.*)$/.exec(line);
    const path = about?.[2] ?? null;
    const reason = about?.[1] ?? line;
    if (/missing volume/i.test(line)) return [{ message: MESSAGES.missingPart, path: null }];
    if (/can(?:'|no)t allocate|not enough memory|memory/i.test(reason))
      return [{ message: MESSAGES.memory, path }];
    if (/wrong password/i.test(reason))
      return [
        { message: path !== null || single ? MESSAGES.wrongForFile : MESSAGES.wrongPassword, path },
      ];
    if (/unsupported method/i.test(reason)) return [{ message: MESSAGES.unsupported, path }];
    if (/^ERROR|error|unexpected end|is not archive|can(?:'|no)t open/i.test(line))
      return [{ message: path === null ? MESSAGES.damaged : MESSAGES.damagedFile, path }];
    return [];
  });
}

/** Whether a file that came out is one 7-Zip complained about, also as the second of its name. */
export function isTroubled(out: string, troubles: readonly Trouble[]): boolean {
  return troubles.some(({ path }) => {
    if (path === null) return false;
    const clean = cleanPath(path).path;
    if (out === clean) return true;
    const dot = clean.lastIndexOf(".");
    const cut = dot > clean.lastIndexOf("/") + 1 ? dot : clean.length;
    const [stem, ending] = [clean.slice(0, cut), clean.slice(cut)];
    return (
      out.startsWith(`${stem}_`) &&
      out.endsWith(ending) &&
      /^\d+$/.test(out.slice(stem.length + 1, out.length - ending.length))
    );
  });
}

/** Kept for the manifest's input schema: what a visitor gives with the files. */
export interface Input {
  password: string;
}

export interface Archive {
  files: File[];
  joined: boolean;
  password: string;
}

export type Job = { archive: Archive } & (
  | { kind: "list" }
  | { kind: "one"; entry: Pick<Entry, "path" | "turn" | "locked"> }
  | { kind: "all"; bytes: number; locked: boolean }
);

export type JobResult =
  | { kind: "list"; listing: Listing }
  /** The names are locked: ask for the password. */
  | { kind: "locked"; tried: boolean }
  | { kind: "one"; blob: Blob }
  | {
      kind: "all";
      blob: Blob;
      saved: number;
      /** What could not be taken out, by name. */
      left: Trouble[];
    };
