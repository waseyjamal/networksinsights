// Makes a GIF smaller (ADR 0091), one frame at a time so that a long GIF is never held in memory
// as pictures: smaller pictures, fewer frames, fewer colours, only what changed, and lossy packing
// (gif-write.ts). Choosing the colours of a busy frame is done by the function worker.ts hands in,
// gifenc's `quantize` (ADR 0061). Pure.

import { createPlayer, type Gif } from "./gif-read";
import { createBytes, writeFrame, writeHeader } from "./gif-write";

export interface Settings {
  /** How far a colour may move, from 0 (exact) to 40. */
  loss: number;
  /** The most colours in a frame, the see-through one included. */
  colours: number;
  width: number;
  height: number;
  /** Keep one frame of every `step`. The time of the others is added to it. */
  step: number;
}

/** What looking through the whole GIF once tells. */
export interface Survey {
  /** Every colour the GIF shows, as red, green, blue, when there are 255 or fewer; else null. */
  colours: Uint8Array | null;
  /** Some pixels are see-through. */
  seeThrough: boolean;
  /** Some pixels turn see-through again, so every frame has to be cleared before the next. */
  clears: boolean;
}

export type Quantize = (rgba: Uint8ClampedArray, colours: number) => ArrayLike<number>[];

/** Called after each frame with the number done. Throw from it to stop. */
export type Step = (done: number) => void;

export function survey(bytes: Uint8Array, gif: Gif, step?: Step): Survey {
  const player = createPlayer(bytes, gif);
  const pixels = gif.width * gif.height;
  const before = new Uint8Array(pixels);
  const seen = new Set<number>();
  let many = false;
  let seeThrough = false;
  let clears = false;
  let last = -1;
  for (let index = 0; ; index++) {
    const picture = player.next();
    if (!picture) break;
    for (let i = 0, at = 0; i < pixels; i++, at += 4) {
      if (picture[at + 3] === 0) {
        seeThrough = true;
        if (before[i]) clears = true;
        before[i] = 0;
        continue;
      }
      before[i] = 1;
      if (many) continue;
      const rgb =
        ((picture[at] ?? 0) << 16) | ((picture[at + 1] ?? 0) << 8) | (picture[at + 2] ?? 0);
      if (rgb === last) continue;
      last = rgb;
      seen.add(rgb);
      if (seen.size > 255) many = true;
    }
    step?.(index + 1);
  }
  return { colours: many ? null : paletteOf(seen), seeThrough, clears };
}

function paletteOf(colours: Iterable<number>): Uint8Array {
  return Uint8Array.from([...colours].flatMap((rgb) => [rgb >> 16, (rgb >> 8) & 255, rgb & 255]));
}

/** For each output place, the input places it covers and how much of each: an even average. */
function coverage(from: number, to: number) {
  return Array.from({ length: to }, (_, i) => {
    const start = (i * from) / to;
    const end = ((i + 1) * from) / to;
    const parts: { at: number; weight: number }[] = [];
    for (let at = Math.floor(start); at < Math.min(from, Math.ceil(end)); at++)
      parts.push({ at, weight: Math.min(end, at + 1) - Math.max(start, at) });
    return parts;
  });
}

/** A resizer from one size to a smaller one. A pixel is see-through when most of it was. */
export function createResizer(width: number, height: number, toWidth: number, toHeight: number) {
  const columns = coverage(width, toWidth);
  const rows = coverage(height, toHeight);
  const narrow = new Float32Array(toWidth * height * 4);
  const out = new Uint8ClampedArray(toWidth * toHeight * 4);
  return (picture: Uint8ClampedArray): Uint8ClampedArray => {
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < toWidth; x++) {
        let r = 0;
        let g = 0;
        let b = 0;
        let a = 0;
        for (const { at, weight } of columns[x] ?? []) {
          const from = (y * width + at) * 4;
          if (picture[from + 3] === 0) continue;
          r += (picture[from] ?? 0) * weight;
          g += (picture[from + 1] ?? 0) * weight;
          b += (picture[from + 2] ?? 0) * weight;
          a += weight;
        }
        narrow.set([r, g, b, a], (y * toWidth + x) * 4);
      }
    }
    const whole = (width / toWidth) * (height / toHeight);
    for (let y = 0; y < toHeight; y++) {
      for (let x = 0; x < toWidth; x++) {
        let r = 0;
        let g = 0;
        let b = 0;
        let a = 0;
        for (const { at, weight } of rows[y] ?? []) {
          const from = (at * toWidth + x) * 4;
          r += (narrow[from] ?? 0) * weight;
          g += (narrow[from + 1] ?? 0) * weight;
          b += (narrow[from + 2] ?? 0) * weight;
          a += (narrow[from + 3] ?? 0) * weight;
        }
        const to = (y * toWidth + x) * 4;
        const visible = a >= whole / 2;
        out[to] = visible ? r / a : 0;
        out[to + 1] = visible ? g / a : 0;
        out[to + 2] = visible ? b / a : 0;
        out[to + 3] = visible ? 255 : 0;
      }
    }
    return out;
  };
}

