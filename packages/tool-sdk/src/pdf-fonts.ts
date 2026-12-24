// The fonts the tools that draw text in a PDF embed, and what choosing between them takes (ADR 0087,
// ADR 0090, ADR 0092): the files and their addresses, which family stands in for a font named in an
// Office file, which characters are Devanagari, and the names of the scripts no font covers. Word to
// PDF Converter, Excel to PDF Converter and the print tools share it. pdf-lib and fontkit stay in each
// tool's worker.ts; this file is pure: no DOM, no Node, no network.

/**
 * The font files on this site, by the font they stand for. The folders are the npm packages
 * of apps/web/src/config/fonts.ts, unmodified, so each is cached for a year (ADR 0087).
 */
export const FONT_FILES: Readonly<Record<FontKey, string>> = {
  sans: "/vendor/expo-google-fonts-noto-sans/0.4.2/NotoSans_400Regular.ttf",
  "sans-bold": "/vendor/expo-google-fonts-noto-sans/0.4.2/NotoSans_700Bold.ttf",
  "sans-italic": "/vendor/expo-google-fonts-noto-sans/0.4.2/NotoSans_400Regular_Italic.ttf",
  "sans-bold-italic": "/vendor/expo-google-fonts-noto-sans/0.4.2/NotoSans_700Bold_Italic.ttf",
  serif: "/vendor/expo-google-fonts-noto-serif/0.4.2/NotoSerif_400Regular.ttf",
  "serif-bold": "/vendor/expo-google-fonts-noto-serif/0.4.2/NotoSerif_700Bold.ttf",
  "serif-italic": "/vendor/expo-google-fonts-noto-serif/0.4.2/NotoSerif_400Regular_Italic.ttf",
  "serif-bold-italic": "/vendor/expo-google-fonts-noto-serif/0.4.2/NotoSerif_700Bold_Italic.ttf",
  mono: "/vendor/expo-google-fonts-noto-sans-mono/0.4.2/NotoSansMono_400Regular.ttf",
  "mono-bold": "/vendor/expo-google-fonts-noto-sans-mono/0.4.2/NotoSansMono_700Bold.ttf",
  deva: "/vendor/expo-google-fonts-noto-sans-devanagari/0.4.2/NotoSansDevanagari_400Regular.ttf",
  "deva-bold":
    "/vendor/expo-google-fonts-noto-sans-devanagari/0.4.2/NotoSansDevanagari_700Bold.ttf",
  script: "/vendor/expo-google-fonts-great-vibes/0.4.1/GreatVibes_400Regular.ttf",
};

/** The fonts a PDF tool can use (apps/web/src/config/fonts.ts serves them). */
export type FontKey =
  | "sans"
  | "sans-bold"
  | "sans-italic"
  | "sans-bold-italic"
  | "serif"
  | "serif-bold"
  | "serif-italic"
  | "serif-bold-italic"
  | "mono"
  | "mono-bold"
  | "deva"
  | "deva-bold"
  /** Great Vibes, a flowing hand for names on certificates (ADR 0092). */
  | "script";

export interface Measurer {
  /** The advance width of the text, shaped, in points. */
  width(text: string, font: FontKey, size: number): number;
  /** True when the font is loaded and has a glyph for the character. */
  has(codePoint: number, font: FontKey): boolean;
  /** Ascent and descent as fractions of the font size, both positive. */
  metrics(font: FontKey): { ascent: number; descent: number };
}

export type Family = "sans" | "serif" | "mono";

/** Which Noto family stands in for a font named in Word. */
export function familyClass(name: string): Family {
  const lower = name.toLowerCase();
  if (
    /mono|courier|consolas|menlo|monaco|lucida console|source code|fira code|typewriter/.test(lower)
  )
    return "mono";
  // Word's Hindi fonts: their Latin letters are plain, so Noto Sans stands in.
  if (/mangal|kokila|utsaah|aparajita|nirmala/.test(lower)) return "sans";
  if (
    (lower.includes("serif") && !lower.includes("sans")) ||
    /times|georgia|cambria|garamond|palatino|book antiqua|baskerville|bookman|minion|century schoolbook|constantia|rockwell|didot|bodoni|merriweather|lora|playfair/.test(
      lower,
    )
  )
    return "serif";
  return "sans";
}

