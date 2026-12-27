// Opening an Office file (.docx, .xlsx) safely (ADR 0064, ADR 0087, ADR 0090). The file is a ZIP: its
// index is read and checked first, then a part is inflated only when a tool asks for it, stopped the
// moment it passes the size it declares, and compared with its checksum. The inflater is fflate's
// `Inflate`, handed in by the tool's worker.ts, so this file imports no library. Pure: no DOM, no
// Node, no network. Problems come back as codes; each tool words its own messages.

import {
  type ArchiveLimits,
  checkArchive,
  crc32,
  dataOffset,
  decodeName,
  locateDirectory,
  readDirectory,
  TAIL_BYTES,
  type ZipProblem,
  type ZipRecord,
} from "./zip";

/** A web API every runtime has (purity.ts allows it); the SDK compiles against plain ES. */
declare const TextDecoder: new (label: "utf-8") => { decode(bytes: Uint8Array): string };

/** fflate's streaming inflater, as this file uses it. */
export type InflateClass = new (
  onData: (chunk: Uint8Array) => void,
) => { push(chunk: Uint8Array, final?: boolean): void };

/** Why a package or a part of it was refused. `protected` is an OLE file: old, or with a password. */
export type OfficeProblem = ZipProblem | "protected" | "bomb";

/** Thrown while a package is read; the tool's worker turns it into its own message. */
export class OfficeError extends Error {
  readonly problem: OfficeProblem;
  readonly entries: number;
  constructor(problem: OfficeProblem, entries = 0) {
    super(problem);
    this.name = "OfficeError";
    this.problem = problem;
    this.entries = entries;
  }
}

/**
 * What the first bytes say the file is: a ZIP package, as every .docx and .xlsx is; an OLE compound
 * file, which is an old .doc or .xls or a password-protected package; or something else.
 */
export function sniffOffice(head: Uint8Array): "zip" | "ole" | "other" {
  if (
    head[0] === 0x50 &&
    head[1] === 0x4b &&
    (head[2] === 3 || head[2] === 5) &&
    (head[3] === 4 || head[3] === 6)
  )
    return "zip";
  const ole = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];
  if (ole.every((byte, index) => head[index] === byte)) return "ole";
  return "other";
}

/** One part, unpacked; stops at once past its declared size (a zip bomb lies). */
export function unpackEntry(
  bytes: Uint8Array,
  record: ZipRecord,
  inflate: InflateClass,
): Uint8Array {
  const at = record.localHeaderOffset;
  const start = dataOffset(bytes.subarray(at, at + 30), at);
  const end = start === null ? 0 : start + record.compressedSize;
  if (start === null || end > bytes.length) throw new OfficeError("damaged");
  const data = bytes.subarray(start, end);
  let out: Uint8Array;
  if (record.method === 0) {
    if (record.compressedSize !== record.uncompressedSize) throw new OfficeError("bomb");
    // A copy: pdf-lib reads a JPEG from the start of its buffer, not from where a part of one begins.
    out = data.slice();
  } else if (record.method === 8) {
    out = new Uint8Array(record.uncompressedSize);
    let produced = 0;
    const inflater = new inflate((chunk) => {
      if (produced + chunk.length > record.uncompressedSize) throw new OfficeError("bomb");
      out.set(chunk, produced);
      produced += chunk.length;
    });
    try {
      if (data.length === 0) inflater.push(data, true);
      for (let from = 0; from < data.length; from += 65_536) {
        const to = Math.min(data.length, from + 65_536);
        inflater.push(data.subarray(from, to), to === data.length);
      }
    } catch (caught) {
      if (caught instanceof OfficeError) throw caught;
      throw new OfficeError("damaged");
    }
    if (produced !== record.uncompressedSize) throw new OfficeError("damaged");
  } else {
    throw new OfficeError("damaged");
  }
  if (crc32(out) !== record.crc32) throw new OfficeError("damaged");
  return out;
}

/** An opened package: its parts by path, each unpacked on request. */
export interface OfficePackage {
  names: readonly string[];
  /** The bytes of a part, or null when there is none of that name. */
  bytes(path: string): Uint8Array | null;
  /** An XML part or its relationships as text, or null: never any other kind of part. */
  text(path: string): string | null;
}

/** The parts read as text: XML parts and their relationships, never anything else. */
export function isTextPart(name: string): boolean {
  return /\.(xml|rels|vml)$/i.test(name) && !name.includes("..") && name.length < 300;
}

/** Checks a package's index (no encryption, no more parts or bytes than allowed) and opens it. */
export function openOffice(
  file: Uint8Array,
  limits: ArchiveLimits,
  inflate: InflateClass,
): OfficePackage {
  const kind = sniffOffice(file.subarray(0, 8));
  if (kind === "ole") throw new OfficeError("protected");
  if (kind !== "zip") throw new OfficeError("notZip");
  const located = locateDirectory(
    file.subarray(Math.max(0, file.length - TAIL_BYTES)),
    file.length,
  );
  if (!located.ok) throw new OfficeError(located.problem);
  const { offset, size, entries } = located.directory;
  if (offset + size > file.length) throw new OfficeError("damaged");
  const parsed = readDirectory(file.subarray(offset, offset + size), entries);
  if (!parsed.ok) throw new OfficeError(parsed.problem);
  const checked = checkArchive(parsed.records, limits);
  if (!checked.ok) throw new OfficeError(checked.problem, checked.entries ?? 0);

  const byName = new Map<string, ZipRecord>();
  const lower = new Map<string, ZipRecord>();
  for (const record of parsed.records) {
    const name = decodeName(record).replace(/\\/g, "/").replace(/^\//, "");
    byName.set(name, record);
    lower.set(name.toLowerCase(), record);
  }
  const find = (path: string) => byName.get(path) ?? lower.get(path.toLowerCase()) ?? null;
  const bytes = (path: string) => {
    const record = find(path);
    return record ? unpackEntry(file, record, inflate) : null;
  };
  const decoder = new TextDecoder("utf-8");
  return {
    names: [...byName.keys()],
    bytes,
    text(path) {
      const part = isTextPart(path) ? bytes(path) : null;
      return part ? decoder.decode(part) : null;
    },
  };
}
