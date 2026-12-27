// What the video tools share (ADR 0091): which files they take, the containers a browser can write,
// what happens to the sound, the sizes, and sound brought to 48 kHz stereo. The worker of each tool
// decodes and encodes with Mediabunny and the browser's WebCodecs (ADR 0061); the page asks the
// browser what it can do with `browserEncoders` from "@ui". Pure: no DOM, no Node, no network.

/** The sound written by these tools: 48 kHz stereo, whatever the file had. */
export const AUDIO_RATE = 48_000;
export const AUDIO_CHANNELS = 2;
export const AUDIO_BITRATE = 128_000;

export const CONTAINERS = {
  mp4: {
    label: "MP4 (H.264 and AAC)",
    extension: "mp4",
    mime: "video/mp4",
    audio: { codec: "aac", webcodecs: "mp4a.40.2" },
    video: [
      { codec: "avc", webcodecs: "avc1.640028" },
      { codec: "avc", webcodecs: "avc1.4d0028" },
      { codec: "avc", webcodecs: "avc1.42e028" },
    ],
  },
  webm: {
    label: "WebM (VP9 or VP8, and Opus)",
    extension: "webm",
    mime: "video/webm",
    audio: { codec: "opus", webcodecs: "opus" },
    video: [
      { codec: "vp9", webcodecs: "vp09.00.40.08" },
      { codec: "vp8", webcodecs: "vp8" },
    ],
  },
} as const;

export type Container = keyof typeof CONTAINERS;

/** The part of a WebCodecs decoder config the page passes back to the browser. */
export interface DecoderConfigLike {
  codec: string;
  description?: unknown;
  codedWidth?: number;
  codedHeight?: number;
  sampleRate?: number;
  numberOfChannels?: number;
}

/** A decoder config as plain data that survives postMessage: no VideoColorSpace objects. */
export function plainConfig(config: DecoderConfigLike | null): DecoderConfigLike | null {
  if (!config) return null;
  const { codec, description, codedWidth, codedHeight, sampleRate, numberOfChannels } = config;
  return {
    codec,
    ...(description ? { description } : {}),
    ...(codedWidth ? { codedWidth } : {}),
    ...(codedHeight ? { codedHeight } : {}),
    ...(sampleRate ? { sampleRate } : {}),
    ...(numberOfChannels ? { numberOfChannels } : {}),
  };
}

/** What a tool's worker found in one video. */
export interface VideoProbe {
  /** From the first frame to the end of the last. */
  durationSeconds: number;
  /** The size as it is shown, after the rotation the file asks for. */
  width: number;
  height: number;
  videoConfig: DecoderConfigLike | null;
  /** Null when the video has no sound. `codec` is Mediabunny's name: "aac", "opus", "pcm-s16". */
  audio: { codec: string | null; config: DecoderConfigLike | null } | null;
}

/** What this browser can do with one video, as the page found by asking it. */
export interface BrowserCodecs {
  decodesVideo: boolean;
  /** False too when there is no sound. */
  decodesAudio: boolean;
  /** Mediabunny codec names it encodes at the size asked: "avc", "vp9", "vp8". */
  video: readonly string[];
  /** Sound codecs it encodes: "aac", "opus". */
  audio: readonly string[];
}

/** One way the new file can be written. `audio` null means the new file has no sound. */
export interface Offer {
  container: Container;
  video: string;
  audio: { mode: "copy" | "encode"; codec: string } | null;
}

/** Sound a container takes as it is and that players of that container play. */
const COPIED: Readonly<Record<Container, readonly string[]>> = {
  mp4: ["aac", "mp3"],
  webm: ["opus", "vorbis"],
};

/**
 * The files this browser can write, best first. The sound is copied as it is where the container
 * takes its codec and `copyAudio` allows it, encoded again where the browser can do both halves,
 * and otherwise that container is not offered: a video never loses its sound without a word.
 */
export function offersFor(
  codecs: BrowserCodecs,
  audioCodec: string | null,
  copyAudio: boolean,
): Offer[] {
  const offers: Offer[] = [];
  for (const container of ["mp4", "webm"] as const) {
    const choice = CONTAINERS[container];
    const video = choice.video.find((one) => codecs.video.includes(one.codec))?.codec;
    if (!video) continue;
    if (audioCodec === null) offers.push({ container, video, audio: null });
    else if (copyAudio && COPIED[container].includes(audioCodec))
      offers.push({ container, video, audio: { mode: "copy", codec: audioCodec } });
    else if (codecs.decodesAudio && codecs.audio.includes(choice.audio.codec))
      offers.push({ container, video, audio: { mode: "encode", codec: choice.audio.codec } });
  }
  return offers;
}

const VIDEO_TYPES = ["video/mp4", "video/webm", "video/quicktime", "video/x-matroska"];
export const VIDEO_ACCEPT = `${VIDEO_TYPES.join(",")},.mp4,.m4v,.mov,.webm,.mkv`;

export function isVideoFile(file: { name: string; type: string }): boolean {
  return VIDEO_TYPES.includes(file.type) || /\.(mp4|m4v|webm|mov|mkv)$/i.test(file.name);
}

