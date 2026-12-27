// Pure logic of "Duplicate Photo Finder" (ADR 0099): which files are looked at, the fingerprint of a
// photo, when two photos count as alike, the groups, and which one of a group to keep. No DOM, no
// network and no top-level statements (docs/tool-contract.md). worker.ts decodes the photos and
// move.ts moves files in a folder the visitor opened.

import { safeFilename } from "@networksinsights/tool-sdk/download";

export const LIMITS = {
  maxInputBytes: 100 * 1024 * 1024,
  maxFiles: 2000,
} as const;

/** The most pixels decoded: 100 megapixels, near 400 MB for a moment. */
export const MAX_PIXELS = 100_000_000;

export const MESSAGES = {
  notPhotos: "There are no JPG, PNG, WebP or HEIC photos here.",
  tooMany: (count: number) =>
    `This is ${count.toLocaleString("en")} photos; the most at once is ${LIMITS.maxFiles.toLocaleString("en")}. Only the first ${LIMITS.maxFiles.toLocaleString("en")} are compared.`,
  tooLarge: "larger than 100 MB",
  unreadable: "could not be read",
  tooManyPixels: "more than 100 megapixels",
  failed: "The photos could not be compared. Try again.",
} as const;

const HEIC = /\.(?:heic|heif|hif)$/i;
const PLAIN = /\.(?:jpe?g|png|webp)$/i;

export const isHeic = (file: { name: string; type: string }) =>
  HEIC.test(file.name) || /^image\/hei[cf]/.test(file.type);
/** Photos by name; hidden files, such as the "._" twins a Mac writes, are not photos. */
export const isPhoto = (file: { name: string; type: string }) =>
  !file.name.startsWith(".") &&
  (PLAIN.test(file.name) || isHeic(file) || /^image\/(?:jpeg|png|webp)$/.test(file.type));

/** What is compared: the light and dark of the photo as 63 yes-or-no answers, and a tiny copy of it. */
export interface Print {
  width: number;
  height: number;
  /** 63 bits in two numbers: the low 32 and the high 31. */
  low: number;
  high: number;
  /** 16 × 16 colours, three bytes each. */
  tiny: Uint8Array<ArrayBuffer>;
  /** How much light and dark there is: a blank page has next to none. */
  busy: number;
}

export const PRINT_SIDE = 32;
export const TINY_SIDE = 16;

/** The fingerprint of a photo made 32 × 32 pixels large, RGBA. */
export function printOf(data: ArrayLike<number>, width: number, height: number): Print {
  const side = PRINT_SIDE;
  const grey = new Float64Array(side * side);
  for (let index = 0; index < grey.length; index++) {
    const at = index * 4;
    const alpha = (data[at + 3] ?? 255) / 255;
    const luma =
      0.299 * (data[at] ?? 0) + 0.587 * (data[at + 1] ?? 0) + 0.114 * (data[at + 2] ?? 0);
    grey[index] = luma * alpha + 255 * (1 - alpha);
  }
  // The 8 × 8 slowest waves of the picture (a discrete cosine transform), without its mean.
  const waves: number[] = [];
  const across = new Float64Array(8 * side);
  for (let row = 0; row < side; row++)
    for (let u = 0; u < 8; u++) {
      let sum = 0;
      for (let x = 0; x < side; x++)
        sum += (grey[row * side + x] ?? 0) * Math.cos(((2 * x + 1) * u * Math.PI) / (2 * side));
      across[row * 8 + u] = sum;
    }
  for (let v = 0; v < 8; v++)
    for (let u = 0; u < 8; u++) {
      if (u === 0 && v === 0) continue;
      let sum = 0;
      for (let y = 0; y < side; y++)
        sum += (across[y * 8 + u] ?? 0) * Math.cos(((2 * y + 1) * v * Math.PI) / (2 * side));
      waves.push(sum / (side * side));
    }
  const sorted = [...waves].sort((one, two) => one - two);
  const middle = sorted[31] ?? 0;
  let low = 0;
  let high = 0;
  waves.forEach((wave, index) => {
    if (wave <= middle) return;
    if (index < 32) low |= 1 << index;
    else high |= 1 << (index - 32);
  });
  const tiny = new Uint8Array(TINY_SIDE * TINY_SIDE * 3);
  const step = side / TINY_SIDE;
  for (let row = 0; row < TINY_SIDE; row++)
    for (let column = 0; column < TINY_SIDE; column++)
      for (let channel = 0; channel < 3; channel++) {
        let sum = 0;
        for (let y = 0; y < step; y++)
          for (let x = 0; x < step; x++) {
            const at = ((row * step + y) * side + column * step + x) * 4;
            const alpha = (data[at + 3] ?? 255) / 255;
            sum += (data[at + channel] ?? 0) * alpha + 255 * (1 - alpha);
          }
        tiny[(row * TINY_SIDE + column) * 3 + channel] = Math.round(sum / (step * step));
      }
  const mean = grey.reduce((sum, value) => sum + value, 0) / grey.length;
  const busy = Math.sqrt(grey.reduce((sum, value) => sum + (value - mean) ** 2, 0) / grey.length);
  return { width, height, low, high, tiny, busy };
}

