// Pure logic of "Object Remover": the file and size rules, the marks a visitor paints turned into a
// mask, the mask widened a little and handed to the model, and the model's picture kept only
// inside the mask, so no pixel the visitor did not mark can change. No DOM, no network and no
// top-level statements (docs/tool-contract.md, "logic.ts: what pure means"). worker.ts runs
// MI-GAN with ONNX Runtime Web (ADR 0066, ADR 0084).

import {
  joinParts,
  type ModelFile,
  matches,
  toHex,
  totalBytes,
} from "@networksinsights/tool-sdk/model-files";

export { joinParts, matches, toHex };

export const LIMITS = {
  /** 20 MB per file. */
  maxInputBytes: 20 * 1024 * 1024,
  /** A larger picture is scaled down to this many pixels on its longer side before any work. */
  maxSide: 4096,
  /** A picture with more pixels than this is not even decoded: 100 megapixels. */
  maxPixels: 100_000_000,
} as const;

/** The preview is at most this many pixels on its longer side. */
export const PREVIEW_MAX_SIDE = 1200;

/** The marks are widened by this many pixels, so the edge of what was painted is filled too. */
export const GROW = 4;

/** At most this share of the picture may be marked: the fill is made from what is around it. */
export const MAX_MARKED = 0.9;

/** Brush sizes: the brush's radius as a share of the picture's shorter side. */
export const BRUSHES = {
  small: { label: "Small", radius: 0.015 },
  medium: { label: "Medium", radius: 0.03 },
  large: { label: "Large", radius: 0.06 },
} as const;
export type Brush = keyof typeof BRUSHES;

/** Earlier pictures kept for Undo: at most this many, and at most this many bytes in all. */
export const UNDO = { steps: 10, bytes: 256 * 1024 * 1024 } as const;

/** JPG quality when saving. */
export const QUALITY = 0.92;

export const OUTPUT_TYPES = {
  "image/png": { label: "PNG", extension: "png" },
  "image/jpeg": { label: "JPG", extension: "jpg" },
} as const;
export type OutputType = keyof typeof OUTPUT_TYPES;

/**
 * MI-GAN's ONNX pipeline (MIT), served from this site in two byte-exact parts, each under the
 * start of its own SHA-256 (ADR 0084). Kept in step with apps/web/src/config/models.ts and the
 * files by a test.
 */
export const MODEL = {
  parts: [
    {
      url: "/models/migan/fb23aee3b8ebff8c/migan_pipeline_v2.onnx.part1",
      sha256: "fb23aee3b8ebff8c3167b26ee56483a139e572a88f0d274e919407af66cb9c65",
      bytes: 14_039_591,
    },
    {
      url: "/models/migan/06bb595c739c4102/migan_pipeline_v2.onnx.part2",
      sha256: "06bb595c739c4102d031838bb85726486658c1e7072cba9bcef1ccdbf832ce7c",
      bytes: 14_039_590,
    },
  ],
  /** The model the parts make, byte for byte as published. */
  model: {
    sha256: "6f1f3530a1a2324b19752018ce756088b07973cda8d7d890034ace5c8a48c40b",
    bytes: 28_079_181,
  },
} as const satisfies { parts: readonly ModelFile[]; model: { sha256: string; bytes: number } };

export const ENGINE = {
  base: "/vendor/onnxruntime-web/1.30.0/",
  mjs: "ort-wasm-simd-threaded.mjs",
  wasm: "ort-wasm-simd-threaded.wasm",
  /** Both files together, as served. */
  bytes: 14_264_278,
} as const;

/** What the first removal downloads: the model's parts. */
export const modelBytes = () => totalBytes(MODEL.parts);

/** Kept for the manifest's input schema. */
export interface Input {
  brush: Brush;
  output: OutputType;
}

/** A point on the picture, as shares of its width and height (0 to 1 from the top left). */
export interface Point {
  x: number;
  y: number;
}

/** A box on the picture, as shares of its width and height. */
export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** One thing the visitor marked: a brush stroke or a box. */
export type Mark = { kind: "brush"; points: Point[]; brush: Brush } | ({ kind: "box" } & Box);

