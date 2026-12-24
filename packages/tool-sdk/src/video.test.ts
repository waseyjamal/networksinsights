import { describe, expect, it } from "vitest";
import {
  AUDIO_RATE,
  type AudioSampleLike,
  type BrowserCodecs,
  checkVideoFile,
  fitFullHd,
  formatBytes,
  formatLength,
  formatTenths,
  isVideoFile,
  offersFor,
  plainConfig,
  probeVideo,
  steadySound,
  VIDEO_MESSAGES,
  type VideoInputLike,
  videoName,
  videoProblem,
} from "./video";

const all: BrowserCodecs = {
  decodesVideo: true,
  decodesAudio: true,
  video: ["avc", "vp9", "vp8"],
  audio: ["aac", "opus"],
};
const firefox = { ...all, audio: ["opus"] };
const short = (codecs: BrowserCodecs, audio: string | null, copy = true) =>
  offersFor(codecs, audio, copy).map(
    (offer) =>
      `${offer.container} ${offer.video} ${offer.audio?.mode ?? "-"} ${offer.audio?.codec ?? "-"}`,
  );

describe("the files a browser can write", () => {
  it("copies sound the container takes and encodes the rest", () => {
    expect(short(all, "aac")).toEqual(["mp4 avc copy aac", "webm vp9 encode opus"]);
    expect(short(all, "opus")).toEqual(["mp4 avc encode aac", "webm vp9 copy opus"]);
    expect(short(all, "pcm-s16")).toEqual(["mp4 avc encode aac", "webm vp9 encode opus"]);
    expect(short(all, null)).toEqual(["mp4 avc - -", "webm vp9 - -"]);
    expect(short(all, "aac", false)).toEqual(["mp4 avc encode aac", "webm vp9 encode opus"]);
  });

  it("never offers a file that would lose the sound", () => {
    expect(short(firefox, "opus")).toEqual(["webm vp9 copy opus"]);
    expect(short(firefox, "aac")).toEqual(["mp4 avc copy aac", "webm vp9 encode opus"]);
    expect(short(firefox, "aac", false)).toEqual(["webm vp9 encode opus"]);
    expect(short({ ...all, decodesAudio: false }, "ac3")).toEqual([]);
  });

  it("falls back to VP8, and offers nothing with no video encoder", () => {
    expect(short({ ...all, video: ["vp8"] }, null)).toEqual(["webm vp8 - -"]);
    expect(short({ ...all, video: [] }, null)).toEqual([]);
  });
});

describe("sizes and labels", () => {
  it("fits a video in full HD either way up, never larger, always even", () => {
    expect(fitFullHd(3840, 2160)).toEqual({ width: 1920, height: 1080 });
    expect(fitFullHd(2160, 3840)).toEqual({ width: 1080, height: 1920 });
    expect(fitFullHd(321, 241)).toEqual({ width: 320, height: 240 });
    expect(fitFullHd(1, 1)).toEqual({ width: 2, height: 2 });
  });

  it("knows a video by its type or its name", () => {
    expect(isVideoFile({ name: "a", type: "video/webm" })).toBe(true);
    expect(isVideoFile({ name: "A.MOV", type: "" })).toBe(true);
    expect(isVideoFile({ name: "a.mp3", type: "audio/mpeg" })).toBe(false);
  });

  it("writes times and sizes", () => {
    expect(formatLength(65.4)).toBe("1:05");
    expect(formatLength(3600)).toBe("1:00:00");
    expect(formatTenths(59.96)).toBe("1:00.0");
    expect(formatTenths(2.44)).toBe("0:02.4");
    expect(formatBytes(1)).toBe("1 byte");
    expect(formatBytes(1536)).toBe("1.5 KB");
    expect(formatBytes(20 * 1024 * 1024)).toBe("20 MB");
  });

  it("keeps only the plain parts of a decoder config", () => {
    const config = { codec: "avc1.42c00d", codedWidth: 320, colorSpace: { primaries: "bt709" } };
    expect(plainConfig(config)).toEqual({ codec: "avc1.42c00d", codedWidth: 320 });
    expect(plainConfig(null)).toBeNull();
  });
});