const ones = (value: number) => {
  let bits = value - ((value >>> 1) & 0x55555555);
  bits = (bits & 0x33333333) + ((bits >>> 2) & 0x33333333);
  return (((bits + (bits >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24;
};

/** How alike photos must be. `bits` of 63 may differ, and the tiny copies by `colour` of 255 on average. */
export const LEVELS = {
  strict: { label: "Copies only: resized or saved again", bits: 4, colour: 6 },
  normal: { label: "Copies and light edits", bits: 8, colour: 14 },
  loose: { label: "Similar shots too", bits: 14, colour: 26 },
} as const;
export type Level = keyof typeof LEVELS;

/** The mean difference of two tiny copies, once the overall brightness of each is evened out. */
function colourApart(one: Uint8Array, two: Uint8Array): number {
  let sum = 0;
  for (let at = 0; at < one.length; at++) sum += Math.abs((one[at] ?? 0) - (two[at] ?? 0));
  return sum / one.length;
}

export function alike(one: Print, two: Print, level: Level): boolean {
  const { bits, colour } = LEVELS[level];
  const [first, second] = [one.width / one.height, two.width / two.height];
  // Small pictures are rounded to whole pixels, so their shapes may differ a little more.
  const least = Math.min(one.width, one.height, two.width, two.height);
  if (Math.abs(first / second - 1) > 0.02 + 1 / least) return false;
  // Without light and dark the waves say nothing: such pictures must have the very same colours.
  if (one.busy < 4 || two.busy < 4) return colourApart(one.tiny, two.tiny) <= 1.5;
  if (ones(one.low ^ two.low) + ones(one.high ^ two.high) > bits) return false;
  return colourApart(one.tiny, two.tiny) <= colour;
}

/** One photo that was looked at. */
export interface Photo {
  id: number;
  name: string;
  /** Where it is, below the folder that was opened: "2023/beach.jpg". */
  path: string;
  size: number;
  modified: number;
  print: Print;
  /** Equal for files with the very same bytes; empty when no other file has this size. */
  digest: string;
}

export interface Member {
  id: number;
  /** Byte for byte the same as the one kept. */
  exact: boolean;
}
export interface Group {
  /** The one to keep first, then the others from best to least. */
  members: Member[];
}

/** Names that say "this is a copy": "beach (1).jpg", "beach copy.jpg", "Copy of beach.jpg". */
const COPY = /\(\d+\)\.[a-z]+$|[ _-]copy(?:[ _-]?\d+)?\.[a-z]+$|^copy of /i;

/** The better one first: more pixels, then the larger file, a name that is not a copy's, the older. */
export function better(one: Photo, two: Photo): number {
  return (
    two.print.width * two.print.height - one.print.width * one.print.height ||
    two.size - one.size ||
    Number(COPY.test(one.name)) - Number(COPY.test(two.name)) ||
    one.modified - two.modified ||
    one.path.length - two.path.length ||
    (one.path < two.path ? -1 : 1)
  );
}

/**
 * Groups of photos that are alike. Every one is compared with the best of its group, not with any
 * member, so a row of shots that change little by little does not end up as one group.
 */
export function groupPhotos(photos: readonly Photo[], level: Level): Group[] {
  const groups: { best: Photo; members: Photo[] }[] = [];
  for (const photo of [...photos].sort(better)) {
    const home = groups.find(
      ({ best }) =>
        (photo.digest !== "" && photo.digest === best.digest) ||
        alike(best.print, photo.print, level),
    );
    if (home) home.members.push(photo);
    else groups.push({ best: photo, members: [photo] });
  }
  return groups
    .filter(({ members }) => members.length > 1)
    .map(({ best, members }) => ({
      members: members.map(({ id, digest }) => ({
        id,
        exact: digest !== "" && digest === best.digest,
      })),
    }));
}

/**
 * Which photos can go: all but the best of each group, unless the visitor said otherwise. One photo of
 * every group always stays.
 */
export function copiesOf(
  groups: readonly Group[],
  choices: ReadonlyMap<number, boolean>,
): Set<number> {
  const copies = new Set<number>();
  for (const { members } of groups) {
    const going = members.filter(({ id }, index) => choices.get(id) ?? index > 0);
    const [best] = members;
    for (const { id } of going)
      if (going.length < members.length || id !== best?.id) copies.add(id);
  }
  return copies;
}

/** Only files of one size can be the same byte for byte: the others need not be read for it. */
export function sameSizes(files: readonly { size: number }[]): boolean[] {
  const counts = new Map<number, number>();
  for (const { size } of files) counts.set(size, (counts.get(size) ?? 0) + 1);
  return files.map(({ size }) => (counts.get(size) ?? 0) > 1);
}

/** A cell of a CSV file. One that a spreadsheet would run as a formula gets an apostrophe. */
export function csvCell(text: string): string {
  const safe = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
  return /[",\n\r]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
}

/** The groups as a list for a spreadsheet. */
export function listFile(
  groups: readonly Group[],
  photos: ReadonlyMap<number, Photo>,
  marked: ReadonlySet<number>,
): string {
  const lines = [["Group", "Choice", "File", "Width", "Height", "Bytes", "Same bytes"].join(",")];
  groups.forEach(({ members }, index) => {
    for (const { id, exact } of members) {
      const photo = photos.get(id);
      if (!photo) continue;
      lines.push(
        [
          String(index + 1),
          marked.has(id) ? "copy" : "keep",
          csvCell(photo.path),
          String(photo.print.width),
          String(photo.print.height),
          String(photo.size),
          exact ? "yes" : "no",
        ].join(","),
      );
    }
  });
  // With a byte order mark, so Excel reads names in every script.
  return `\uFEFF${lines.join("\r\n")}\r\n`;
}

/** A name that is not taken yet: "beach.jpg", "beach (2).jpg". */
export function freeName(name: string, taken: (name: string) => boolean): string {
  if (!taken(name)) return name;
  const dot = name.lastIndexOf(".");
  const [base, ending] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ""];
  let count = 2;
  while (taken(`${base} (${count})${ending}`)) count++;
  return `${base} (${count})${ending}`;
}

export const listName = (folder: string) =>
  safeFilename(`${folder || "photos"}-duplicates.csv`, {
    extension: "csv",
    fallback: "duplicates",
  });
