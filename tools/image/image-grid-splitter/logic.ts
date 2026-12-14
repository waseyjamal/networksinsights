// Pure logic of Image Grid Splitter: where each piece of a rows × columns grid starts and ends,
// what each piece is called, the limits, and the messages. The worker cuts the picture along
// these lines with the browser's own canvas and packs the pieces into a ZIP with fflate
// (ADR 0064); this file does neither.

export const LIMITS = {
  /** The largest file accepted, in bytes. */
  maxInputBytes: 20_000_000,
  /** The most pixels a picture may have, so a decoded picture fits in memory. */
  maxPixels: 100_000_000,
  /** At most this many rows and this many columns. */
  maxSide: 10,
} as const;

export const INPUT_TYPES: Readonly<Record<string, string>> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
};

export const OUTPUT_FORMATS = {
  png: { mime: "image/png", label: "PNG", extension: "png" },
  jpg: { mime: "image/jpeg", label: "JPG", extension: "jpg" },
  webp: { mime: "image/webp", label: "WebP", extension: "webp" },
} as const;
export type OutputFormat = keyof typeof OUTPUT_FORMATS;
export const FORMATS = ["png", "jpg", "webp"] as const satisfies readonly OutputFormat[];

/** JPG and WebP quality: high, so cutting does not visibly soften the picture. */
export const QUALITY = 0.92;

/** Grids one click away. */
export const PRESETS: readonly { rows: number; columns: number; label: string }[] = [
  { rows: 1, columns: 3, label: "1 × 3, a wide picture in three posts" },
  { rows: 2, columns: 3, label: "2 × 3" },
  { rows: 3, columns: 3, label: "3 × 3, a nine-post grid" },
  { rows: 2, columns: 2, label: "2 × 2" },
];

export const ORDERS = ["reading", "posting"] as const;
export type Order = (typeof ORDERS)[number];

export const MESSAGES = {
  notImage: "This is not a JPG, PNG or WebP picture.",
  tooLarge: `This file is over ${LIMITS.maxInputBytes / 1_000_000} MB.`,
  tooManyPixels: `This picture has more than ${LIMITS.maxPixels / 1_000_000} million pixels.`,
  unreadable: "This picture could not be read. It may be damaged.",
  tooSmall: "The picture is smaller than the grid: each piece needs at least 1 pixel each way.",
  badGrid: `Rows and columns are whole numbers from 1 to ${LIMITS.maxSide}.`,
  formatUnavailable: (label: string) => `This browser cannot save ${label} pictures. Choose PNG.`,
  failed: "Splitting failed. Try again, or try another picture.",
} as const;

export interface Piece {
  row: number;
  column: number;
  x: number;
  y: number;
  width: number;
  height: number;
  /** The file name, without the folder. */
  name: string;
}

export interface Job {
  file: Blob;
  name: string;
  rows: number;
  columns: number;
  format: OutputFormat;
  order: Order;
}

export interface JobResult {
  width: number;
  height: number;
  pieces: Array<Omit<Piece, "name"> & { name: string; blob: Blob }>;
  /** All the pieces in one ZIP. */
  zip: Blob;
}

/** Whether a file can be split, or why not. */
export function checkFile(file: { type: string; size: number }): string | null {
  if (!INPUT_TYPES[file.type]) return MESSAGES.notImage;
  if (file.size > LIMITS.maxInputBytes) return MESSAGES.tooLarge;
  return null;
}

/** Whether rows and columns are allowed. */
export function checkGrid(rows: number, columns: number): string | null {
  const fine = (value: number) => Number.isInteger(value) && value >= 1 && value <= LIMITS.maxSide;
  return fine(rows) && fine(columns) ? null : MESSAGES.badGrid;
}

/** The pixel where each of `count` equal parts of `size` starts, and `size` at the end. */
export function cuts(size: number, count: number): number[] {
  return Array.from({ length: count + 1 }, (_, index) => Math.round((index * size) / count));
}

/** The name of a file without its extension, safe as part of a new name. */
export function baseName(name: string): string {
  const stem = name.replace(/\.[^.]*$/, "").replace(/[^\p{L}\p{N}._-]+/gu, "-");
  return stem.replace(/^[-.]+|[-.]+$/g, "") || "picture";
}

/**
 * Every piece of the grid, in reading order (left to right, top to bottom). Their widths differ
 * by at most one pixel, and together they cover every pixel once. In `posting` order the numbers
 * run backwards, so posting them from 1 up builds the grid on a profile that shows the newest
 * post first.
 */
export function pieces(
  width: number,
  height: number,
  rows: number,
  columns: number,
  name: string,
  format: OutputFormat,
  order: Order,
): Piece[] {
  const xs = cuts(width, columns);
  const ys = cuts(height, rows);
  const total = rows * columns;
  const digits = String(total).length;
  const stem = baseName(name);
  const out: Piece[] = [];
  for (let row = 0; row < rows; row += 1) {
    for (let column = 0; column < columns; column += 1) {
      const index = row * columns + column;
      const number = order === "reading" ? index + 1 : total - index;
      const x = xs[column] ?? 0;
      const y = ys[row] ?? 0;
      out.push({
        row: row + 1,
        column: column + 1,
        x,
        y,
        width: (xs[column + 1] ?? width) - x,
        height: (ys[row + 1] ?? height) - y,
        name: `${stem}-${String(number).padStart(digits, "0")}.${OUTPUT_FORMATS[format].extension}`,
      });
    }
  }
  return out;
}

/** The format to offer first: the picture's own when the browser can write it, else PNG. */
export function defaultFormat(type: string, writable: readonly OutputFormat[]): OutputFormat {
  const own = INPUT_TYPES[type] as OutputFormat | undefined;
  return own && writable.includes(own) ? own : "png";
}

/** The name of the ZIP of all the pieces. */
export function zipName(name: string, rows: number, columns: number): string {
  return `${baseName(name)}-grid-${rows}x${columns}.zip`;
}

export function formatSize(bytes: number): string {
  if (bytes < 1000) return `${bytes} B`;
  if (bytes < 1_000_000) return `${(bytes / 1000).toFixed(1)} KB`;
  return `${(bytes / 1_000_000).toFixed(2)} MB`;
}