/** How many pixels of a frame its colours are chosen from. */
const SAMPLE = 16_384;

/** The nearest colour of a palette, remembered for colours that differ by less than 4 levels. */
function createMatcher(palette: Uint8Array) {
  const known = new Int16Array(1 << 18).fill(-1);
  return (r: number, g: number, b: number): number => {
    const key = ((r >> 2) << 12) | ((g >> 2) << 6) | (b >> 2);
    const found = known[key] ?? -1;
    if (found >= 0) return found;
    let best = 0;
    let least = Infinity;
    for (let i = 0; i < palette.length; i += 3) {
      const distance =
        (r - (palette[i] ?? 0)) ** 2 +
        (g - (palette[i + 1] ?? 0)) ** 2 +
        (b - (palette[i + 2] ?? 0)) ** 2;
      if (distance < least) {
        least = distance;
        best = i / 3;
      }
    }
    known[key] = best;
    return best;
  };
}

/** Compresses the GIF with the settings. `limit` stops early: null when the file grows past it. */
export function compressGif(
  bytes: Uint8Array,
  gif: Gif,
  found: Survey,
  settings: Settings,
  quantize: Quantize,
  step?: Step,
  limit = Infinity,
): { bytes: Uint8Array; frames: number } | null {
  const { width, height, loss } = settings;
  const same = width === gif.width && height === gif.height;
  const resize = same ? null : createResizer(gif.width, gif.height, width, height);
  const player = createPlayer(bytes, gif);
  const count = width * height;
  // One palette for the whole GIF when its colours fit as they are, or were asked to.
  const most = settings.colours - 1;
  const exact = same && found.colours !== null && found.colours.length / 3 <= most;
  const shared = exact && found.colours ? withTransparent(found.colours) : null;
  const sharedIndex = shared ? indexOf(shared) : null;

  const out = createBytes();
  writeHeader(out, width, height, gif.loop, shared);
  // The source colour of every pixel when it was last written: comparing with it, not with the
  // last frame, keeps slow fades from being skipped for ever.
  const written = new Uint8ClampedArray(count * 4);
  const close = Math.round(loss / 3);
  let delay = 0;
  let delayAt = -1;
  let delaySoFar = 0;
  let frames = 0;

  const lengthen = (more: number) => {
    // A delay is two bytes: past eleven minutes it stays there.
    delaySoFar = Math.min(65_535, delaySoFar + more);
    out.patch(delayAt, delaySoFar);
  };

  for (let index = 0; index < gif.frames.length; index++) {
    const source = player.next();
    if (!source) break;
    delay += gif.frames[index]?.delay ?? 10;
    const kept = index % settings.step === 0;
    if (!kept) {
      if (delayAt >= 0) lengthen(gif.frames[index]?.delay ?? 10);
      delay = 0;
      step?.(index + 1);
      continue;
    }
    const picture = resize ? resize(source) : source;
    const box = changedBox(picture, written, width, height, close, found.clears, frames === 0);
    if (box === null) {
      lengthen(delay);
      delay = 0;
      step?.(index + 1);
      continue;
    }

    // Colours of the pixels to write; the others are see-through.
    const area = box.width * box.height;
    const used = new Set<number>();
    let hidden = 0;
    const draw = new Uint8Array(area);
    for (let y = 0, i = 0; y < box.height; y++) {
      for (let x = 0; x < box.width; x++, i++) {
        const at = ((box.top + y) * width + box.left + x) * 4;
        const visible = picture[at + 3] !== 0;
        const write =
          visible && (found.clears || frames === 0 || differs(picture, written, at, close));
        if (!write) {
          hidden++;
          continue;
        }
        draw[i] = 1;
        if (!sharedIndex && used.size <= most) used.add(rgbAt(picture, at));
        written[at] = picture[at] ?? 0;
        written[at + 1] = picture[at + 1] ?? 0;
        written[at + 2] = picture[at + 2] ?? 0;
        written[at + 3] = 255;
      }
    }
    let palette: Uint8Array;
    let match: (at: number) => number;
    if (shared && sharedIndex) {
      palette = shared;
      match = (at) => sharedIndex.get(rgbAt(picture, at)) ?? 0;
    } else if (used.size <= most) {
      palette = withTransparent(paletteOf(used));
      const places = indexOf(palette);
      match = (at) => places.get(rgbAt(picture, at)) ?? 0;
    } else {
      const chosen = quantize(sampleOf(picture, box, width, draw), most);
      const flat = new Uint8Array(chosen.length * 3);
      for (const [i, one] of chosen.entries())
        flat.set([one[0] ?? 0, one[1] ?? 0, one[2] ?? 0], i * 3);
      const nearest = createMatcher(flat);
      palette = withTransparent(flat);
      match = (at) => nearest(picture[at] ?? 0, picture[at + 1] ?? 0, picture[at + 2] ?? 0);
    }
    const transparent = palette.length / 3 - 1;
    const pixels = new Uint8Array(area);
    for (let y = 0, i = 0; y < box.height; y++) {
      for (let x = 0; x < box.width; x++, i++)
        pixels[i] = draw[i] ? match(((box.top + y) * width + box.left + x) * 4) : transparent;
    }
    delaySoFar = Math.min(65_535, delay);
    // The delay stands after the marker, the label, the size and the flags of the control block.
    delayAt = out.length + 4;
    writeFrame(out, {
      ...box,
      delay: delaySoFar,
      disposal: found.clears ? 2 : 1,
      transparent: hidden > 0 ? transparent : -1,
      palette,
      own: shared === null,
      pixels,
      loss,
    });
    frames++;
    delay = 0;
    if (out.length > limit) return null;
    step?.(index + 1);
  }
  out.byte(0x3b);
  return { bytes: out.done(), frames };
}

