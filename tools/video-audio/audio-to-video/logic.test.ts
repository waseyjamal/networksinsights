import { AUDIO_RATE } from "@networksinsights/tool-sdk/video";
import { describe, expect, it } from "vitest";
import {
  barsAt,
  checkAudio,
  checkImage,
  checkWords,
  coverPart,
  framesIn,
  type Heard,
  LIMITS,
  type Look,
  layoutScene,
  livelyMoment,
  loudest,
  MESSAGES,
  previewSize,
  SHAPE_IDS,
  sizeFor,
  wordColour,
} from "./logic";
import { BANDS, bandEdges, createSpectrum, createTransform, FPS } from "./spectrum";

const LOOK: Look = {
  wave: "bars",
  title: "My song",
  artist: "Someone",
  picture: "card",
  colour: "#ff0000",
  background: "#101020",
};
const measure = (text: string, size: number) => text.length * size * 0.55;
const tone = (hertz: number, seconds: number, level = 1) =>
  Float32Array.from(
    { length: Math.round(seconds * AUDIO_RATE) },
    (_, i) => level * Math.sin((2 * Math.PI * hertz * i) / AUDIO_RATE),
  );

describe("listening", () => {
  it("finds a tone at its own frequency, at its own strength", () => {
    const transform = createTransform(1024);
    const out = new Float64Array(512);
    transform((i) => 0.8 * Math.sin((2 * Math.PI * 100 * i) / 1024), out);
    expect(out.indexOf(Math.max(...out))).toBe(100);
    expect(out[100]).toBeCloseTo(0.8, 6);
    expect(out[110]).toBeLessThan(1e-6);
  });

  it("splits the range into bands with nothing between or twice", () => {
    const edges = bandEdges(BANDS);
    expect(edges).toHaveLength(BANDS);
    edges.forEach(([from, to], i) => {
      expect(to).toBeGreaterThan(from);
      if (i > 0) expect(from).toBe(edges[i - 1]?.[1]);
    });
    expect(edges[BANDS - 1]?.[1]).toBe(512); // 12 kHz of 24 kHz in 1,024 places
  });

  it("lifts low bars for a low tone and high bars for a high one, and lets them sink after it", () => {
    const highest = (hertz: number) => {
      const spectrum = createSpectrum();
      const sound = tone(hertz, 0.5);
      // In pieces of an odd length, as a decoder gives them.
      for (let at = 0; at < sound.length; at += 1023) {
        const piece = sound.subarray(at, at + 1023);
        spectrum.add(piece, piece);
      }
      spectrum.add(new Float32Array(AUDIO_RATE / 2), new Float32Array(AUDIO_RATE / 2));
      const rows = spectrum.rows();
      expect(rows).toHaveLength(BANDS * FPS);
      const row = [...rows.subarray(BANDS * 12, BANDS * 13)];
      const place = row.indexOf(Math.max(...row));
      const at = (picture: number) => rows[picture * BANDS + place] ?? 0;
      expect(at(12)).toBeGreaterThan(150);
      expect(at(20)).toBeLessThan(at(16));
      expect(at(29)).toBeLessThan(at(12) / 3);
      return place;
    };
    const [low, middle, high] = [highest(100), highest(1000), highest(8000)];
    expect(low).toBeLessThan(middle);
    expect(middle).toBeLessThan(high);
  });
});

describe("the bars", () => {
  const area = { x: 100, y: 50, width: 600, height: 100 };
  const peaks = Float32Array.from({ length: 1000 }, (_, i) => (i < 500 ? 0.1 : 0.4));
  const bands = new Uint8Array(BANDS * 300);
  bands.fill(255, BANDS * 30, BANDS * 31);
  const heard: Heard = { peaks, bands, seconds: 10 };
  const inside = (bars: ReturnType<typeof barsAt>) => {
    for (const bar of bars) {
      expect(bar.y).toBeGreaterThanOrEqual(area.y - 1e-9);
      expect(bar.y + bar.height).toBeLessThanOrEqual(area.y + area.height + 1e-9);
      expect(bar.x).toBeGreaterThan(area.x - 10);
      expect(bar.x + bar.width).toBeLessThan(area.x + area.width + 10);
    }
    return bars;
  };

  it("show the bands of that very picture", () => {
    const loud = inside(barsAt(heard, 0.4, "bars", area, 1.01));
    expect(loud).toHaveLength(BANDS);
    expect(loud[5]?.height).toBe(100);
    // Silence is a row of dots, not nothing.
    expect(inside(barsAt(heard, 0.4, "bars", area, 2))[5]?.height).toBeLessThan(12);
    expect(inside(barsAt(heard, 0.4, "bars", area, 99))).toHaveLength(BANDS);
  });

  it("fill up as the recording plays", () => {
    const at = (seconds: number) => inside(barsAt(heard, 0.4, "fill", area, seconds));
    expect(at(0).filter((bar) => bar.faint)).toHaveLength(60);
    expect(at(5).filter((bar) => bar.faint)).toHaveLength(30);
    expect(at(10).filter((bar) => bar.faint)).toHaveLength(0);
    expect(at(5)[10]?.height).toBeCloseTo(25, 4);
    expect(at(5)[50]?.height).toBeCloseTo(100, 4);
  });

  it("move left with their sound, now in the middle", () => {
    const near = (seconds: number) => {
      const bars = inside(barsAt(heard, 0.4, "wave", area, seconds));
      // The first loud bar: the sound gets louder at 5 seconds.
      return bars.find((bar) => bar.height > 60)?.x ?? Number.NaN;
    };
    // One bar is 10 pixels and 0.05 s, so a tenth of a second is 20 pixels.
    expect(near(4.8) - near(4.9)).toBeCloseTo(20, 4);
    expect(near(5)).toBeGreaterThan(395);
    expect(near(5)).toBeLessThan(405);
  });

  it("previews a loud moment near the one asked for, not a pause", () => {
    const words = Float32Array.from({ length: 1000 }, (_, i) => (i > 540 && i < 600 ? 0.5 : 0));
    expect(livelyMoment({ peaks: words, bands, seconds: 10 }, 0.5)).toBeCloseTo(5.44, 6);
    // Nothing loud within reach, or nothing at all: the moment itself.
    expect(livelyMoment({ peaks: words, bands, seconds: 10 }, 0.25)).toBeCloseTo(2.53, 6);
    expect(livelyMoment({ peaks: words, bands, seconds: 10 }, 1)).toBeLessThanOrEqual(10);
  });

  it("are drawn taller for a quiet recording, but not for silence", () => {
    expect(loudest([0.1, 0.05])).toBe(0.1);
    expect(loudest([0, 0.001])).toBe(0.02);
  });
});