/** Even numbers of at least 2, which every encoder takes. */
export const even = (value: number) => Math.max(2, Math.floor(value / 2) * 2);

/**
 * A size scaled down, never up, to fit inside 1920 by 1080, or 1080 by 1920 when it is upright,
 * and rounded down to even numbers.
 */
export function fitFullHd(width: number, height: number): { width: number; height: number } {
  const upright = height > width;
  const scale = Math.min(1, (upright ? 1080 : 1920) / width, (upright ? 1920 : 1080) / height);
  return { width: even(width * scale), height: even(height * scale) };
}

/** Mixes any number of channels to stereo: mono is copied to both sides, extra channels dropped. */
export function toStereo(planes: readonly Float32Array[]): [Float32Array, Float32Array] {
  const left = planes[0] ?? new Float32Array(0);
  const right = planes[1] ?? left;
  return [left, right];
}

/**
 * A linear resampler that keeps its place between pieces, so pieces played back to back join
 * without a gap. Each call takes one piece of stereo sound at `from` Hz and gives it at `to` Hz.
 */
export function createResampler(from: number, to: number) {
  const step = from / to;
  // The position of the next output sample, in input samples from the start of the next piece.
  // Between -1 and 0 it falls between the last sample of the previous piece and the first of this.
  let position = 0;
  let last: [number, number] = [0, 0];
  return (planes: readonly [Float32Array, Float32Array]): [Float32Array, Float32Array] => {
    const [left, right] = planes;
    const length = left.length;
    if (length === 0) return [new Float32Array(0), new Float32Array(0)];
    const count = Math.max(0, Math.ceil((length - 1 - position) / step));
    const outLeft = new Float32Array(count);
    const outRight = new Float32Array(count);
    for (let index = 0; index < count; index++) {
      const at = position + index * step;
      const whole = Math.floor(at);
      const fraction = at - whole;
      const leftA = whole < 0 ? last[0] : (left[whole] ?? 0);
      const rightA = whole < 0 ? last[1] : (right[whole] ?? 0);
      const leftB = left[whole + 1] ?? leftA;
      const rightB = right[whole + 1] ?? rightA;
      outLeft[index] = leftA + (leftB - leftA) * fraction;
      outRight[index] = rightA + (rightB - rightA) * fraction;
    }
    position += count * step - length;
    last = [left[length - 1] ?? 0, right[length - 1] ?? 0];
    return [outLeft, outRight];
  };
}

/** Stereo planes as one buffer, left then right, as an "f32-planar" audio sample holds them. */
export function planar(left: Float32Array, right: Float32Array): Float32Array {
  const out = new Float32Array(left.length + right.length);
  out.set(left, 0);
  out.set(right, left.length);
  return out;
}

/** The sound frames `seconds` take at the output rate. */
export function framesFor(seconds: number): number {
  return Math.round(seconds * AUDIO_RATE);
}

