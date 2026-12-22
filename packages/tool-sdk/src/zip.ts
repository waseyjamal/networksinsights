// Reading a ZIP's central directory before anything is unpacked (ADR 0064, ADR 0087). A tool that
// opens a ZIP, or a format built on ZIP such as a .docx, reads its index here first and refuses
// encrypted, ZIP64, split and damaged archives, and any that would unpack to more than it allows,
// before fflate inflates a byte. Pure: no DOM, no Node, no network. Each check answers with a
// `ZipProblem` code, so every tool says it in its own words.

/** A web API every runtime has (purity.ts allows it); the SDK compiles against plain ES. */
declare const TextDecoder: new (
  label: "utf-8",
  options: { fatal: boolean },
) => { decode(bytes: Uint8Array): string };

/** Why an archive is refused. */
export type ZipProblem =
  | "notZip"
  | "zip64"
  | "multiDisk"
  | "damaged"
  | "encrypted"
  | "tooMany"
  | "tooBig";

/** One record of a ZIP's central directory, as stored. */
export interface ZipRecord {
  /** The name's bytes as stored, and whether the UTF-8 flag (bit 11) is set. */
  nameBytes: Uint8Array;
  utf8: boolean;
  /** The Info-ZIP Unicode Path field (0x7075), when present and current. */
  unicodeName: string | null;
  flags: number;
  method: number;
  crc32: number;
  compressedSize: number;
  uncompressedSize: number;
  localHeaderOffset: number;
  /** The upper 16 bits of the external attributes: the Unix mode when made on Unix. */
  unixMode: number;
  madeOnUnix: boolean;
}

/** Where the central directory is, from the end of central directory record. */
export interface ZipDirectory {
  entries: number;
  offset: number;
  size: number;
}

export type Located = { ok: true; directory: ZipDirectory } | { ok: false; problem: ZipProblem };

const EOCD = 0x06054b50;
const EOCD64_LOCATOR = 0x07064b50;
const CENTRAL = 0x02014b50;
const LOCAL = 0x04034b50;

/** How many bytes from the end of a ZIP hold its end record: 22, plus a comment of up to 65,535. */
export const TAIL_BYTES = 22 + 0xffff + 20;

function u16(bytes: Uint8Array, at: number): number {
  return (bytes[at] ?? 0) | ((bytes[at + 1] ?? 0) << 8);
}

function u32(bytes: Uint8Array, at: number): number {
  return (u16(bytes, at) | (u16(bytes, at + 2) << 16)) >>> 0;
}

/**
 * Finds the end of central directory record in the last bytes of a ZIP (`tail`, which ends at the
 * end of the file of `fileSize` bytes) and says where the central directory is.
 */
export function locateDirectory(tail: Uint8Array, fileSize: number): Located {
  const tailStart = fileSize - tail.length;
  for (let at = tail.length - 22; at >= 0; at--) {
    if (u32(tail, at) !== EOCD) continue;
    const commentLength = u16(tail, at + 20);
    if (at + 22 + commentLength !== tail.length) continue;
    const disk = u16(tail, at + 4);
    const directoryDisk = u16(tail, at + 6);
    const onDisk = u16(tail, at + 8);
    const entries = u16(tail, at + 10);
    const size = u32(tail, at + 12);
    const offset = u32(tail, at + 16);
    if (
      (at >= 20 && u32(tail, at - 20) === EOCD64_LOCATOR) ||
      entries === 0xffff ||
      size === 0xffffffff ||
      offset === 0xffffffff
    )
      return { ok: false, problem: "zip64" };
    if (disk !== 0 || directoryDisk !== 0 || onDisk !== entries)
      return { ok: false, problem: "multiDisk" };
    if (offset + size > tailStart + at) return { ok: false, problem: "damaged" };
    return { ok: true, directory: { entries, offset, size } };
  }
  return { ok: false, problem: "notZip" };
}

export type Parsed = { ok: true; records: ZipRecord[] } | { ok: false; problem: ZipProblem };

/** Reads every record of a central directory. Any record that does not fit is damage. */
export function readDirectory(bytes: Uint8Array, expected: number): Parsed {
  const records: ZipRecord[] = [];
  let at = 0;
  for (let index = 0; index < expected; index++) {
    if (at + 46 > bytes.length || u32(bytes, at) !== CENTRAL)
      return { ok: false, problem: "damaged" };
    const nameLength = u16(bytes, at + 28);
    const extraLength = u16(bytes, at + 30);
    const commentLength = u16(bytes, at + 32);
    const end = at + 46 + nameLength + extraLength + commentLength;
    if (end > bytes.length) return { ok: false, problem: "damaged" };
    const nameBytes = bytes.slice(at + 46, at + 46 + nameLength);
    const extra = bytes.subarray(at + 46 + nameLength, at + 46 + nameLength + extraLength);
    const compressedSize = u32(bytes, at + 20);
    const uncompressedSize = u32(bytes, at + 24);
    const localHeaderOffset = u32(bytes, at + 42);
    if (
      compressedSize === 0xffffffff ||
      uncompressedSize === 0xffffffff ||
      localHeaderOffset === 0xffffffff ||
      hasField(extra, 0x0001)
    )
      return { ok: false, problem: "zip64" };
    records.push({
      nameBytes,
      utf8: (u16(bytes, at + 8) & 0x0800) !== 0,
      unicodeName: unicodePath(extra, nameBytes),
      flags: u16(bytes, at + 8),
      method: u16(bytes, at + 10),
      crc32: u32(bytes, at + 16),
      compressedSize,
      uncompressedSize,
      localHeaderOffset,
      unixMode: u16(bytes, at + 40),
      madeOnUnix: (bytes[at + 5] ?? 0) === 3,
    });
    at = end;
  }
  return { ok: true, records };
}

