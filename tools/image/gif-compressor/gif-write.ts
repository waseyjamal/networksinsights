// A GIF writer that makes small files (ADR 0091). GIF packs runs of pixels it has seen before; this
// writer may take a run whose colours are only close, up to a limit the visitor sets, which makes
// the runs longer and the file smaller. It also skips what did not change since the last frame.
// Written for this tool from the GIF89a specification; no code of any other GIF program. Pure.

/** Bytes that grow as they are written. */
export function createBytes() {
  let buffer = new Uint8Array(1 << 16);
  let length = 0;
  const room = (more: number) => {
    if (length + more <= buffer.length) return;
    const bigger = new Uint8Array(Math.max(buffer.length * 2, length + more));
    bigger.set(buffer.subarray(0, length));
    buffer = bigger;
  };
  return {
    byte(value: number) {
      room(1);
      buffer[length++] = value;
    },
    word(value: number) {
      this.byte(value & 0xff);
      this.byte((value >> 8) & 0xff);
    },
    text(value: string) {
      for (let i = 0; i < value.length; i++) this.byte(value.charCodeAt(i));
    },
    set(value: Uint8Array) {
      room(value.length);
      buffer.set(value, length);
      length += value.length;
    },
    /** Writes a word over an older one. */
    patch(at: number, value: number) {
      buffer[at] = value & 0xff;
      buffer[at + 1] = (value >> 8) & 0xff;
    },
    get length() {
      return length;
    },
    done: () => buffer.slice(0, length),
  };
}

export type Bytes = ReturnType<typeof createBytes>;

/** The least number of bits that count `colours` colours, from 1 to 8. */
const bitsFor = (colours: number) => Math.max(1, Math.ceil(Math.log2(Math.max(2, colours))));

/** Squared distances between every two colours of a palette; the see-through one is like no other. */
export function colourDistances(palette: Uint8Array, transparent: number): Int32Array {
  const n = palette.length / 3;
  const out = new Int32Array(n * n);
  for (let a = 0; a < n; a++) {
    for (let b = a + 1; b < n; b++) {
      let distance = 0x7fffffff;
      if (a !== transparent && b !== transparent) {
        const r = (palette[a * 3] ?? 0) - (palette[b * 3] ?? 0);
        const g = (palette[a * 3 + 1] ?? 0) - (palette[b * 3 + 1] ?? 0);
        const c = (palette[a * 3 + 2] ?? 0) - (palette[b * 3 + 2] ?? 0);
        distance = r * r + g * g + c * c;
      }
      out[a * n + b] = distance;
      out[b * n + a] = distance;
    }
  }
  return out;
}

/**
 * Packs the pixels as GIF's LZW, in data blocks. With `loss` over 0 a pixel may be written as a
 * colour up to that far from its own (the average over red, green and blue), whenever that makes a
 * run longer. A see-through pixel stays see-through, and no other pixel becomes one.
 */
export function packPixels(
  out: Bytes,
  pixels: Uint8Array,
  palette: Uint8Array,
  loss: number,
  transparent: number,
) {
  const colours = palette.length / 3;
  const minCode = Math.max(2, bitsFor(colours));
  const clear = 1 << minCode;
  const limit = loss * loss * 3;
  const distances = loss > 0 ? colourDistances(palette, transparent) : null;
  // The table: for each run, the runs one pixel longer, by colour and as a chain.
  const longer = new Uint16Array(4096 * 256);
  const chain = new Uint16Array(4096);
  const sibling = new Uint16Array(4096);
  const colour = new Uint8Array(4096);

  const block = new Uint8Array(255);
  let filled = 0;
  let bits = 0;
  let held = 0;
  let size = minCode + 1;
  let next = clear + 2;
  const flush = () => {
    if (filled === 0) return;
    out.byte(filled);
    out.set(block.subarray(0, filled));
    filled = 0;
  };
  const emit = (code: number) => {
    bits |= code << held;
    held += size;
    while (held >= 8) {
      block[filled++] = bits & 0xff;
      if (filled === 255) flush();
      bits >>>= 8;
      held -= 8;
    }
  };
  out.byte(minCode);
  emit(clear);
  let at = 0;
  while (at < pixels.length) {
    let run = pixels[at++] ?? 0;
    while (at < pixels.length) {
      const wanted = pixels[at] ?? 0;
      let pick = longer[run * 256 + wanted] ?? 0;
      if (pick === 0 && distances) {
        let best = limit + 1;
        const row = wanted * colours;
        for (let one = chain[run] ?? 0; one !== 0; one = sibling[one] ?? 0) {
          const distance = distances[row + (colour[one] ?? 0)] ?? 0;
          if (distance < best) {
            best = distance;
            pick = one;
          }
        }
      }
      if (pick === 0) break;
      run = pick;
      at++;
    }
    emit(run);
    if (at >= pixels.length) break;
    if (next < 4096) {
      const symbol = pixels[at] ?? 0;
      longer[run * 256 + symbol] = next;
      colour[next] = symbol;
      sibling[next] = chain[run] ?? 0;
      chain[run] = next;
      if (next === 1 << size && size < 12) size++;
      next++;
    } else {
      emit(clear);
      longer.fill(0);
      chain.fill(0);
      size = minCode + 1;
      next = clear + 2;
    }
  }
  emit(clear + 1);
  if (held > 0) {
    block[filled++] = bits & 0xff;
    if (filled === 255) flush();
  }
  flush();
  out.byte(0);
}

/** A colour table as GIF stores it: filled up with black to a power of two. */
function writeTable(out: Bytes, palette: Uint8Array) {
  out.set(palette);
  for (let i = palette.length; i < 3 * 2 ** bitsFor(palette.length / 3); i++) out.byte(0);
}

export function writeHeader(
  out: Bytes,
  width: number,
  height: number,
  loop: number | null,
  shared: Uint8Array | null,
) {
  out.text("GIF89a");
  out.word(width);
  out.word(height);
  out.byte(shared ? 0x80 | 0x70 | (bitsFor(shared.length / 3) - 1) : 0x70);
  out.byte(0);
  out.byte(0);
  if (shared) writeTable(out, shared);
  if (loop !== null) {
    out.byte(0x21);
    out.byte(0xff);
    out.byte(11);
    out.text("NETSCAPE2.0");
    out.byte(3);
    out.byte(1);
    out.word(loop);
    out.byte(0);
  }
}

export interface FrameToWrite {
  left: number;
  top: number;
  width: number;
  height: number;
  delay: number;
  disposal: 1 | 2;
  transparent: number;
  palette: Uint8Array;
  /** False when the palette is the one in the header. */
  own: boolean;
  pixels: Uint8Array;
  loss: number;
}

/** Writes one frame: its control block first, with the delay 4 bytes in. */
export function writeFrame(out: Bytes, frame: FrameToWrite) {
  out.byte(0x21);
  out.byte(0xf9);
  out.byte(4);
  out.byte((frame.disposal << 2) | (frame.transparent >= 0 ? 1 : 0));
  out.word(frame.delay);
  out.byte(Math.max(0, frame.transparent));
  out.byte(0);
  out.byte(0x2c);
  out.word(frame.left);
  out.word(frame.top);
  out.word(frame.width);
  out.word(frame.height);
  out.byte(frame.own ? 0x80 | (bitsFor(frame.palette.length / 3) - 1) : 0);
  if (frame.own) writeTable(out, frame.palette);
  packPixels(out, frame.pixels, frame.palette, frame.loss, frame.transparent);
}
