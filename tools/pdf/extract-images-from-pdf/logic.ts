// Pure logic of "Extract Images from PDF": the file rules, which pictures may leave the PDF as the
// JPEG they are stored as, the PNG writer for all others, and the names of the files. worker.ts
// finds the pictures with PDFium (ADR 0062, ADR 0090) and packs the ZIP with fflate (ADR 0064). The
// PNG is written here and not by a canvas, which would round the colours of see-through pixels.
// No DOM, no network, no top-level statements.

import { crc32 } from "@networksinsights/tool-sdk/zip";

export const LIMITS = {
  /** 100 MB, one PDF at a time. */
  maxInputBytes: 100 * 1024 * 1024,
  maxFiles: 1,
  maxPages: 1000,
  /** Different pictures taken from one PDF, and how large all of them may be together. */
  maxImages: 1000,
  maxOutputBytes: 400 * 1024 * 1024,
  /** Pixels of one picture that has to be written as PNG. */
  maxPixels: 50_000_000,
} as const;

/** Pictures smaller than this both ways are lines, bullets and icons more often than pictures. */
export const TINY = 64;

/** How many pictures the page shows at a time. */
export const SHOWN = 24;

/** Kept for the manifest's input schema. */
export interface Input {
  hideTiny: boolean;
}

export type ImageType = "jpg" | "png";

export interface Extracted {
  /** Its place among all pictures found, from 1. */
  id: number;
  /** The first page it is on, and how many times it is used in the PDF. */
  page: number;
  uses: number;
  width: number;
  height: number;
  type: ImageType;
  blob: Blob;
}

export interface Extraction {
  images: Extracted[];
  pages: number;
  /** Pictures too large for one browser tab, and those PDFium could not read. */
  tooLarge: number;
  failed: number;
  /** The limits on number or size were reached: there may be more pictures. */
  cut: boolean;
}

export type Job =
  | { kind: "extract"; file: File }
  | { kind: "zip"; files: { name: string; blob: Blob }[] };

export type JobResult =
  | { kind: "extract"; extraction: Extraction }
  | { kind: "zip"; bytes: Uint8Array<ArrayBuffer> };

export const MESSAGES = {
  notAPdf: "This file is not a PDF.",
  tooLarge: (limit: string) => `This file is larger than ${limit}.`,
  unreadable: "This PDF could not be read. It may be damaged or not a real PDF.",
  encrypted:
    "This PDF is protected with a password. Remove the protection with Unlock PDF first, then use the copy here.",
  tooManyPages: `This PDF has more than ${LIMITS.maxPages.toLocaleString("en")} pages.`,
  none: "This PDF holds no pictures. Drawings made of lines and shapes, such as many charts and logos, are not pictures; PDF to JPG can save the whole page instead.",
  zipFailed: "The ZIP file could not be made.",
  failed: "The pictures could not be taken out of this PDF.",
} as const;

export function isPdf(file: { name: string; type: string }): boolean {
  if (file.type === "application/pdf") return true;
  return file.type === "" && /\.pdf$/i.test(file.name);
}

export function checkFile(file: { name: string; type: string; size: number }): string | null {
  if (!isPdf(file)) return MESSAGES.notAPdf;
  if (file.size > LIMITS.maxInputBytes) return MESSAGES.tooLarge(formatSize(LIMITS.maxInputBytes));
  return null;
}

/** Bytes as the page shows them: "12.5 MB", "980 KB". */
export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} ${bytes === 1 ? "byte" : "bytes"}`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb < 10 ? kb.toFixed(1) : Math.round(kb)} KB`;
  const mb = kb / 1024;
  return `${mb < 10 ? mb.toFixed(1) : Math.round(mb)} MB`;
}

// ---- JPEG -------------------------------------------------------------------------------------

/** The size and the number of colour channels a JPEG's frame header gives, or null. */
export function jpegFrame(
  bytes: Uint8Array,
): { width: number; height: number; channels: number } | null {
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  let at = 2;
  while (at + 9 < bytes.length) {
    if (bytes[at] !== 0xff) return null;
    const marker = bytes[at + 1] ?? 0;
    if (marker === 0xff) {
      at++;
      continue;
    }
    // SOF0 to SOF15 hold the frame; C4, C8 and CC are other things.
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker))
      return {
        height: ((bytes[at + 5] ?? 0) << 8) | (bytes[at + 6] ?? 0),
        width: ((bytes[at + 7] ?? 0) << 8) | (bytes[at + 8] ?? 0),
        channels: bytes[at + 9] ?? 0,
      };
    if (marker === 0xda || marker === 0xd9) return null;
    at += 2 + (((bytes[at + 2] ?? 0) << 8) | (bytes[at + 3] ?? 0));
  }
  return null;
}

/** PDFium's numbers for the colour spaces whose JPEGs look the same outside the PDF. */
const PLAIN_SPACES: readonly number[] = [1, 2, 4, 5, 7];

/**
 * True when a picture can be saved exactly as it is stored: a JPEG and nothing else around it, in
 * grey or RGB. One in CMYK would open with wrong colours in many programs, so it becomes a PNG.
 */
export function keepsJpeg(
  filters: readonly string[],
  colorSpace: number,
  data: Uint8Array,
  size: { width: number; height: number },
): boolean {
  if (filters.length !== 1 || !["DCTDecode", "DCT"].includes(filters[0] ?? "")) return false;
  if (!PLAIN_SPACES.includes(colorSpace)) return false;
  const frame = jpegFrame(data);
  return (
    frame !== null &&
    (frame.channels === 1 || frame.channels === 3) &&
    frame.width === size.width &&
    frame.height === size.height
  );
}

