// A GIF reader (ADR 0091): the blocks of the file, the LZW pictures, and the frames as a viewer
// shows them, with every frame drawn over the ones before it. Written for this tool from the
// GIF89a specification; the browser's own decoder is not in every browser. Pure.

export interface GifFrame {
  left: number;
  top: number;
  width: number;
  height: number;
  /** Hundredths of a second, as browsers play it: 0 and 1 are shown for 10. */
  delay: number;
  /** What happens to the frame before the next one: 2 clears it, 3 brings back what was under it. */
  disposal: number;
  /** The see-through colour's index, or -1. */
  transparent: number;
  interlaced: boolean;
  /** Red, green and blue of each colour. */
  palette: Uint8Array;
  minCode: number;
  /** Where the picture's data blocks start in the file. */
  data: number;
}

export interface Gif {
  width: number;
  height: number;
  /** Null: the file does not say, so it plays once. 0: for ever. */
  loop: number | null;
  frames: GifFrame[];
  /** The file ends in the middle of a block; the whole frames before that are used. */
  cut: boolean;
}

/** Null when the bytes are not a GIF at all. */
export function readGif(bytes: Uint8Array): Gif | null {
  const byte = (at: number) => bytes[at] ?? 0;
  const word = (at: number) => byte(at) | (byte(at + 1) << 8);
  const text = (at: number, length: number) =>
    String.fromCharCode(...bytes.subarray(at, at + length));
  if (bytes.length < 13 || !/^GIF8[79]a$/.test(text(0, 6))) return null;
  const table = (at: number, packed: number) =>
    bytes.subarray(at, at + 3 * 2 ** ((packed & 7) + 1));
  const gif: Gif = { width: word(6), height: word(8), loop: null, frames: [], cut: false };
  let at = 13;
  let shared = new Uint8Array(0);
  if (byte(10) & 0x80) {
    shared = table(at, byte(10)) as Uint8Array<ArrayBuffer>;
    at += shared.length;
  }
  /** The end of a run of data blocks, or -1 when the file ends first. */
  const afterBlocks = (from: number) => {
    let p = from;
    while (p < bytes.length) {
      const size = byte(p);
      p += size + 1;
      if (size === 0) return p;
    }
    return -1;
  };
  let control = { delay: 10, disposal: 0, transparent: -1 };
  while (at < bytes.length) {
    const marker = byte(at);
    if (marker === 0x3b) return gif;
    if (marker === 0x21) {
      const label = byte(at + 1);
      if (label === 0xf9 && byte(at + 2) >= 4) {
        const packed = byte(at + 3);
        const delay = word(at + 4);
        control = {
          delay: delay <= 1 ? 10 : delay,
          disposal: (packed >> 2) & 7,
          transparent: packed & 1 ? byte(at + 6) : -1,
        };
      } else if (label === 0xff && /^(NETSCAPE2\.0|ANIMEXTS1\.0)$/.test(text(at + 3, 11))) {
        if (byte(at + 14) >= 3 && byte(at + 15) === 1) gif.loop = word(at + 16);
      }
      const next = afterBlocks(at + 2);
      if (next < 0) break;
      at = next;
    } else if (marker === 0x2c) {
      const packed = byte(at + 9);
      let data = at + 10;
      let palette: Uint8Array = shared;
      if (packed & 0x80) {
        palette = table(data, packed);
        data += 3 * 2 ** ((packed & 7) + 1);
      }
      const minCode = byte(data);
      const next = afterBlocks(data + 1);
      const frame: GifFrame = {
        left: word(at + 1),
        top: word(at + 3),
        width: word(at + 5),
        height: word(at + 7),
        ...control,
        interlaced: (packed & 0x40) !== 0,
        palette,
        minCode,
        data: data + 1,
      };
      if (next < 0) break;
      if (frame.width > 0 && frame.height > 0 && minCode >= 1 && minCode <= 11)
        gif.frames.push(frame);
      control = { delay: 10, disposal: 0, transparent: -1 };
      at = next;
    } else if (marker === 0) at++;
    else break;
  }
  gif.cut = true;
  return gif;
}

