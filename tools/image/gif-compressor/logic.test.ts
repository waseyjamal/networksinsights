import { describe, expect, it } from "vitest";
import { compressGif, createResizer, survey } from "./compress";
import { createPlayer, type Gif, readGif } from "./gif-read";
import { createBytes, writeFrame, writeHeader } from "./gif-write";
import {
  checkFile,
  checkGif,
  checkInput,
  describeRecipe,
  factsOf,
  gentlest,
  type Input,
  LADDER,
  LEVELS,
  LIMITS,
  MESSAGES,
  outputName,
  recipeFor,
  saved,
  settingsFor,
} from "./logic";

// The packer is tested by reading its files back with the reader, and the reader on a GIF whose
// bytes are written out here by hand from the specification, so the two cannot agree on a mistake.

type Picture = (x: number, y: number, frame: number) => number; // 0xRRGGBB, or -1 for see-through

const flat = (colours: number[]) =>
  Uint8Array.from(colours.flatMap((c) => [c >> 16, (c >> 8) & 255, c & 255]));

/** A GIF of whole frames, each with its own palette, not made smaller in any way. */
function gifOf(
  width: number,
  height: number,
  frames: number,
  picture: Picture,
  options: { disposal?: 1 | 2; delay?: number; loop?: number | null } = {},
): Uint8Array {
  const out = createBytes();
  writeHeader(out, width, height, options.loop === undefined ? 0 : options.loop, null);
  for (let f = 0; f < frames; f++) {
    const seen = new Map<number, number>();
    const pixels = new Uint8Array(width * height);
    for (let i = 0; i < pixels.length; i++) {
      const colour = picture(i % width, Math.floor(i / width), f);
      if (!seen.has(colour)) seen.set(colour, seen.size);
      pixels[i] = seen.get(colour) ?? 0;
    }
    const colours = [...seen.keys()];
    writeFrame(out, {
      left: 0,
      top: 0,
      width,
      height,
      delay: options.delay ?? 10,
      disposal: options.disposal ?? 1,
      transparent: colours.indexOf(-1),
      palette: flat(colours.map((c) => Math.max(0, c))),
      own: true,
      pixels,
      loss: 0,
    });
  }
  out.byte(0x3b);
  return out.done();
}

const read = (bytes: Uint8Array): Gif => {
  const gif = readGif(bytes);
  if (!gif) throw new Error("not a GIF");
  return gif;
};

/** Every frame as a viewer shows it. */
function play(bytes: Uint8Array): Uint8ClampedArray[] {
  const player = createPlayer(bytes, read(bytes));
  const out: Uint8ClampedArray[] = [];
  for (let picture = player.next(); picture; picture = player.next()) out.push(picture.slice());
  return out;
}

/** Stands in for gifenc's quantize: an even grid of colours. */
const grid = (_: Uint8ClampedArray, colours: number) => {
  const side = Math.max(2, Math.floor(Math.cbrt(colours)));
  const step = 255 / (side - 1);
  return Array.from({ length: side ** 3 }, (_, i) => [
    Math.round((i % side) * step),
    Math.round((Math.floor(i / side) % side) * step),
    Math.round(Math.floor(i / side ** 2) * step),
  ]);
};

const pack = (bytes: Uint8Array, change: Partial<Parameters<typeof compressGif>[3]> = {}) => {
  const gif = read(bytes);
  const settings = {
    loss: 0,
    colours: 256,
    width: gif.width,
    height: gif.height,
    step: 1,
    ...change,
  };
  const made = compressGif(bytes, gif, survey(bytes, gif), settings, grid);
  if (!made) throw new Error("no file");
  return made;
};

/** A dot moving over a patterned ground, in few colours. */
const moving: Picture = (x, y, f) =>
  (x - 4 - f * 2) ** 2 + (y - 10) ** 2 < 16 ? 0xff2040 : (x * 7 + y * 3) % 5 ? 0x204060 : 0x305070;
/** Up to 240 colours in a frame and others in the next one, so more than 256 in all. */
const photo: Picture = (x, y, f) => {
  const cell = ((x >> 1) + (y >> 1) * 7 + f * 3) % 240;
  return (cell << 16) | (((cell * 5 + f * 9) & 255) << 8) | ((cell * 11 + f * 40) & 255);
};

