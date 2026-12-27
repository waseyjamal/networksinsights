// Pure logic of "GIF Compressor": the file rules, the levels, the settings of a custom job, the
// steps tried to reach a size, and the words of the result, with no DOM, no network and no
// top-level statements (docs/tool-contract.md). gif-read.ts reads the file, gif-write.ts packs it
// and compress.ts does the work; worker.ts runs them with gifenc's choice of colours (ADR 0091).

import { safeFilename } from "@networksinsights/tool-sdk/download";
import type { Settings } from "./compress";
import type { Gif } from "./gif-read";

export const LIMITS = {
  /** 50 MB per GIF. */
  maxInputBytes: 50 * 1024 * 1024,
  maxFiles: 1,
  /** Pixels in one frame: 4,000 by 4,000. */
  maxPixels: 16_000_000,
  maxFrames: 3000,
  minWidth: 16,
  maxLoss: 40,
  minColours: 4,
  maxColours: 256,
  maxStep: 4,
  minTargetKb: 10,
  maxTargetKb: 50 * 1024,
} as const;

export const MODES = ["light", "medium", "strong", "target", "custom"] as const;
export type Mode = (typeof MODES)[number];

/** The parts of a job a visitor sets, with the size as a share of the original. */
export interface Recipe {
  loss: number;
  colours: number;
  scale: number;
  step: number;
}

export const LEVELS: Readonly<Record<"light" | "medium" | "strong", Recipe>> = {
  light: { loss: 8, colours: 256, scale: 1, step: 1 },
  medium: { loss: 16, colours: 128, scale: 1, step: 1 },
  strong: { loss: 24, colours: 64, scale: 1, step: 1 },
};

/** What is tried to reach a size, from hardly visible to very visible. */
export const LADDER: readonly Recipe[] = [
  { loss: 0, colours: 256, scale: 1, step: 1 },
  LEVELS.light,
  { loss: 12, colours: 192, scale: 1, step: 1 },
  LEVELS.medium,
  LEVELS.strong,
  { loss: 24, colours: 64, scale: 0.8, step: 1 },
  { loss: 24, colours: 64, scale: 0.65, step: 1 },
  { loss: 24, colours: 64, scale: 0.65, step: 2 },
  { loss: 26, colours: 48, scale: 0.5, step: 2 },
  { loss: 28, colours: 32, scale: 0.4, step: 2 },
  { loss: 30, colours: 32, scale: 0.3, step: 3 },
];

/** Kept for the manifest's input schema: the choices a visitor makes. */
export interface Input {
  mode: Mode;
  loss: number;
  colours: number;
  width: number;
  step: number;
  targetKb: number;
}

export interface GifFacts {
  width: number;
  height: number;
  frames: number;
  seconds: number;
  cut: boolean;
}

export type Job = { kind: "read"; file: Blob } | { kind: "compress"; file: Blob; input: Input };

export type JobResult =
  | { kind: "read"; facts: GifFacts }
  | {
      kind: "compress";
      /** Null when nothing smaller than the original came out. */
      blob: Blob | null;
      width: number;
      height: number;
      frames: number;
      recipe: Recipe;
      /** For a wanted size: whether it was reached. */
      reached: boolean;
    };

export const MESSAGES = {
  notGif: "This file is not a GIF. Choose a .gif file.",
  tooLarge: (limit: string) => `This file is larger than ${limit}.`,
  unreadable: "This GIF could not be read. It may be damaged.",
  noFrames: "This GIF has no picture in it that can be read.",
  tooBig: "This GIF is larger than 16 million pixels a frame, which is too much for this tool.",
  tooMany: `This GIF has more than ${LIMITS.maxFrames.toLocaleString("en")} frames, which is too many for this tool.`,
  cut: "This GIF ends in the middle of a frame. The whole frames before that are used.",
  range: (label: string, min: number, max: number) =>
    `${label} must be a whole number from ${min} to ${max.toLocaleString("en")}.`,
  notSmaller:
    "Nothing smaller came out with these settings, so there is no new file: your GIF is already packed well. Try a stronger level, a smaller width or fewer frames.",
  notReached: (target: string) =>
    `${target} could not be reached. This is the smallest this tool makes of it.`,
  failed: "The GIF could not be compressed.",
} as const;

export function checkFile(file: { name: string; type: string; size: number }): string | null {
  const known = file.type === "image/gif" || (file.type === "" && /\.gif$/i.test(file.name));
  if (!known) return MESSAGES.notGif;
  if (file.size > LIMITS.maxInputBytes) return MESSAGES.tooLarge(formatSize(LIMITS.maxInputBytes));
  return null;
}

