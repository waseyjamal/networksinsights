// HEIC and HEIF photos (ADR 0060, ADR 0099): where the decoder is served from, and the size of a photo
// read from its boxes before anything is decoded. HEIC to JPG and Duplicate Photo Finder share it.
// Decoding is in heif-worker.ts. Pure: no DOM, no Node, no network.

/** libheif's WebAssembly, served unmodified from this site (ADR 0060). Keep in step with libheif-js. */
export const LIBHEIF_ASSETS = "/vendor/libheif/1.23.2/";

/** The ftyp brands of HEIF still images and sequences coded with HEVC. AVIF is not among them. */
const HEIF_BRANDS = new Set([
  "heic",
  "heix",
  "heim",
  "heis",
  "hevc",
  "hevx",
  "hevm",
  "hevs",
  "mif1",
  "msf1",
  "mif2",
]);

interface Box {
  type: string;
  /** Where the box's content starts, after its header. */
  start: number;
  end: number;
}

function fourcc(bytes: Uint8Array, at: number): string {
  return String.fromCharCode(
    bytes[at] ?? 0,
    bytes[at + 1] ?? 0,
    bytes[at + 2] ?? 0,
    bytes[at + 3] ?? 0,
  );
}

function u16(bytes: Uint8Array, at: number): number {
  return ((bytes[at] ?? 0) << 8) | (bytes[at + 1] ?? 0);
}

function u32(bytes: Uint8Array, at: number): number {
  return (
    (((bytes[at] ?? 0) << 24) >>> 0) +
    (((bytes[at + 1] ?? 0) << 16) | ((bytes[at + 2] ?? 0) << 8) | (bytes[at + 3] ?? 0))
  );
}

/** The boxes between `from` and `to`. Stops at the first box whose size does not fit. */
function boxes(bytes: Uint8Array, from: number, to: number): Box[] {
  const found: Box[] = [];
  let at = from;
  while (at + 8 <= to) {
    let size = u32(bytes, at);
    const type = fourcc(bytes, at + 4);
    let header = 8;
    if (size === 1) {
      if (at + 16 > to) break;
      const high = u32(bytes, at + 8);
      if (high !== 0) break;
      size = u32(bytes, at + 12);
      header = 16;
    } else if (size === 0) {
      size = to - at;
    }
    if (size < header || at + size > to) break;
    found.push({ type, start: at + header, end: at + size });
    at += size;
  }
  return found;
}

const child = (bytes: Uint8Array, parent: Box, type: string, skip = 0) =>
  boxes(bytes, parent.start + skip, parent.end).find((box) => box.type === type);

export type HeifInfo =
  | { ok: true; width: number; height: number }
  | { ok: false; reason: "not-heif" | "no-size" };

/**
 * The size of a HEIF file's primary image, as it is shown (a 90 or 270 degree `irot` swaps the
 * sides), read from its boxes: `ftyp`, then `meta` with `pitm`, `iprp/ipco` and `ipma`, whose
 * `ispe` property holds the size. Nothing is decoded, so a photo too large to hold in memory is
 * refused before it is.
 */
export function readHeifInfo(bytes: Uint8Array): HeifInfo {
  const top = boxes(bytes, 0, bytes.length);
  const ftyp = top[0];
  if (ftyp?.type !== "ftyp" || ftyp.end - ftyp.start < 8) {
    return { ok: false, reason: "not-heif" };
  }
  const brands = [fourcc(bytes, ftyp.start)];
  for (let at = ftyp.start + 8; at + 4 <= ftyp.end; at += 4) brands.push(fourcc(bytes, at));
  const major = brands[0] ?? "";
  if (major === "avif" || major === "avis" || !brands.some((brand) => HEIF_BRANDS.has(brand))) {
    return { ok: false, reason: "not-heif" };
  }

  const meta = top.find((box) => box.type === "meta");
  if (!meta) return { ok: false, reason: "no-size" };
  // meta, pitm and ipma are full boxes: a version byte and three flag bytes come first.
  const pitm = child(bytes, meta, "pitm", 4);
  const iprp = child(bytes, meta, "iprp", 4);
  if (!pitm || !iprp) return { ok: false, reason: "no-size" };
  const primary = bytes[pitm.start] === 0 ? u16(bytes, pitm.start + 4) : u32(bytes, pitm.start + 4);
  const ipco = child(bytes, iprp, "ipco");
  const ipma = child(bytes, iprp, "ipma");
  if (!ipco || !ipma) return { ok: false, reason: "no-size" };
  const properties = boxes(bytes, ipco.start, ipco.end);

  const version = bytes[ipma.start] ?? 0;
  const wideIndex = ((bytes[ipma.start + 3] ?? 0) & 1) === 1;
  const entries = u32(bytes, ipma.start + 4);
  let at = ipma.start + 8;
  let associated: number[] | undefined;
  for (let entry = 0; entry < entries && at < ipma.end; entry++) {
    const item = version < 1 ? u16(bytes, at) : u32(bytes, at);
    at += version < 1 ? 2 : 4;
    const count = bytes[at] ?? 0;
    at += 1;
    const indexes: number[] = [];
    for (let index = 0; index < count; index++) {
      indexes.push(wideIndex ? u16(bytes, at) & 0x7fff : (bytes[at] ?? 0) & 0x7f);
      at += wideIndex ? 2 : 1;
    }
    if (item === primary) associated = indexes;
  }
  if (!associated) return { ok: false, reason: "no-size" };

  let width = 0;
  let height = 0;
  let turned = false;
  for (const index of associated) {
    // Property indexes start at 1; 0 means none.
    const property = properties[index - 1];
    if (property?.type === "ispe") {
      width = u32(bytes, property.start + 4);
      height = u32(bytes, property.start + 8);
    } else if (property?.type === "irot") {
      turned = ((bytes[property.start] ?? 0) & 3) % 2 === 1;
    }
  }
  if (width <= 0 || height <= 0) return { ok: false, reason: "no-size" };
  return turned ? { ok: true, width: height, height: width } : { ok: true, width, height };
}