describe("the reader", () => {
  // 3 × 2 pixels: red, green, blue / blue, green, red, with codes of 3 bits: clear, 0, 1, 2, then
  // 2, 1 and 0 at 4 bits as the table has passed 8, then the end code.
  const table = [0xff, 0, 0, 0, 0xff, 0, 0, 0, 0xff, 0, 0, 0];
  const header = [0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 3, 0, 2, 0, 0x81, 0, 0, ...table];
  const bits = "100 000 001 010 0010 0001 0000 0101".split(" ").reduce(
    ({ value, shift }, code) => ({
      value: value + parseInt(code, 2) * 2 ** shift,
      shift: shift + code.length,
    }),
    { value: 0, shift: 0 },
  );
  const data = [0, 1, 2, 3].map((i) => Math.floor(bits.value / 256 ** i) % 256);
  const picture = [0x2c, 0, 0, 0, 0, 3, 0, 2, 0, 0, 2, 4, ...data, 0];
  const colours = (rgba?: Uint8ClampedArray) =>
    Array.from({ length: 6 }, (_, i) => [...(rgba ?? []).slice(i * 4, i * 4 + 3)].indexOf(255));

  it("reads a GIF written by hand from the specification", () => {
    const bytes = Uint8Array.from([...header, ...picture, 0x3b]);
    const gif = read(bytes);
    expect(factsOf(gif)).toEqual({ width: 3, height: 2, frames: 1, seconds: 0.1, cut: false });
    expect(gif.loop).toBeNull();
    expect(colours(play(bytes)[0])).toEqual([0, 1, 2, 2, 1, 0]);
  });

  it("says when a file is no GIF, has no picture, or ends early", () => {
    expect(readGif(Uint8Array.from([1, 2, 3]))).toBeNull();
    expect(checkGif(null)).toBe(MESSAGES.unreadable);
    expect(checkGif(read(Uint8Array.from([...header, 0x3b])))).toBe(MESSAGES.noFrames);
    const half = Uint8Array.from([...header, ...picture, ...picture.slice(0, 14)]);
    expect(read(half)).toMatchObject({ cut: true, frames: [{ width: 3 }] });
    const huge = Uint8Array.from([...header, ...picture, 0x3b]);
    huge.set([0xff, 0xff, 0xff, 0xff], 6);
    expect(checkGif(read(huge))).toBe(MESSAGES.tooBig);
  });

  it("survives any damage to the picture data", () => {
    const good = gifOf(24, 20, 3, photo);
    for (let i = 13; i < good.length; i += 7) {
      const bad = good.slice();
      bad[i] = (bad[i] ?? 0) ^ 0xa5;
      const gif = readGif(bad);
      if (gif && !checkGif(gif) && gif.width * gif.height < 1e5) play(bad);
    }
  });
});

describe("the packer", () => {
  it("keeps every pixel, delay and the loop at loss 0, in a smaller file", () => {
    const source = gifOf(40, 24, 8, moving, { delay: 7, loop: 3 });
    const made = pack(source);
    expect(made.bytes.length).toBeLessThan(source.length / 2);
    expect(play(made.bytes)).toEqual(play(source));
    const gif = read(made.bytes);
    expect(gif.loop).toBe(3);
    expect(gif.frames.map((frame) => frame.delay)).toEqual(Array(8).fill(7));
    // Only the box around the moving dot is written after the first frame.
    expect(gif.frames[1]?.width).toBeLessThan(14);
  });

  it("writes tables of every size, and starts a new one when it is full", () => {
    let seed = 1;
    const noise = Array.from({ length: 90 * 90 }, () => {
      seed = (seed * 48_271) % 0x7fffffff;
      return seed % 200;
    });
    const source = gifOf(90, 90, 1, (x, y) => (noise[y * 90 + x] ?? 0) * 0x010101);
    expect(play(pack(source).bytes)).toEqual(play(source));
    for (const count of [1, 2, 3, 4, 5, 16, 17, 129]) {
      const few = gifOf(
        20,
        20,
        Math.min(2, count),
        (x, y, f) => ((x + y * 20 + f) % count) * 0x010101,
      );
      expect(play(pack(few).bytes)).toEqual(play(few));
    }
  });

  it("moves no colour further than the loss, and gets smaller as it grows", () => {
    const source = gifOf(
      48,
      40,
      3,
      (x, y, f) => ((x * 3 + y * 2 + f * 5 + ((x * y) % 7)) % 250) * 0x010101,
    );
    const before = play(source);
    let last = Infinity;
    for (const loss of [0, 6, 12, 24]) {
      const made = pack(source, { loss });
      expect(made.bytes.length).toBeLessThan(last);
      last = made.bytes.length;
      const after = play(made.bytes);
      let worst = 0;
      // A frame that hardly differs from the one before is joined to it.
      before.forEach((picture, f) => {
        picture.forEach((value, i) => {
          worst = Math.max(worst, Math.abs(value - ((after[f] ?? after.at(-1))?.[i] ?? 0)));
        });
      });
      // A pixel may be left as it was while it is within a third of the loss, so both add up.
      expect(worst).toBeLessThanOrEqual(Math.ceil((loss * 4) / 3));
    }
  });

  it("keeps frames that turn see-through again, and see-through edges", () => {
    const source = gifOf(30, 20, 5, (x, _, f) => (Math.abs(x - 5 - f * 4) < 4 ? 0x10a030 : -1), {
      disposal: 2,
    });
    expect(survey(source, read(source))).toMatchObject({ seeThrough: true, clears: true });
    const made = pack(source);
    expect(play(made.bytes)).toEqual(play(source));
    expect(made.bytes.length).toBeLessThan(source.length);
  });

  it("joins still frames and frames left out into the time of the one before", () => {
    const still = gifOf(16, 16, 6, (x, y, f) => (f < 3 ? moving(x, y, 0) : moving(x, y, 4)));
    const joined = read(pack(still).bytes);
    expect(joined.frames.map((frame) => frame.delay)).toEqual([30, 30]);
    const every = pack(gifOf(40, 24, 7, moving), { step: 3 });
    expect(read(every.bytes).frames.map((frame) => frame.delay)).toEqual([30, 30, 10]);
    expect(every.frames).toBe(3);
  });

  it("brings many colours down to the number asked", () => {
    const made = pack(gifOf(64, 48, 2, photo), { colours: 28 });
    for (const picture of play(made.bytes)) {
      const seen = new Set<number>();
      for (let i = 0; i < picture.length; i += 4)
        seen.add(((picture[i] ?? 0) << 16) | ((picture[i + 1] ?? 0) << 8) | (picture[i + 2] ?? 0));
      expect(seen.size).toBeLessThanOrEqual(28 + 27);
    }
  });

  it("averages the pixels when it makes the picture smaller", () => {
    const resize = createResizer(4, 2, 2, 1);
    const pixel = (v: number, a = 255) => [v, v, v, a];
    const picture = Uint8ClampedArray.from(
      [
        pixel(0),
        pixel(100),
        pixel(9, 0),
        pixel(200),
        pixel(100),
        pixel(200),
        pixel(9, 0),
        pixel(9, 0),
      ].flat(),
    );
    // Left: four pixels, average 100. Right: three of four are see-through, so it is too.
    expect([...resize(picture)]).toEqual([100, 100, 100, 255, 0, 0, 0, 0]);
    const small = read(pack(gifOf(40, 24, 3, photo), { width: 20, height: 12 }).bytes);
    expect([small.width, small.height, small.frames.length]).toEqual([20, 12, 3]);
  });

  it("stops at once when the file grows past the limit", () => {
    const source = gifOf(64, 48, 4, photo);
    const gif = read(source);
    const settings = { loss: 0, colours: 256, width: 64, height: 48, step: 1 };
    const done: number[] = [];
    const step = (n: number) => void done.push(n);
    const found = survey(source, gif);
    expect(compressGif(source, gif, found, settings, grid, step, 100)).toBeNull();
    expect(done).toEqual([]);
  });
});

