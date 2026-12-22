// A repair for fontkit 1.1.1's subsetter, done on the font before pdf-lib embeds it. Pure.
//
// The subsetter copies each glyph's bytes as they are, then writes the short form of the `loca`
// table whenever the subset is under 128 KB: that form stores offsets halved, so it needs every
// glyph to have an even length. The Noto Sans, Serif and Mono builds use the long form and about
// a third of their glyphs have odd lengths, so their subsets came out with glyphs that start in
// the wrong place and readers drew nothing for them (ADR 0087). Padding every glyph to an even
// length, with a long `loca`, gives the same font with offsets that halve exactly.

interface TableRecord {
  tag: string;
  offset: number;
  length: number;
}

function tablesOf(view: DataView): TableRecord[] | null {
  if (view.byteLength < 12) return null;
  const count = view.getUint16(4);
  if (12 + count * 16 > view.byteLength) return null;
  const tables: TableRecord[] = [];
  for (let index = 0; index < count; index++) {
    const at = 12 + index * 16;
    const tag = String.fromCharCode(
      view.getUint8(at),
      view.getUint8(at + 1),
      view.getUint8(at + 2),
      view.getUint8(at + 3),
    );
    const offset = view.getUint32(at + 8);
    const length = view.getUint32(at + 12);
    if (offset + length > view.byteLength) return null;
    tables.push({ tag, offset, length });
  }
  return tables;
}

/** The OpenType checksum: the sum of a table's big-endian 32-bit words, zero-padded. */
function checksum(bytes: Uint8Array): number {
  let sum = 0;
  for (let at = 0; at < bytes.length; at += 4) {
    const word =
      ((bytes[at] ?? 0) << 24) |
      ((bytes[at + 1] ?? 0) << 16) |
      ((bytes[at + 2] ?? 0) << 8) |
      (bytes[at + 3] ?? 0);
    sum = (sum + (word >>> 0)) >>> 0;
  }
  return sum;
}

/** True when every glyph already has an even length, or the font has no `glyf` table. */
export function glyphsAligned(font: Uint8Array): boolean {
  const view = new DataView(font.buffer, font.byteOffset, font.byteLength);
  const offsets = locaOffsets(view);
  if (!offsets) return true;
  return offsets.every((offset) => offset % 2 === 0);
}

function locaOffsets(view: DataView): number[] | null {
  const tables = tablesOf(view);
  const find = (tag: string) => tables?.find((table) => table.tag === tag) ?? null;
  const head = find("head");
  const maxp = find("maxp");
  const loca = find("loca");
  const glyf = find("glyf");
  if (!head || !maxp || !loca || !glyf || head.length < 54 || maxp.length < 6) return null;
  const long = view.getInt16(head.offset + 50) === 1;
  const glyphs = view.getUint16(maxp.offset + 4);
  const entry = long ? 4 : 2;
  if ((glyphs + 1) * entry > loca.length) return null;
  const offsets: number[] = [];
  for (let index = 0; index <= glyphs; index++) {
    const at = loca.offset + index * entry;
    const offset = long ? view.getUint32(at) : view.getUint16(at) * 2;
    if (offset > glyf.length || (index > 0 && offset < (offsets[index - 1] ?? 0))) return null;
    offsets.push(offset);
  }
  return offsets;
}

/**
 * The same font with every glyph padded to an even length and a long `loca`, so fontkit's
 * subsets are correct. A font that needs nothing, or that cannot be read, comes back unchanged.
 */
export function alignGlyphs(font: Uint8Array): Uint8Array {
  const view = new DataView(font.buffer, font.byteOffset, font.byteLength);
  const tables = tablesOf(view);
  const offsets = locaOffsets(view);
  if (!tables || !offsets || offsets.every((offset) => offset % 2 === 0)) return font;
  const find = (tag: string) => tables.find((table) => table.tag === tag) as TableRecord;
  const glyf = find("glyf");
  const head = find("head");

  const lengths = offsets.slice(1).map((offset, index) => offset - (offsets[index] ?? 0));
  const glyfOut = new Uint8Array(lengths.reduce((sum, length) => sum + length + (length % 2), 0));
  const locaOut = new Uint8Array(offsets.length * 4);
  const locaView = new DataView(locaOut.buffer);
  let at = 0;
  lengths.forEach((length, index) => {
    locaView.setUint32(index * 4, at);
    const start = glyf.offset + (offsets[index] ?? 0);
    glyfOut.set(font.subarray(start, start + length), at);
    at += length + (length % 2);
  });
  locaView.setUint32(lengths.length * 4, at);
  const headOut = font.slice(head.offset, head.offset + head.length);
  const headView = new DataView(headOut.buffer);
  headView.setUint32(8, 0); // checkSumAdjustment, set again below
  headView.setInt16(50, 1); // indexToLocFormat: long

  const data = tables.map((table) =>
    table.tag === "glyf"
      ? glyfOut
      : table.tag === "loca"
        ? locaOut
        : table.tag === "head"
          ? headOut
          : font.subarray(table.offset, table.offset + table.length),
  );
  const directory = 12 + tables.length * 16;
  const size = data.reduce((sum, bytes) => sum + Math.ceil(bytes.length / 4) * 4, directory);
  const out = new Uint8Array(size);
  const outView = new DataView(out.buffer);
  out.set(font.subarray(0, 12), 0);
  let offset = directory;
  let headAt = 0;
  tables.forEach((table, index) => {
    const bytes = data[index] ?? new Uint8Array(0);
    const record = 12 + index * 16;
    for (let char = 0; char < 4; char++)
      outView.setUint8(record + char, table.tag.charCodeAt(char));
    outView.setUint32(record + 4, checksum(bytes));
    outView.setUint32(record + 8, offset);
    outView.setUint32(record + 12, bytes.length);
    out.set(bytes, offset);
    if (table.tag === "head") headAt = offset;
    offset += Math.ceil(bytes.length / 4) * 4;
  });
  // The whole font sums to 0xB1B0AFBA once the adjustment is in place.
  outView.setUint32(headAt + 8, (0xb1b0afba - checksum(out)) >>> 0);
  return out;
}
