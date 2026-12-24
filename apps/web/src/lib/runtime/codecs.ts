// What this browser can do with a video, asked of its own WebCodecs in the page (ADR 0061,
// ADR 0091). The worker of a video tool reads the file and sends its decoder configs; the page asks
// here and offers only what works. Asked in the page, not only in the worker, so the answer is the
// one the visitor sees before any work starts.

import {
  AUDIO_BITRATE,
  AUDIO_CHANNELS,
  AUDIO_RATE,
  type BrowserCodecs,
  CONTAINERS,
  type DecoderConfigLike,
  type VideoProbe,
} from "@networksinsights/tool-sdk/video";

async function ask(check: () => Promise<{ supported?: boolean }>): Promise<boolean> {
  try {
    return (await check()).supported === true;
  } catch {
    return false;
  }
}

/** Whether the browser decodes sound with this config. PCM needs no decoder: Mediabunny reads it. */
export async function decodesSound(
  codec: string | null,
  config: DecoderConfigLike | null,
): Promise<boolean> {
  if (codec?.startsWith("pcm-")) return true;
  if (!config || typeof AudioDecoder === "undefined") return false;
  return ask(() => AudioDecoder.isConfigSupported(config as unknown as AudioDecoderConfig));
}

export async function decodesPictures(config: DecoderConfigLike | null): Promise<boolean> {
  if (!config || typeof VideoDecoder === "undefined") return false;
  return ask(() => VideoDecoder.isConfigSupported(config as unknown as VideoDecoderConfig));
}

/** The codecs the video tools write that this browser encodes, for pictures of this size. */
export async function browserEncoders(
  width: number,
  height: number,
): Promise<Pick<BrowserCodecs, "video" | "audio">> {
  const video: string[] = [];
  const audio: string[] = [];
  for (const choice of Object.values(CONTAINERS)) {
    if (typeof VideoEncoder !== "undefined") {
      for (const { codec, webcodecs } of choice.video) {
        if (video.includes(codec)) continue;
        const config = { codec: webcodecs, width, height, bitrate: 2_000_000 };
        if (await ask(() => VideoEncoder.isConfigSupported(config))) video.push(codec);
      }
    }
    if (typeof AudioEncoder !== "undefined") {
      const config = {
        codec: choice.audio.webcodecs,
        sampleRate: AUDIO_RATE,
        numberOfChannels: AUDIO_CHANNELS,
        bitrate: AUDIO_BITRATE,
      };
      if (await ask(() => AudioEncoder.isConfigSupported(config))) audio.push(choice.audio.codec);
    }
  }
  return { video, audio };
}

/** Everything the video tools ask about one video, for a new video of this size. */
export async function codecsFor(
  probe: VideoProbe,
  width: number,
  height: number,
): Promise<BrowserCodecs> {
  const { videoConfig, audio } = probe;
  return {
    decodesVideo: await decodesPictures(videoConfig),
    decodesAudio: audio !== null && (await decodesSound(audio.codec, audio.config)),
    ...(await browserEncoders(width, height)),
  };
}