const rgbAt = (picture: Uint8ClampedArray, at: number) =>
  ((picture[at] ?? 0) << 16) | ((picture[at + 1] ?? 0) << 8) | (picture[at + 2] ?? 0);

const differs = (a: Uint8ClampedArray, b: Uint8ClampedArray, at: number, close: number) =>
  a[at + 3] !== b[at + 3] ||
  Math.abs((a[at] ?? 0) - (b[at] ?? 0)) > close ||
  Math.abs((a[at + 1] ?? 0) - (b[at + 1] ?? 0)) > close ||
  Math.abs((a[at + 2] ?? 0) - (b[at + 2] ?? 0)) > close;

/** The palette with one more place, for see-through pixels. */
function withTransparent(palette: Uint8Array): Uint8Array {
  const out = new Uint8Array(palette.length + 3);
  out.set(palette);
  return out;
}

function indexOf(palette: Uint8Array): Map<number, number> {
  const out = new Map<number, number>();
  // The last place is the see-through one.
  for (let i = palette.length / 3 - 2; i >= 0; i--)
    out.set(
      ((palette[i * 3] ?? 0) << 16) | ((palette[i * 3 + 1] ?? 0) << 8) | (palette[i * 3 + 2] ?? 0),
      i,
    );
  return out;
}

interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

/**
 * The smallest box around what has to be written, or null when nothing does. When frames are
 * cleared, that is everything visible, and null only when the picture is the same as before.
 */
function changedBox(
  picture: Uint8ClampedArray,
  written: Uint8ClampedArray,
  width: number,
  height: number,
  close: number,
  clears: boolean,
  first: boolean,
): Box | null {
  let left = width;
  let top = height;
  let right = -1;
  let bottom = -1;
  let changed = first;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const at = (y * width + x) * 4;
      const different = differs(picture, written, at, close);
      if (different) changed = true;
      if (clears || first ? picture[at + 3] === 0 : !different) continue;
      if (x < left) left = x;
      if (x > right) right = x;
      if (y < top) top = y;
      bottom = y;
    }
  }
  if (!changed) return null;
  // What a cleared frame no longer shows is see-through again.
  if (clears) written.fill(0);
  if (right < 0) return { left: 0, top: 0, width: 1, height: 1 };
  return { left, top, width: right - left + 1, height: bottom - top + 1 };
}

/** An even sample of the pixels to write, to choose their colours from. */
function sampleOf(
  picture: Uint8ClampedArray,
  box: Box,
  width: number,
  draw: Uint8Array,
): Uint8ClampedArray {
  let drawn = 0;
  for (const one of draw) drawn += one;
  const every = Math.max(1, Math.ceil(drawn / SAMPLE));
  const out = new Uint8ClampedArray(Math.ceil(drawn / every) * 4);
  for (let i = 0, seen = 0, to = 0; i < draw.length; i++) {
    if (!draw[i] || seen++ % every !== 0) continue;
    const at = ((box.top + Math.floor(i / box.width)) * width + box.left + (i % box.width)) * 4;
    out.set(picture.subarray(at, at + 4), to);
    to += 4;
  }
  return out;
}