function fields(extra: Uint8Array): Array<{ id: number; data: Uint8Array }> {
  const found: Array<{ id: number; data: Uint8Array }> = [];
  let at = 0;
  while (at + 4 <= extra.length) {
    const id = u16(extra, at);
    const size = u16(extra, at + 2);
    if (at + 4 + size > extra.length) break;
    found.push({ id, data: extra.subarray(at + 4, at + 4 + size) });
    at += 4 + size;
  }
  return found;
}

function hasField(extra: Uint8Array, id: number): boolean {
  return fields(extra).some((field) => field.id === id);
}

/** The Info-ZIP Unicode Path field, used only when its CRC matches the stored name. */
function unicodePath(extra: Uint8Array, nameBytes: Uint8Array): string | null {
  const field = fields(extra).find((entry) => entry.id === 0x7075);
  if (!field || field.data.length < 5 || field.data[0] !== 1) return null;
  if (u32(field.data, 1) !== crc32(nameBytes)) return null;
  return new TextDecoder("utf-8", { fatal: false }).decode(field.data.subarray(5));
}

/** Code page 437, the ZIP standard's character set for names not marked as UTF-8: bytes 128-255. */
const CP437_HIGH =
  "ÇüéâäàåçêëèïîìÄÅÉæÆôöòûùÿÖÜ¢£¥₧ƒáíóúñÑªº¿⌐¬½¼¡«»░▒▓│┤╡╢╖╕╣║╗╝╜╛┐└┴┬├─┼╞╟╚╔╩╦╠═╬╧╨╤╥╙╘╒╓╫╪┘┌█▄▌▐▀αßΓπΣσµτΦΘΩδ∞φε∩≡±≥≤⌠⌡÷≈°∙·√ⁿ²■ ";

/**
 * A stored name as text. UTF-8 when the archive marks it so, or when it carries a matching Unicode
 * Path field; plain ASCII as it is; anything else as code page 437, which the ZIP standard names
 * as the default. Invalid UTF-8 becomes the replacement character.
 */
export function decodeName(record: Pick<ZipRecord, "nameBytes" | "utf8" | "unicodeName">): string {
  if (record.unicodeName !== null) return record.unicodeName;
  if (record.utf8) return new TextDecoder("utf-8", { fatal: false }).decode(record.nameBytes);
  let text = "";
  for (const byte of record.nameBytes)
    text += byte < 128 ? String.fromCharCode(byte) : (CP437_HIGH[byte - 128] ?? "?");
  return text;
}

/**
 * Where a file's data starts, from its local header (30 bytes plus its name and extra field), or
 * null when the header is not there.
 */
export function dataOffset(localHeader: Uint8Array, localHeaderOffset: number): number | null {
  if (localHeader.length < 30 || u32(localHeader, 0) !== LOCAL) return null;
  return localHeaderOffset + 30 + u16(localHeader, 26) + u16(localHeader, 28);
}

/** CRC-32 (the ZIP polynomial 0xEDB88320), continued from `previous` when given. */
export function crc32(bytes: Uint8Array, previous = 0): number {
  let crc = ~previous >>> 0;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
  }
  return ~crc >>> 0;
}

/** What an archive may hold before a tool unpacks it. */
export interface ArchiveLimits {
  maxEntries: number;
  /** The most all entries may unpack to, by what the archive itself declares. */
  maxUnpackedBytes: number;
}

export type Checked =
  | { ok: true; unpackedBytes: number }
  | { ok: false; problem: ZipProblem; entries?: number; unpackedBytes?: number };

/**
 * Whether a tool may unpack an archive: not too many entries, no encrypted entry (the encryption
 * flag or AES, method 99), and no more declared bytes than the limit. The declared sizes are what
 * the archive claims; whoever inflates must still stop at them (a zip bomb lies).
 */
export function checkArchive(records: readonly ZipRecord[], limits: ArchiveLimits): Checked {
  if (records.length > limits.maxEntries)
    return { ok: false, problem: "tooMany", entries: records.length };
  if (records.some((record) => (record.flags & 1) !== 0 || record.method === 99))
    return { ok: false, problem: "encrypted" };
  const unpackedBytes = records.reduce((sum, record) => sum + record.uncompressedSize, 0);
  if (unpackedBytes > limits.maxUnpackedBytes)
    return { ok: false, problem: "tooBig", unpackedBytes };
  return { ok: true, unpackedBytes };
}