/** The colour index of every pixel of a frame, top to bottom. Pixels a damaged file lacks are 0. */
export function framePixels(bytes: Uint8Array, frame: GifFrame): Uint8Array {
  const { width, height, minCode } = frame;
  const out = new Uint8Array(width * height);
  const clear = 1 << minCode;
  const end = clear + 1;
  const prefix = new Uint16Array(4096);
  const suffix = new Uint8Array(4096);
  const length = new Uint16Array(4096);
  for (let i = 0; i < clear; i++) {
    suffix[i] = i;
    length[i] = 1;
  }
  let next = end + 1;
  let size = minCode + 1;
  let previous = -1;
  let first = 0;
  let written = 0;
  let bits = 0;
  let held = 0;
  let at = frame.data;
  let left = 0;
  while (written < out.length) {
    while (held < size) {
      // Each data block starts with its length; a block of none ends the picture.
      if (left === 0) left = bytes[at++] ?? 0;
      if (left === 0) break;
      bits |= (bytes[at++] ?? 0) << held;
      held += 8;
      left--;
    }
    if (held < size) break;
    const code = bits & ((1 << size) - 1);
    bits >>>= size;
    held -= size;
    if (code === clear) {
      next = end + 1;
      size = minCode + 1;
      previous = -1;
      continue;
    }
    if (code === end) break;
    if (previous < 0) {
      if (code >= clear) break;
      out[written++] = code;
      previous = code;
      first = code;
      continue;
    }
    if (code > next || (code === next && next >= 4096)) break;
    // A code that is not in the table yet is the last string with its own first pixel again.
    const known = code < next;
    const string = known ? code : previous;
    const count = length[string] ?? 0;
    let node = string;
    for (let p = written + count - 1; p >= written; p--) {
      if (p < out.length) out[p] = suffix[node] ?? 0;
      first = suffix[node] ?? 0;
      node = prefix[node] ?? 0;
    }
    written += count;
    if (!known && written < out.length) out[written] = first;
    if (!known) written++;
    if (next < 4096) {
      prefix[next] = previous;
      suffix[next] = first;
      length[next] = (length[previous] ?? 0) + 1;
      next++;
      if (next === 1 << size && size < 12) size++;
    }
    previous = code;
  }
  if (!frame.interlaced) return out;
  const rows = new Uint8Array(out.length);
  let from = 0;
  for (const [start, step] of [
    [0, 8],
    [4, 8],
    [2, 4],
    [1, 2],
  ] as const) {
    for (let y = start; y < height; y += step) {
      rows.set(out.subarray(from, from + width), y * width);
      from += width;
    }
  }
  return rows;
}

/**
 * Plays the frames in order. Each call of `next` gives the whole picture as a viewer shows it, as
 * RGBA with alpha 0 or 255; the array is reused, so copy what must outlive the next call.
 */
export function createPlayer(bytes: Uint8Array, gif: Gif) {
  const { width, height } = gif;
  const canvas = new Uint8ClampedArray(width * height * 4);
  let under: Uint8ClampedArray | null = null;
  let last: GifFrame | null = null;
  let index = 0;
  return {
    next(): Uint8ClampedArray | null {
      const frame = gif.frames[index++];
      if (!frame) return null;
      if (last?.disposal === 2) {
        const right = Math.min(width, last.left + last.width);
        for (let y = last.top; y < Math.min(height, last.top + last.height); y++)
          if (last.left < right)
            canvas.fill(0, (y * width + last.left) * 4, (y * width + right) * 4);
      } else if (last?.disposal === 3 && under) canvas.set(under);
      if (frame.disposal === 3) under = canvas.slice();
      const pixels = framePixels(bytes, frame);
      const { palette, transparent } = frame;
      for (let y = 0; y < frame.height; y++) {
        const row = frame.top + y;
        if (row >= height) break;
        for (let x = 0; x < frame.width; x++) {
          const column = frame.left + x;
          if (column >= width) break;
          const colour = pixels[y * frame.width + x] ?? 0;
          if (colour === transparent) continue;
          const to = (row * width + column) * 4;
          canvas[to] = palette[colour * 3] ?? 0;
          canvas[to + 1] = palette[colour * 3 + 1] ?? 0;
          canvas[to + 2] = palette[colour * 3 + 2] ?? 0;
          canvas[to + 3] = 255;
        }
      }
      last = frame;
      return canvas;
    },
  };
}
