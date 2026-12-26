// Pure logic of "HEIC to JPG": the file rules, the size of a photo read from its HEIF boxes before
// anything is decoded, the output names and the alpha flattening for JPG, with no DOM, no network
// and no top-level statements (docs/tool-contract.md, "logic.ts: what pure means"). worker.ts
// decodes the photo with libheif (ADR 0060).

import { safeFilename } from "@networksinsights/tool-sdk/download";
import { type HeifInfo, LIBHEIF_ASSETS, readHeifInfo } from "@networksinsights/tool-sdk/heif";

// Shared with every tool that opens a HEIC photo (ADR 0099).
export { type HeifInfo, LIBHEIF_ASSETS, readHeifInfo };

/** The limits the manifest declares and the page enforces: one source for both. */
export const LIMITS = {
  /** 50 MB per file. */
  maxInputBytes: 50 * 1024 * 1024,
  maxFiles: 20,
} as const;

/**
 * The most pixels one photo may have: 50 megapixels, so a 48 megapixel iPhone photo fits. Decoded,
 * a photo takes four bytes a pixel, so this keeps one photo near 200 MB of memory.
 */
export const MAX_PIXELS = 50_000_000;

export const OUTPUT_FORMATS = {
  jpg: { mime: "image/jpeg", label: "JPG", extension: "jpg" },
  png: { mime: "image/png", label: "PNG", extension: "png" },
} as const;

export type OutputFormat = keyof typeof OUTPUT_FORMATS;

export const QUALITIES = {
  high: { label: "High (92%)", value: 0.92 },
  balanced: { label: "Balanced (80%)", value: 0.8 },
  small: { label: "Smallest (60%)", value: 0.6 },
} as const;

export type Quality = keyof typeof QUALITIES;

/** Kept for the manifest's input schema: the choices a visitor makes. */
export interface Input {
  format: OutputFormat;
  quality: Quality;
}

/** What the page sends the worker. */
export interface Job {
  file: Blob;
  format: OutputFormat;
  quality: Quality;
}

export interface JobResult {
  blob: Blob;
  width: number;
  height: number;
}

export const MESSAGES = {
  notHeic: "This file is not a HEIC or HEIF photo.",
  tooLarge: (limit: string) => `This file is larger than ${limit}.`,
  tooManyFiles: (count: number) => `Only ${count} files can be converted at once.`,
  tooManyPixels: (width: number, height: number) =>
    `This photo is ${width.toLocaleString("en-US")} × ${height.toLocaleString("en-US")} pixels, more than the ${MAX_PIXELS / 1_000_000} megapixels this tool can hold in memory.`,
  unreadable:
    "This photo could not be read. It may be damaged, or use a kind of HEIF this tool cannot decode.",
  failed: "The browser could not write the picture.",
} as const;

const MEDIA_TYPES = new Set([
  "image/heic",
  "image/heif",
  "image/heic-sequence",
  "image/heif-sequence",
]);

/** HEIC or HEIF by media type or, when the browser gave none or a generic one, by extension. */
export function isHeicFile(file: { name: string; type: string }): boolean {
  if (MEDIA_TYPES.has(file.type.toLowerCase())) return true;
  if (file.type !== "" && file.type !== "application/octet-stream") return false;
  return /\.(heic|heif|hif)$/i.test(file.name);
}

export interface Rejected {
  name: string;
  reason: string;
}

/** Splits added files into the ones taken and the ones refused, never more than the file limit. */
export function checkFiles<F extends { name: string; type: string; size: number }>(
  files: readonly F[],
  already = 0,
): { accepted: F[]; rejected: Rejected[] } {
  const accepted: F[] = [];
  const rejected: Rejected[] = [];
  for (const file of files) {
    if (!isHeicFile(file)) {
      rejected.push({ name: file.name, reason: MESSAGES.notHeic });
    } else if (file.size > LIMITS.maxInputBytes) {
      rejected.push({
        name: file.name,
        reason: MESSAGES.tooLarge(formatSize(LIMITS.maxInputBytes)),
      });
    } else if (already + accepted.length >= LIMITS.maxFiles) {
      rejected.push({ name: file.name, reason: MESSAGES.tooManyFiles(LIMITS.maxFiles) });
    } else {
      accepted.push(file);
    }
  }
  return { accepted, rejected };
}

/** True when a photo of this size may be decoded. Exactly 50 megapixels is allowed. */
export function withinPixelLimit(width: number, height: number): boolean {
  return width > 0 && height > 0 && width * height <= MAX_PIXELS;
}

/**
 * Lays RGBA pixels on white, in place, and makes them opaque: JPG has no transparency, and a
 * transparent pixel would otherwise turn black.
 */
export function flattenOnWhite(data: Uint8ClampedArray): void {
  for (let at = 0; at < data.length; at += 4) {
    const alpha = data[at + 3] ?? 255;
    if (alpha === 255) continue;
    const keep = alpha / 255;
    for (let channel = 0; channel < 3; channel++) {
      data[at + channel] = Math.round((data[at + channel] ?? 0) * keep + 255 * (1 - keep));
    }
    data[at + 3] = 255;
  }
}

/** `IMG_0420.HEIC` as JPG is `IMG_0420.jpg`. */
export function outputName(inputName: string, format: OutputFormat): string {
  const base = inputName.replace(/\.(heic|heif|hif)$/i, "").trim() || "photo";
  const { extension } = OUTPUT_FORMATS[format];
  return safeFilename(`${base}.${extension}`, { extension, fallback: "photo" });
}

/** Bytes as a person reads them, in steps of 1,024: `980 bytes`, `612 KB`, `2.4 MB`. */
export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} ${bytes === 1 ? "byte" : "bytes"}`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb < 10 ? kb.toFixed(1) : Math.round(kb)} KB`;
  const mb = kb / 1024;
  return `${mb < 10 ? mb.toFixed(1) : Math.round(mb)} MB`;
}