/** What the page sends the worker: the picture as RGBA and the mask, 1 where marked. */
export interface Job {
  pixels: Uint8ClampedArray;
  width: number;
  height: number;
  mask: Uint8Array;
}

export interface JobResult {
  pixels: Uint8ClampedArray;
}

export const ACCEPTED_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;

export const MESSAGES = {
  notImage: "This file is not a JPG, PNG or WebP picture.",
  tooLarge: (limit: string) => `This file is larger than ${limit}.`,
  tooManyPixels: `This picture has more than ${LIMITS.maxPixels / 1_000_000} megapixels.`,
  unreadable: "This picture could not be read. It may be damaged.",
  nothingMarked: "Paint over what you want to remove first, or add a box.",
  tooMuchMarked: `Leave at least ${Math.round((1 - MAX_MARKED) * 100)}% of the picture unmarked: the fill is made from what is around the marks.`,
  badBox:
    "Give the box a left and top inside the picture and a width and height of at least 1 pixel.",
  outOfMemory: "This picture is too large for this device's memory. Try a smaller picture.",
  modelFailed: "The model could not be loaded. Check your connection, then try again.",
  failed: "The object could not be removed.",
} as const;

/** Null when the file can be tried, or why not. */
export function checkFile(file: { name: string; type: string; size: number }): string | null {
  const type = file.type.toLowerCase();
  const byName = /\.(jpe?g|png|webp)$/i.test(file.name);
  if (!(ACCEPTED_TYPES as readonly string[]).includes(type) && !(type === "" && byName)) {
    return MESSAGES.notImage;
  }
  if (file.size > LIMITS.maxInputBytes) return MESSAGES.tooLarge(formatSize(LIMITS.maxInputBytes));
  return null;
}

/** Null when a decoded picture can be worked on, or why not. */
export function checkPixels(width: number, height: number): string | null {
  if (width < 1 || height < 1) return MESSAGES.unreadable;
  if (width * height > LIMITS.maxPixels) return MESSAGES.tooManyPixels;
  return null;
}

/** The size the picture is worked at: its own, or scaled so its longer side is 4,096 pixels. */
export function workSize(width: number, height: number): { width: number; height: number } {
  return fit(width, height, LIMITS.maxSide);
}

/** The preview size: at most 1,200 pixels on the longer side, never larger than the picture. */
export function previewSize(width: number, height: number): { width: number; height: number } {
  return fit(width, height, PREVIEW_MAX_SIDE);
}