describe("the layout", () => {
  it("keeps everything inside every shape, one under the other", () => {
    for (const shape of SHAPE_IDS) {
      for (const picture of ["card", "behind"] as const) {
        for (const title of [
          "",
          "Short",
          "A much longer title that has to go on two lines or so",
        ]) {
          const size = sizeFor(shape, "full");
          const layout = layoutScene(size, { ...LOOK, title, picture }, true, measure);
          const { card, wave } = layout;
          expect(card !== null).toBe(picture === "card");
          expect(wave.y + wave.height).toBeLessThan(size.height);
          expect(card?.y ?? 1).toBeGreaterThan(0);
          const rows = [
            card ? card.y + card.height : null,
            layout.title?.y,
            layout.artist?.y,
            wave.y,
          ].filter((y): y is number => typeof y === "number");
          expect(rows).toEqual([...rows].sort((a, b) => a - b));
          for (const line of layout.title?.lines ?? [])
            expect(measure(line, layout.title?.size ?? 0)).toBeLessThanOrEqual(size.width * 0.86);
          expect(layout.title?.lines.length ?? 0).toBeLessThanOrEqual(2);
        }
      }
    }
  });

  it("has no card without a picture and no words without words", () => {
    const layout = layoutScene(
      sizeFor("square", "light"),
      { ...LOOK, title: " ", artist: "" },
      false,
      measure,
    );
    expect(layout).toMatchObject({ card: null, title: null, artist: null });
    // Alone, the waveform is in the middle.
    expect(layout.wave.y + layout.wave.height / 2).toBeCloseTo(360, 6);
  });

  it("takes the middle of a picture, and words that can be read", () => {
    expect(coverPart({ width: 400, height: 200 }, { width: 100, height: 100 })).toEqual({
      x: 100,
      y: 0,
      width: 200,
      height: 200,
    });
    expect(wordColour("#ffffff", false)).toBe("#111111");
    expect(wordColour("#101020", false)).toBe("#ffffff");
    expect(wordColour("#ffffff", true)).toBe("#ffffff");
  });

  it("gives sizes and pictures", () => {
    expect(sizeFor("tall", "light")).toEqual({ width: 720, height: 1280 });
    expect(previewSize({ width: 1920, height: 1080 })).toEqual({ width: 640, height: 360 });
    expect(framesIn(2)).toBe(60);
    expect(framesIn(0.001)).toBe(1);
  });
});

describe("files and words", () => {
  const file = (name: string, type: string, size = 10) => ({ name, type, size });
  it("takes recordings and pictures up to their limits", () => {
    expect(checkAudio(file("a.mp3", "audio/mpeg", LIMITS.maxInputBytes))).toBeNull();
    expect(checkAudio(file("a.FLAC", ""))).toBeNull();
    expect(checkAudio(file("a.mp3", "audio/mpeg", LIMITS.maxInputBytes + 1))).toBe(
      MESSAGES.tooLarge("200 MB"),
    );
    expect(checkAudio(file("a.pdf", "application/pdf"))).toBe(MESSAGES.notAudio);
    expect(checkImage(file("a.png", "image/png"))).toBeNull();
    expect(checkImage(file("a.svg", "image/svg+xml"))).toBe(MESSAGES.notImage);
    expect(checkImage(file("a.png", "image/png", LIMITS.maxImageBytes + 1))).toContain("30 MB");
  });

  it("names a script the font cannot write", () => {
    expect(checkWords("मेरा गाना", "Someone")).toBeNull();
    expect(checkWords("ok", String.fromCharCode(0xba4, 0xbae))).toContain("Tamil");
  });
});