describe("reading and refusing a video", () => {
  const track = {
    codec: "avc",
    getDecoderConfig: async () => ({ codec: "avc1.42c00d" }),
    computeDuration: async () => 600,
    displayWidth: 320,
    displayHeight: 240,
  };
  const input = (change: Partial<VideoInputLike> = {}): VideoInputLike => ({
    canRead: async () => true,
    getPrimaryVideoTrack: async () => track,
    getPrimaryAudioTrack: async () => ({ ...track, codec: "aac" }),
    ...change,
  });

  it("gives the facts, or the name of what is wrong", async () => {
    expect(await probeVideo(input())).toEqual({
      durationSeconds: 600,
      width: 320,
      height: 240,
      videoConfig: { codec: "avc1.42c00d" },
      audio: { codec: "aac", config: { codec: "avc1.42c00d" } },
    });
    expect(await probeVideo(input({ canRead: async () => false }))).toBe("notVideo");
    expect(await probeVideo(input({ getPrimaryVideoTrack: async () => null }))).toBe("noVideo");
    const broken = async () => {
      throw new Error("damaged");
    };
    expect(await probeVideo(input({ getPrimaryAudioTrack: broken }))).toBe("unreadable");
    const empty = { ...track, computeDuration: async () => 0 };
    expect(await probeVideo(input({ getPrimaryVideoTrack: async () => empty }))).toBe("unreadable");
  });

  it("names the first thing in the way, and takes a video of exactly the limit", async () => {
    const probe = await probeVideo(input());
    if (typeof probe === "string") throw new Error(probe);
    const offers = offersFor(all, "aac", true);
    expect(videoProblem(probe, all, offers, 600)).toBeNull();
    expect(videoProblem({ ...probe, durationSeconds: 600.001 }, all, offers, 600)).toContain(
      "10:01 long. The limit is 10:00",
    );
    expect(videoProblem(probe, { ...all, decodesVideo: false }, offers, 600)).toBe(
      VIDEO_MESSAGES.cannotDecode,
    );
    expect(videoProblem(probe, { ...all, video: [] }, [], 600)).toBe(VIDEO_MESSAGES.cannotEncode);
    expect(videoProblem(probe, all, [], 600)).toBe(VIDEO_MESSAGES.cannotKeepSound);
  });

  it("checks the file's kind and size, and names the new file", () => {
    const file = { name: "a.mp4", type: "video/mp4", size: 100 };
    expect(checkVideoFile(file, 100)).toBeNull();
    expect(checkVideoFile(file, 99)).toBe(VIDEO_MESSAGES.tooLarge("99 bytes"));
    expect(checkVideoFile({ ...file, name: "a.txt", type: "text/plain" }, 100)).toBe(
      VIDEO_MESSAGES.notVideo,
    );
    expect(videoName("my trip.MOV", "cut", "webm")).toBe("my trip-cut.webm");
  });
});

describe("steady sound", () => {
  let closed = 0;
  const piece = (
    timestamp: number,
    values: number[],
    sampleRate = AUDIO_RATE,
  ): AudioSampleLike => ({
    timestamp,
    sampleRate,
    numberOfChannels: 1,
    allocationSize: () => values.length * 4,
    copyTo: (target) => target.set(values),
    close: () => {
      closed++;
    },
  });
  const all48 = async (pieces: AudioSampleLike[]) => {
    const out: number[] = [];
    const source = async function* () {
      yield* pieces;
    };
    for await (const [left, right] of steadySound(source())) {
      expect(right).toEqual(left);
      for (const value of left) out.push(value);
    }
    return out;
  };
  const tone = (count: number) => Array.from({ length: count }, () => 0.5);

  it("fills a late start and a hole with silence, so samples keep the time", async () => {
    closed = 0;
    const out = await all48([piece(0.1, tone(4800)), piece(0.5, tone(4800))]);
    // The resampler holds back the very last sample of a piece until the next one comes.
    expect(out.length).toBeGreaterThan(0.6 * AUDIO_RATE - 3);
    expect(out.length).toBeLessThanOrEqual(0.6 * AUDIO_RATE);
    expect([out[4790], out[4810], out[9590], out[9610], out[23_990], out[24_010]]).toEqual([
      0, 0.5, 0.5, 0, 0, 0.5,
    ]);
    expect(closed).toBe(2);
  });

  it("drops sound given twice, and leaves rounding alone", async () => {
    const out = await all48([
      piece(0, tone(9600)),
      piece(0.1, tone(9600)),
      piece(0.301, tone(480)),
    ]);
    expect(Math.abs(out.length - (0.3 * AUDIO_RATE + 480))).toBeLessThan(4);
  });

  it("brings another rate to 48 kHz", async () => {
    const out = await all48([piece(0, tone(4410), 44_100), piece(0.1, tone(4410), 44_100)]);
    expect(Math.abs(out.length - 0.2 * AUDIO_RATE)).toBeLessThan(4);
  });
});