/** True for Devanagari, the script of Hindi, Marathi and Nepali, and its Vedic signs. */
export function isDevanagari(code: number): boolean {
  return (
    (code >= 0x0900 && code <= 0x097f) ||
    (code >= 0xa8e0 && code <= 0xa8ff) ||
    (code >= 0x1cd0 && code <= 0x1cff)
  );
}

/** Joiners and marks that belong to the character before them. */
export const joins = (code: number) =>
  code === 0x200c || code === 0x200d || (code >= 0xfe00 && code <= 0xfe0f);

/** Shapes and arrows that only Noto Sans Mono, of the four fonts, has. */
export const monoSymbol = (code: number) =>
  (code >= 0x2190 && code <= 0x21ff) || (code >= 0x2500 && code <= 0x25ff);

const SCRIPTS: ReadonlyArray<readonly [number, number, string]> = [
  [0x0370, 0x03ff, "Greek"],
  [0x0590, 0x05ff, "Hebrew"],
  [0x0600, 0x06ff, "Arabic"],
  [0x0750, 0x077f, "Arabic"],
  [0x0980, 0x09ff, "Bengali"],
  [0x0a00, 0x0a7f, "Gurmukhi"],
  [0x0a80, 0x0aff, "Gujarati"],
  [0x0b00, 0x0b7f, "Odia"],
  [0x0b80, 0x0bff, "Tamil"],
  [0x0c00, 0x0c7f, "Telugu"],
  [0x0c80, 0x0cff, "Kannada"],
  [0x0d00, 0x0d7f, "Malayalam"],
  [0x0d80, 0x0dff, "Sinhala"],
  [0x0e00, 0x0e7f, "Thai"],
  [0x0e80, 0x0eff, "Lao"],
  [0x0f00, 0x0fff, "Tibetan"],
  [0x1000, 0x109f, "Myanmar"],
  [0x10a0, 0x10ff, "Georgian"],
  [0x1100, 0x11ff, "Korean"],
  [0x1780, 0x17ff, "Khmer"],
  [0x3040, 0x30ff, "Japanese"],
  [0x3400, 0x4dbf, "Chinese"],
  [0x4e00, 0x9fff, "Chinese"],
  [0xac00, 0xd7af, "Korean"],
  [0xfb50, 0xfdff, "Arabic"],
  [0xfe70, 0xfeff, "Arabic"],
  [0x1f300, 0x1faff, "Emoji"],
];

/** The name of the script a character belongs to, for the list of what could not be drawn. */
export function scriptName(code: number): string {
  for (const [from, to, name] of SCRIPTS) if (code >= from && code <= to) return name;
  return "Other symbols";
}

// ---- Measuring ------------------------------------------------------------------------------

/** What a Measurer asks of an embedded font; pdf-lib's PDFFont has it. */
export interface EmbeddedFont {
  widthOfTextAtSize(text: string, size: number): number;
  heightAtSize(size: number, options?: { descender?: boolean }): number;
  getCharacterSet(): number[];
}

/** Measures text with the fonts a worker has embedded; "sans" stands in for one that is not. */
export function measurerFor(fonts: ReadonlyMap<FontKey, EmbeddedFont>): Measurer {
  const widths = new Map<string, number>();
  const sets = new Map<FontKey, Set<number>>();
  const metrics = new Map<FontKey, { ascent: number; descent: number }>();
  const fallback = fonts.get("sans");
  const fontOf = (key: FontKey) => fonts.get(key) ?? (fallback as EmbeddedFont);
  return {
    width(text, key, size) {
      const id = `${key}\u0000${text}`;
      let width = widths.get(id);
      if (width === undefined) {
        width = fontOf(key).widthOfTextAtSize(text, 1000) / 1000;
        widths.set(id, width);
      }
      return width * size;
    },
    has(code, key) {
      const font = fonts.get(key);
      if (!font) return false;
      let set = sets.get(key);
      if (!set) {
        set = new Set(font.getCharacterSet());
        sets.set(key, set);
      }
      return set.has(code);
    },
    metrics(key) {
      let found = metrics.get(key);
      if (!found) {
        const font = fontOf(key);
        const ascent = font.heightAtSize(1000, { descender: false }) / 1000;
        const full = font.heightAtSize(1000) / 1000;
        found = { ascent, descent: Math.max(0, full - ascent) };
        metrics.set(key, found);
      }
      return found;
    },
  };
}

// ---- Glyph padding ------------------------------------------------------------------------
//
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