describe("files and settings", () => {
  const file = (name: string, type: string, size = 10) => ({ name, type, size });
  const facts = { width: 480, height: 270, frames: 10, seconds: 1, cut: false };
  const input: Input = {
    mode: "custom",
    loss: 10,
    colours: 64,
    width: 240,
    step: 2,
    targetKb: 500,
  };

  it("takes GIFs up to 50 MB", () => {
    expect(checkFile(file("a.gif", "image/gif", LIMITS.maxInputBytes))).toBeNull();
    expect(checkFile(file("A.GIF", ""))).toBeNull();
    expect(checkFile(file("a.gif", "image/gif", LIMITS.maxInputBytes + 1))).toBe(
      MESSAGES.tooLarge("50 MB"),
    );
    expect(checkFile(file("a.png", "image/png"))).toBe(MESSAGES.notGif);
  });

  it("names every setting out of range, and only those of the chosen way", () => {
    expect(checkInput(input, facts)).toEqual({});
    const wrong = { ...input, loss: 41, colours: 3, width: 481, step: 5, targetKb: 9 };
    expect(Object.keys(checkInput(wrong, facts))).toEqual(["loss", "colours", "width", "step"]);
    expect(Object.keys(checkInput({ ...wrong, mode: "target" }, facts))).toEqual(["targetKb"]);
    expect(checkInput({ ...wrong, mode: "light" }, facts)).toEqual({});
    expect(checkInput({ ...input, width: Number.NaN }, facts).width).toContain("16 to 480");
    // A GIF narrower than 16 pixels can still keep its width.
    expect(checkInput({ ...input, width: 8 }, { ...facts, width: 8 })).toEqual({});
  });

  it("turns a level or a custom job into settings", () => {
    expect(recipeFor({ ...input, mode: "strong" }, facts)).toEqual(LEVELS.strong);
    expect(recipeFor({ ...input, mode: "target" }, facts)).toBeNull();
    const recipe = recipeFor(input, facts);
    expect(recipe && settingsFor(recipe, facts)).toEqual({
      loss: 10,
      colours: 64,
      step: 2,
      width: 240,
      height: 135,
    });
    expect(recipe && describeRecipe(recipe)).toBe(
      "loss 10, up to 64 colours, 50% of the size, every 2nd frame",
    );
  });

  it("finds the gentlest step that fits in at most four tries", () => {
    for (let first = 0; first < LADDER.length; first++) {
      let tries = 0;
      const found = gentlest(LADDER.length, (step) => {
        tries++;
        return step >= first ? step : null;
      });
      expect(found).toEqual({ step: first, value: first });
      expect(tries).toBeLessThanOrEqual(4);
    }
    expect(gentlest(LADDER.length, () => null)).toEqual({ step: LADDER.length - 1, value: null });
  });

  it("names the file and the saving", () => {
    expect(outputName("cat dance.gif")).toBe("cat dance-small.gif");
    expect(saved(1000, 530)).toBe("47%");
  });
});