/** 0:02, 1:05, 1:00:00. */
export function formatLength(seconds: number): string {
  const total = Math.max(0, Math.round(seconds));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = String(total % 60).padStart(2, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${s}` : `${m}:${s}`;
}

/** 0:02.4: for the times on a timeline. */
export function formatTenths(seconds: number): string {
  const tenths = Math.max(0, Math.round(seconds * 10));
  const minutes = Math.floor(tenths / 600);
  const rest = tenths - minutes * 600;
  return `${minutes}:${String(Math.floor(rest / 10)).padStart(2, "0")}.${rest % 10}`;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} ${bytes === 1 ? "byte" : "bytes"}`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb < 10 ? kb.toFixed(1) : Math.round(kb)} KB`;
  const mb = kb / 1024;
  return `${mb < 10 ? mb.toFixed(1) : Math.round(mb)} MB`;
}

/** The parts of Mediabunny's Input that `probeVideo` reads. */
interface TrackLike {
  readonly codec: string | null;
  getDecoderConfig(): Promise<DecoderConfigLike | null>;
  computeDuration(): Promise<number>;
}
export interface VideoInputLike {
  canRead(): Promise<boolean>;
  getPrimaryVideoTrack(): Promise<
    (TrackLike & { readonly displayWidth: number; readonly displayHeight: number }) | null
  >;
  getPrimaryAudioTrack(): Promise<TrackLike | null>;
}

/** Reads what the page needs to know about a video, or says why it cannot. */
export async function probeVideo(
  input: VideoInputLike,
): Promise<VideoProbe | keyof Pick<typeof VIDEO_MESSAGES, "notVideo" | "noVideo" | "unreadable">> {
  try {
    if (!(await input.canRead())) return "notVideo";
    const video = await input.getPrimaryVideoTrack();
    if (!video) return "noVideo";
    const audio = await input.getPrimaryAudioTrack();
    const durationSeconds = await video.computeDuration();
    const { displayWidth: width, displayHeight: height } = video;
    if (!(durationSeconds > 0) || width < 1 || height < 1) return "unreadable";
    return {
      durationSeconds,
      width,
      height,
      videoConfig: plainConfig(await video.getDecoderConfig().catch(() => null)),
      audio: audio && {
        codec: audio.codec,
        config: plainConfig(await audio.getDecoderConfig().catch(() => null)),
      },
    };
  } catch {
    return "unreadable";
  }
}

export const VIDEO_MESSAGES = {
  notVideo: "This file is not a video this tool can open. Choose an MP4, MOV, WebM or MKV file.",
  tooLarge: (limit: string) => `This file is larger than ${limit}.`,
  noVideo: "This file has no video track.",
  unreadable:
    "This video could not be read. It may be damaged or in a format the tool cannot open.",
  tooLong: (length: string, limit: string) =>
    `This video is ${length} long. The limit is ${limit}: cut it into shorter parts first, for example with Video Trimmer.`,
  cannotDecode:
    "Your browser cannot decode this video, so nothing can be done with it here. A recent Chrome or Edge on a computer decodes the most formats.",
  cannotEncode:
    "Your browser cannot make videos, so this tool cannot work here. A recent Chrome, Edge or Firefox on a computer can.",
  cannotKeepSound:
    "Your browser cannot write the sound of this video into a new file, so this tool stops rather than losing it. A recent Chrome or Edge on a computer can.",
} as const;

/** Why this browser cannot work on this video, or null when it can. */
export function videoProblem(
  probe: VideoProbe,
  codecs: BrowserCodecs,
  offers: readonly Offer[],
  maxSeconds: number,
): string | null {
  // Judged by the millisecond, so a video of exactly the limit is taken.
  if (Math.round(probe.durationSeconds * 1000) > maxSeconds * 1000)
    // Rounded up, or 10:00.2 would read as "10:00 long. The limit is 10:00".
    return VIDEO_MESSAGES.tooLong(
      formatLength(Math.ceil(probe.durationSeconds)),
      formatLength(maxSeconds),
    );
  if (!codecs.decodesVideo) return VIDEO_MESSAGES.cannotDecode;
  if (codecs.video.length === 0) return VIDEO_MESSAGES.cannotEncode;
  return offers.length === 0 ? VIDEO_MESSAGES.cannotKeepSound : null;
}

/** Refuses a file before it is read: the wrong kind, or over the size limit. */
export function checkVideoFile(
  file: { name: string; type: string; size: number },
  maxBytes: number,
): string | null {
  if (!isVideoFile(file)) return VIDEO_MESSAGES.notVideo;
  return file.size > maxBytes ? VIDEO_MESSAGES.tooLarge(formatBytes(maxBytes)) : null;
}

/** `holiday.MOV` with "subtitled" becomes `holiday-subtitled.mp4`. */
export function videoName(name: string, what: string, container: Container): string {
  const base = name.replace(/\.[^.]+$/, "").trim() || "video";
  return `${base}-${what}.${CONTAINERS[container].extension}`;
}

/** The parts of Mediabunny's AudioSample that `steadySound` reads. */
export interface AudioSampleLike {
  readonly timestamp: number;
  readonly sampleRate: number;
  readonly numberOfChannels: number;
  allocationSize(options: { planeIndex: number; format: "f32-planar" }): number;
  copyTo(target: Float32Array, options: { planeIndex: number; format: "f32-planar" }): void;
  close(): void;
}

/** A gap or an overlap in the times of the sound shorter than this many seconds is rounding. */
const SLACK = 0.05;

/**
 * Sound as it is decoded, made steady: 48 kHz stereo pieces that follow each other from time 0 with
 * nothing missing. Sound that starts late, or has a hole, gets silence there, so the number of
 * samples so far is always the time. Each sample is closed once it is read.
 */
export async function* steadySound(
  samples: AsyncIterable<AudioSampleLike>,
): AsyncGenerator<[Float32Array, Float32Array]> {
  let resample: ReturnType<typeof createResampler> | null = null;
  let rate = 0;
  let made = 0;
  for await (const sample of samples) {
    const planes: Float32Array[] = [];
    const time = sample.timestamp;
    try {
      for (let planeIndex = 0; planeIndex < Math.min(2, sample.numberOfChannels); planeIndex++) {
        const options = { planeIndex, format: "f32-planar" } as const;
        const data = new Float32Array(sample.allocationSize(options) / 4);
        sample.copyTo(data, options);
        planes.push(data);
      }
      if (!resample || rate !== sample.sampleRate) {
        rate = sample.sampleRate;
        resample = createResampler(rate, AUDIO_RATE);
      }
    } finally {
      sample.close();
    }
    let [left, right] = resample(toStereo(planes));
    const off = framesFor(time) - made;
    if (off > SLACK * AUDIO_RATE) {
      // A second of silence at a time, so an hour of it is never one array.
      for (let rest = off; rest > 0; rest -= AUDIO_RATE) {
        const length = Math.min(rest, AUDIO_RATE);
        yield [new Float32Array(length), new Float32Array(length)];
      }
      made += off;
    } else if (off < -SLACK * AUDIO_RATE) {
      left = left.subarray(Math.min(left.length, -off));
      right = right.subarray(Math.min(right.length, -off));
    }
    if (left.length === 0) continue;
    made += left.length;
    yield [left, right];
  }
}