// ---- PNG --------------------------------------------------------------------------------------

export interface Pixels {
  width: number;
  height: number;
  /** Red, green, blue and alpha, a byte each, row after row. */
  data: Uint8Array<ArrayBuffer>;
}

/** PDFium's BGRA or BGRx rows as RGBA. Its colours are not multiplied by their alpha. */
export function fromBgra(
  source: Uint8Array,
  width: number,
  height: number,
  stride: number,
  alpha: boolean,
): Pixels {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    let from = y * stride;
    let to = y * width * 4;
    for (let x = 0; x < width; x++) {
      data[to] = source[from + 2] ?? 0;
      data[to + 1] = source[from + 1] ?? 0;
      data[to + 2] = source[from] ?? 0;
      data[to + 3] = alpha ? (source[from + 3] ?? 0) : 255;
      from += 4;
      to += 4;
    }
  }
  return { width, height, data };
}

export function isOpaque({ data }: Pixels): boolean {
  for (let at = 3; at < data.length; at += 4) if (data[at] !== 255) return false;
  return true;
}

function isGrey({ data }: Pixels): boolean {
  for (let at = 0; at < data.length; at += 4)
    if (data[at] !== data[at + 1] || data[at] !== data[at + 2]) return false;
  return true;
}

/** A PNG of exactly these pixels. `deflate` is fflate's zlibSync, handed in by the worker. */
export function encodePng(
  pixels: Pixels,
  deflate: (data: Uint8Array) => Uint8Array,
): Uint8Array<ArrayBuffer> {
  const { width, height, data } = pixels;
  const opaque = isOpaque(pixels);
  const grey = isGrey(pixels);
  // Only the channels it needs: grey, grey with alpha, RGB or RGBA.
  const channels = (grey ? 1 : 3) + (opaque ? 0 : 1);
  const colorType = (grey ? 0 : 2) + (opaque ? 0 : 4);
  const length = width * channels;
  const raw = new Uint8Array((length + 1) * height);
  let above = new Uint8Array(length);
  let row = new Uint8Array(length);
  const tries = [new Uint8Array(length), new Uint8Array(length), new Uint8Array(length)] as const;
  for (let y = 0; y < height; y++) {
    let to = 0;
    for (let at = y * width * 4; at < (y + 1) * width * 4; at += 4) {
      row[to++] = data[at] ?? 0;
      if (!grey) {
        row[to++] = data[at + 1] ?? 0;
        row[to++] = data[at + 2] ?? 0;
      }
      if (!opaque) row[to++] = data[at + 3] ?? 0;
    }
    // The filter whose differences are smallest packs best: from the left, from above, or Paeth's.
    const sums = [0, 0, 0];
    for (let i = 0; i < length; i++) {
      const value = row[i] ?? 0;
      const a = i >= channels ? (row[i - channels] ?? 0) : 0;
      const b = above[i] ?? 0;
      const c = i >= channels ? (above[i - channels] ?? 0) : 0;
      const pa = Math.abs(b - c);
      const pb = Math.abs(a - c);
      const pc = Math.abs(a + b - 2 * c);
      const paeth = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      const left = (value - a) & 255;
      const up = (value - b) & 255;
      const mixed = (value - paeth) & 255;
      tries[0][i] = left;
      tries[1][i] = up;
      tries[2][i] = mixed;
      sums[0] = (sums[0] ?? 0) + (left < 128 ? left : 256 - left);
      sums[1] = (sums[1] ?? 0) + (up < 128 ? up : 256 - up);
      sums[2] = (sums[2] ?? 0) + (mixed < 128 ? mixed : 256 - mixed);
    }
    const best = sums.indexOf(Math.min(...sums)) as 0 | 1 | 2;
    raw[y * (length + 1)] = [1, 2, 4][best] ?? 0;
    raw.set(tries[best], y * (length + 1) + 1);
    [above, row] = [row, above];
  }

  const header = new Uint8Array(13);
  const view = new DataView(header.buffer);
  view.setUint32(0, width);
  view.setUint32(4, height);
  header[8] = 8;
  header[9] = colorType;
  const chunk = (type: string, body: Uint8Array) => {
    const out = new Uint8Array(body.length + 12);
    const outView = new DataView(out.buffer);
    outView.setUint32(0, body.length);
    for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
    out.set(body, 8);
    outView.setUint32(8 + body.length, crc32(out.subarray(4, 8 + body.length)));
    return out;
  };
  const parts = [
    Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a),
    chunk("IHDR", header),
    chunk("IDAT", deflate(raw)),
    chunk("IEND", new Uint8Array(0)),
  ];
  const png = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) {
    png.set(part, at);
    at += part.length;
  }
  return png;
}

// ---- Results ----------------------------------------------------------------------------------

export const isTiny = (image: { width: number; height: number }) =>
  image.width < TINY && image.height < TINY;

/** `report.pdf` gives `report-page-3-image-2.jpg`: the second picture first met on page 3. */
export function imageNames(
  pdf: string,
  images: readonly { page: number; type: ImageType }[],
): string[] {
  const stem = stemOf(pdf);
  const counts = new Map<number, number>();
  return images.map(({ page, type }) => {
    const number = (counts.get(page) ?? 0) + 1;
    counts.set(page, number);
    return `${stem}-page-${page}-image-${number}.${type}`;
  });
}

export function zipName(pdf: string): string {
  return `${stemOf(pdf)}-images.zip`;
}

const stemOf = (pdf: string) => pdf.replace(/\.pdf$/i, "").trim() || "document";