function fit(width: number, height: number, side: number) {
  const scale = Math.min(1, side / Math.max(width, height));
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

/** The brush's radius in pixels on a picture of this size, at least 1. */
export function brushRadius(brush: Brush, width: number, height: number): number {
  return Math.max(1, Math.round(BRUSHES[brush].radius * Math.min(width, height)));
}

const clamp = (value: number) => Math.min(1, Math.max(0, value));

/** The box a drag in box mode makes: the corners of the stroke, kept on the picture. */
export function boxFromStroke(points: readonly Point[]): Box | null {
  if (points.length === 0) return null;
  const xs = points.map((point) => clamp(point.x));
  const ys = points.map((point) => clamp(point.y));
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  const width = Math.max(...xs) - x;
  const height = Math.max(...ys) - y;
  if (width <= 0 || height <= 0) return null;
  return { x, y, width, height };
}

/**
 * The box typed in pixels, as shares of the picture, cut to the picture's edges; null when it is
 * not a number, starts outside the picture or is under 1 pixel.
 */
export function boxFromPixels(
  left: number,
  top: number,
  boxWidth: number,
  boxHeight: number,
  width: number,
  height: number,
): Box | null {
  const values = [left, top, boxWidth, boxHeight];
  if (!values.every(Number.isFinite)) return null;
  if (left < 0 || top < 0 || left >= width || top >= height) return null;
  const right = Math.min(width, left + boxWidth);
  const bottom = Math.min(height, top + boxHeight);
  if (right - left < 1 || bottom - top < 1) return null;
  return {
    x: left / width,
    y: top / height,
    width: (right - left) / width,
    height: (bottom - top) / height,
  };
}

/** Marks a disc, or a stroke of round ends between two points, on the mask. */
export function paintSegment(
  mask: Uint8Array,
  width: number,
  height: number,
  from: { x: number; y: number },
  to: { x: number; y: number },
  radius: number,
): void {
  const left = Math.max(0, Math.floor(Math.min(from.x, to.x) - radius));
  const right = Math.min(width - 1, Math.ceil(Math.max(from.x, to.x) + radius));
  const top = Math.max(0, Math.floor(Math.min(from.y, to.y) - radius));
  const bottom = Math.min(height - 1, Math.ceil(Math.max(from.y, to.y) + radius));
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const length = dx * dx + dy * dy;
  const limit = radius * radius;
  for (let y = top; y <= bottom; y++) {
    for (let x = left; x <= right; x++) {
      // The pixel's centre, and the nearest point of the segment to it.
      const px = x + 0.5;
      const py = y + 0.5;
      const t =
        length === 0
          ? 0
          : Math.min(1, Math.max(0, ((px - from.x) * dx + (py - from.y) * dy) / length));
      const ex = px - (from.x + t * dx);
      const ey = py - (from.y + t * dy);
      if (ex * ex + ey * ey <= limit) mask[y * width + x] = 1;
    }
  }
}

/** Marks every pixel whose centre is inside the box. */
export function paintBox(mask: Uint8Array, width: number, height: number, box: Box): void {
  const left = Math.max(0, Math.round(box.x * width));
  const top = Math.max(0, Math.round(box.y * height));
  const right = Math.min(width, Math.round((box.x + box.width) * width));
  const bottom = Math.min(height, Math.round((box.y + box.height) * height));
  for (let y = top; y < bottom; y++) mask.fill(1, y * width + left, y * width + right);
}

/** The mask of a picture of this size: 1 where any mark covers the pixel, 0 elsewhere. */
export function paintMarks(marks: readonly Mark[], width: number, height: number): Uint8Array {
  const mask = new Uint8Array(width * height);
  for (const mark of marks) {
    if (mark.kind === "box") {
      paintBox(mask, width, height, mark);
      continue;
    }
    const radius = brushRadius(mark.brush, width, height);
    const points = mark.points.map((point) => ({ x: point.x * width, y: point.y * height }));
    const [first] = points;
    if (!first) continue;
    if (points.length === 1) paintSegment(mask, width, height, first, first, radius);
    for (let i = 1; i < points.length; i++) {
      const from = points[i - 1] ?? first;
      const to = points[i] ?? first;
      paintSegment(mask, width, height, from, to, radius);
    }
  }
  return mask;
}

/** The share of the picture the mask covers, 0 to 1. */
export function markedShare(mask: Uint8Array): number {
  if (mask.length === 0) return 0;
  let marked = 0;
  for (const value of mask) marked += value ? 1 : 0;
  return marked / mask.length;
}

/** Null when the mask can be filled, or why not. */
export function checkMask(mask: Uint8Array): string | null {
  const share = markedShare(mask);
  if (share === 0) return MESSAGES.nothingMarked;
  if (share > MAX_MARKED) return MESSAGES.tooMuchMarked;
  return null;
}

/**
 * The mask widened by `radius` pixels in every direction (a square around each marked pixel), so a
 * stroke that stops just short of an object's edge still covers it. Two passes of running counts.
 */
export function grow(mask: Uint8Array, width: number, height: number, radius: number): Uint8Array {
  if (radius <= 0) return mask.slice();
  const across = new Uint8Array(mask.length);
  for (let y = 0; y < height; y++) {
    const row = y * width;
    let count = 0;
    for (let x = 0; x < Math.min(radius, width); x++) count += mask[row + x] ? 1 : 0;
    for (let x = 0; x < width; x++) {
      const enter = x + radius;
      const leave = x - radius - 1;
      if (enter < width) count += mask[row + enter] ? 1 : 0;
      if (leave >= 0) count -= mask[row + leave] ? 1 : 0;
      across[row + x] = count > 0 ? 1 : 0;
    }
  }
  const out = new Uint8Array(mask.length);
  for (let x = 0; x < width; x++) {
    let count = 0;
    for (let y = 0; y < Math.min(radius, height); y++) count += across[y * width + x] ?? 0;
    for (let y = 0; y < height; y++) {
      const enter = y + radius;
      const leave = y - radius - 1;
      if (enter < height) count += across[enter * width + x] ?? 0;
      if (leave >= 0) count -= across[leave * width + x] ?? 0;
      out[y * width + x] = count > 0 ? 1 : 0;
    }
  }
  return out;
}

/**
 * What MI-GAN's pipeline takes: the picture as RGB planes of 8-bit values, shape [1, 3, h, w], and
 * its mask as one plane, shape [1, 1, h, w], with 255 where the picture is kept and 0 where it is
 * filled.
 */
export function modelInputs(
  rgba: Uint8ClampedArray,
  mask: Uint8Array,
  width: number,
  height: number,
): { image: Uint8Array; mask: Uint8Array } {
  const plane = width * height;
  const image = new Uint8Array(3 * plane);
  const keep = new Uint8Array(plane);
  for (let i = 0; i < plane; i++) {
    image[i] = rgba[i * 4] ?? 0;
    image[plane + i] = rgba[i * 4 + 1] ?? 0;
    image[2 * plane + i] = rgba[i * 4 + 2] ?? 0;
    keep[i] = mask[i] ? 0 : 255;
  }
  return { image, mask: keep };
}

/**
 * The picture with the model's colours inside the mask and its own pixels, untouched, everywhere
 * else. The model also redraws a margin around the hole; that margin is thrown away here. Alpha is
 * always the picture's own.
 */
export function composite(
  rgba: Uint8ClampedArray,
  filled: Uint8Array,
  mask: Uint8Array,
  width: number,
  height: number,
): Uint8ClampedArray {
  const plane = width * height;
  const out = rgba.slice();
  for (let i = 0; i < plane; i++) {
    if (!mask[i]) continue;
    out[i * 4] = filled[i] ?? 0;
    out[i * 4 + 1] = filled[plane + i] ?? 0;
    out[i * 4 + 2] = filled[2 * plane + i] ?? 0;
  }
  return out;
}

/** The mask as RGBA for the preview's overlay: opaque where marked, clear elsewhere. */
export function maskPixels(mask: Uint8Array): Uint8ClampedArray {
  const out = new Uint8ClampedArray(mask.length * 4);
  for (let i = 0; i < mask.length; i++) if (mask[i]) out[i * 4 + 3] = 255;
  return out;
}

/** How many earlier pictures of this size Undo keeps: at least one, within the memory allowed. */
export function undoSteps(width: number, height: number): number {
  const fit = Math.floor(UNDO.bytes / Math.max(1, width * height * 4));
  return Math.max(1, Math.min(UNDO.steps, fit));
}

/** True when the error is the browser or the engine running out of memory. */
export function isOutOfMemory(error: unknown): boolean {
  if (error instanceof RangeError) return true;
  const text = error instanceof Error ? `${error.name} ${error.message}` : String(error);
  return /out of memory|memory access out of bounds|cannot allocate|failed to allocate|allocation fail|could not allocate|Array buffer allocation|OOM|bad_alloc/i.test(
    text,
  );
}

export function outputName(name: string, type: OutputType): string {
  const base = name.replace(/\.[a-z0-9]{1,5}$/i, "").trim() || "picture";
  return `${base}-edited.${OUTPUT_TYPES[type].extension}`;
}

export function formatSize(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1).replace(/\.0$/, "")} MB`;
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${bytes} bytes`;
}

export function formatDimensions(width: number, height: number): string {
  return `${width.toLocaleString("en-US")} × ${height.toLocaleString("en-US")} pixels`;
}
