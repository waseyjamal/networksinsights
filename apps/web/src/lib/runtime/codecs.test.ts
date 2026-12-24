import { afterEach, describe, expect, it, vi } from "vitest";
import { browserEncoders, decodesPictures, decodesSound } from "./codecs";

const supports = (codecs: string[]) => ({
  isConfigSupported: async ({ codec }: { codec: string }) => {
    if (codec === "throws") throw new TypeError("bad config");
    return { supported: codecs.includes(codec) };
  },
});

afterEach(() => vi.unstubAllGlobals());

describe("asking the browser about codecs", () => {
  it("answers no without WebCodecs", async () => {
    expect(await browserEncoders(320, 240)).toEqual({ video: [], audio: [] });
    expect(await decodesPictures({ codec: "vp8" })).toBe(false);
    expect(await decodesSound("aac", { codec: "mp4a.40.2" })).toBe(false);
  });

  it("lists each codec once, whichever profile the browser takes", async () => {
    vi.stubGlobal("VideoEncoder", supports(["avc1.4d0028", "avc1.42e028", "vp8"]));
    vi.stubGlobal("AudioEncoder", supports(["opus"]));
    expect(await browserEncoders(320, 240)).toEqual({ video: ["avc", "vp8"], audio: ["opus"] });
  });

  it("asks the decoders, needs none for PCM, and takes an error as a no", async () => {
    vi.stubGlobal("VideoDecoder", supports(["vp8"]));
    vi.stubGlobal("AudioDecoder", supports(["opus"]));
    expect(await decodesPictures({ codec: "vp8" })).toBe(true);
    expect(await decodesPictures({ codec: "throws" })).toBe(false);
    expect(await decodesPictures(null)).toBe(false);
    expect(await decodesSound("opus", { codec: "opus" })).toBe(true);
    expect(await decodesSound("pcm-s16", null)).toBe(true);
    expect(await decodesSound("ac3", { codec: "ac-3" })).toBe(false);
  });
});