/** Why the tool does not take this GIF, or null. Asked before any picture is unpacked. */
export function checkGif(gif: Gif | null): string | null {
  if (!gif) return MESSAGES.unreadable;
  if (gif.frames.length === 0) return MESSAGES.noFrames;
  if (gif.frames.length > LIMITS.maxFrames) return MESSAGES.tooMany;
  const sizes = [gif, ...gif.frames].map((one) => one.width * one.height);
  if (sizes.some((size) => size > LIMITS.maxPixels)) return MESSAGES.tooBig;
  if (gif.width * gif.height === 0) return MESSAGES.unreadable;
  return null;
}

export const factsOf = (gif: Gif): GifFacts => ({
  width: gif.width,
  height: gif.height,
  frames: gif.frames.length,
  seconds: gif.frames.reduce((sum, frame) => sum + frame.delay, 0) / 100,
  cut: gif.cut,
});

/** The problems with a custom job or a wanted size, by field. */
export function checkInput(input: Input, facts: GifFacts) {
  const problems: Partial<Record<"loss" | "colours" | "width" | "step" | "targetKb", string>> = {};
  const check = (key: keyof typeof problems, label: string, min: number, max: number) => {
    const value = input[key];
    if (!Number.isInteger(value) || value < min || value > max)
      problems[key] = MESSAGES.range(label, min, max);
  };
  if (input.mode === "target")
    check("targetKb", "The size in KB", LIMITS.minTargetKb, LIMITS.maxTargetKb);
  if (input.mode === "custom") {
    check("loss", "Loss", 0, LIMITS.maxLoss);
    check("colours", "Colours", LIMITS.minColours, LIMITS.maxColours);
    check("width", "Width", Math.min(LIMITS.minWidth, facts.width), facts.width);
    check("step", "Frames", 1, LIMITS.maxStep);
  }
  return problems;
}

/** The recipe of a level or a custom job; a wanted size has none yet. */
export function recipeFor(input: Input, facts: GifFacts): Recipe | null {
  if (input.mode === "target") return null;
  if (input.mode !== "custom") return LEVELS[input.mode];
  const { loss, colours, step } = input;
  return { loss, colours, step, scale: input.width / facts.width };
}

export function settingsFor(recipe: Recipe, facts: GifFacts): Settings {
  return {
    loss: recipe.loss,
    colours: recipe.colours,
    step: recipe.step,
    width: Math.max(1, Math.round(facts.width * recipe.scale)),
    height: Math.max(1, Math.round(facts.height * recipe.scale)),
  };
}

/**
 * The gentlest step of the ladder that `fits`, asked at most four times: the steps get smaller
 * and smaller files, so half of what is left is ruled out each time. The last step when none fits.
 */
export function gentlest<T>(
  steps: number,
  fits: (step: number) => T | null,
): {
  step: number;
  value: T | null;
} {
  let low = 0;
  let high = steps - 1;
  let found: { step: number; value: T } | null = null;
  while (low <= high) {
    const middle = (low + high) >> 1;
    const value = fits(middle);
    if (value === null) low = middle + 1;
    else {
      found = { step: middle, value };
      high = middle - 1;
    }
  }
  return found ?? { step: steps - 1, value: null };
}

/** What was done to the pictures, in words. */
export function describeRecipe(recipe: Recipe): string {
  const parts = [recipe.loss === 0 ? "exact colours packed again" : `loss ${recipe.loss}`];
  parts.push(`up to ${recipe.colours} colours`);
  if (recipe.scale < 1) parts.push(`${Math.round(recipe.scale * 100)}% of the size`);
  if (recipe.step > 1) parts.push(`every ${ordinal(recipe.step)} frame`);
  return parts.join(", ");
}

const ordinal = (n: number) => (n === 2 ? "2nd" : n === 3 ? "3rd" : `${n}th`);

/** "Smaller by 47%". */
export const saved = (before: number, after: number) =>
  `${Math.max(0, Math.round((1 - after / before) * 100))}%`;

/** `cat.gif` becomes `cat-small.gif`. */
export function outputName(name: string): string {
  return safeFilename(`${name.replace(/\.[^.]*$/, "").trim() || "animation"}-small.gif`);
}

export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} ${bytes === 1 ? "byte" : "bytes"}`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb < 10 ? kb.toFixed(1) : Math.round(kb)} KB`;
  const mb = kb / 1024;
  return `${mb < 10 ? mb.toFixed(1) : Math.round(mb)} MB`;
}
