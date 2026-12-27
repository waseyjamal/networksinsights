// Pure logic of "Resize Video for Reels, Shorts & YouTube": the shapes, how a video is placed in
// one (cropped, or whole over a blurred or plain background), and the checks of a typed size, with
// no DOM, no network and no top-level statements (docs/tool-contract.md). The video rules are
// shared (ADR 0091); worker.ts draws every frame with Mediabunny and WebCodecs (ADR 0061).

import { even, type Offer, type VideoProbe } from "@networksinsights/tool-sdk/video";

export const LIMITS = {
  /** 500 MB per video. The new file is built in memory. */
  maxInputBytes: 500 * 1024 * 1024,
  maxFiles: 1,
  maxSeconds: 600,
  minSide: 128,
  maxSide: 1920,
  /** Pixels in a frame: 1920 by 1080, the most H.264 level 4 encoders promise. */
  maxPixels: 1920 * 1088,
  previewSide: 640,
} as const;

export const SHAPES = {
  tall: { label: "9:16 vertical: Reels, Shorts, Stories, TikTok", width: 1080, height: 1920 },
  portrait: { label: "4:5 portrait: Instagram and Facebook feed", width: 1080, height: 1350 },
  square: { label: "1:1 square", width: 1080, height: 1080 },
  wide: { label: "16:9 landscape: YouTube", width: 1920, height: 1080 },
  custom: { label: "My own size", width: 0, height: 0 },
} as const;
export type Shape = keyof typeof SHAPES;
export const SHAPE_IDS = ["tall", "portrait", "square", "wide", "custom"] as const;

export const FILLS = ["blur", "colour", "crop"] as const;
export type Fill = (typeof FILLS)[number];

export const FILL_LABELS: Record<Fill, string> = {
  blur: "Show all of it, over a blurred copy",
  colour: "Show all of it, over a plain colour",
  crop: "Fill the shape and crop what is over",
};

export const QUALITIES = { full: 1, light: 2 / 3 } as const;
export type Quality = keyof typeof QUALITIES;

/** Kept for the manifest's input schema: the choices a visitor makes. */
export interface Input {
  shape: Shape;
  width: number;
  height: number;
  quality: Quality;
  fill: Fill;
  colour: string;
  /** Which part a crop keeps: 0 is the left or the top, 100 the right or the bottom. */
  position: number;
}

export interface Look {
  fill: Fill;
  colour: string;
  position: number;
}

export type Job =
  | { kind: "probe"; file: Blob }
  | {
      kind: "frame";
      id: number;
      file: Blob;
      at: number;
      /** The size of the original, and of the preview. */
      source: Size;
      size: Size;
      look: Look;
    }
  | { kind: "resize"; file: Blob; source: Size; size: Size; look: Look; offer: Offer };

export type JobResult =
  | { kind: "probe"; probe: VideoProbe }
  | { kind: "frame"; image: ImageBitmap }
  | { kind: "resize"; blob: Blob; durationSeconds: number; width: number; height: number };

export const MESSAGES = {
  side: `Type whole numbers from ${LIMITS.minSide} to ${LIMITS.maxSide}.`,
  pixels:
    "This is more than browsers reliably encode. Keep width times height within 1920 × 1080, for example 1440 × 1440.",
  position: "Type a number from 0 to 100.",
  noCanvas:
    "Your browser cannot draw video pictures in the background, which this tool needs. A recent Chrome, Edge or Firefox on a computer can.",
  noEncoder:
    "Your browser cannot write a video of this size. Try a smaller size, or a recent Chrome or Edge on a computer.",
  failed: "This video could not be resized.",
} as const;

export interface Size {
  width: number;
  height: number;
}

/** The size of the new video, or null while a typed size is not valid. */
export function sizeFor(input: Pick<Input, "shape" | "width" | "height" | "quality">): Size | null {
  if (input.shape === "custom") {
    return checkSize(input.width, input.height) === null
      ? { width: even(input.width), height: even(input.height) }
      : null;
  }
  const { width, height } = SHAPES[input.shape];
  const scale = QUALITIES[input.quality];
  return { width: even(width * scale), height: even(height * scale) };
}

export function checkSize(width: number, height: number): string | null {
  for (const side of [width, height])
    if (!Number.isInteger(side) || side < LIMITS.minSide || side > LIMITS.maxSide)
      return MESSAGES.side;
  return width * height > LIMITS.maxPixels ? MESSAGES.pixels : null;
}

export interface Rect extends Size {
  x: number;
  y: number;
}

/** From which part of the original to which part of the new picture. */
export interface Placement {
  from: Rect;
  to: Rect;
}

/** The part of the original that fills all of the new shape, nothing empty. */
export function cover(source: Size, size: Size, position = 50): Placement {
  const scale = Math.max(size.width / source.width, size.height / source.height);
  const width = Math.min(source.width, size.width / scale);
  const height = Math.min(source.height, size.height / scale);
  const share = position / 100;
  return {
    from: {
      x: (source.width - width) * share,
      y: (source.height - height) * share,
      width,
      height,
    },
    to: { x: 0, y: 0, ...size },
  };
}

/** All of the original, as large as it goes, in the middle of the new shape. */
export function contain(source: Size, size: Size): Placement {
  const scale = Math.min(size.width / source.width, size.height / source.height);
  // Whole pixels, and at least one, so the edges stay sharp.
  const width = Math.max(1, Math.round(source.width * scale));
  const height = Math.max(1, Math.round(source.height * scale));
  return {
    from: { x: 0, y: 0, ...source },
    to: {
      x: Math.round((size.width - width) / 2),
      y: Math.round((size.height - height) / 2),
      width,
      height,
    },
  };
}

/** Which way a crop can move: null when the original already has the new shape. */
export function cropDirection(source: Size, size: Size): "across" | "down" | null {
  const { from } = cover(source, size);
  if (source.width - from.width >= 2) return "across";
  if (source.height - from.height >= 2) return "down";
  return null;
}

/** What the visitor should know about the picture, in one line. */
export function describePlan(source: Size, size: Size, fill: Fill): string {
  const start = `The new video will be ${size.width} × ${size.height}.`;
  const direction = cropDirection(source, size);
  const placed = fill === "crop" ? cover(source, size) : contain(source, size);
  const scale = placed.to.width / placed.from.width;
  const parts = [start];
  if (direction === null)
    parts.push("Your video already has this shape, so nothing is cut or added.");
  else if (fill === "crop") {
    const shown = (placed.from.width * placed.from.height) / (source.width * source.height);
    parts.push(`${Math.round(shown * 100)}% of each picture stays visible.`);
  } else parts.push("All of each picture stays visible.");
  if (scale > 1.05)
    parts.push(
      `The picture is enlarged ${(Math.round(scale * 10) / 10).toFixed(1)} times, which cannot add detail.`,
    );
  return parts.join(" ");
}

/** The five moments the preview can show, as shares of the video's length. */
export const MOMENTS = [0.1, 0.3, 0.5, 0.7, 0.9] as const;

export function previewSize({ width, height }: Size): Size {
  const scale = Math.min(1, LIMITS.previewSide / Math.max(width, height));
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}
