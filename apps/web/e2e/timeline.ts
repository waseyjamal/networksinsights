import { readFileSync } from "node:fs";
import type { Page } from "@playwright/test";
import {
  ALL_FORMATS,
  BufferSource,
  BufferTarget,
  EncodedPacket,
  EncodedPacketSink,
  EncodedVideoPacketSource,
  Input,
  Output,
  WebMOutputFormat,
} from "../../../tools/node_modules/mediabunny/dist/modules/src/index.js";
import { type BrowserCodecs, browserCodecs } from "./media";

// The 10-second clips whose picture and sound tell the time (fixtures/README.md), and clips made
// from them in Node by copying packets, so nothing is encoded here.

const fixture = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url));
export const TIMELINE_MP4 = {
  name: "talk.mp4",
  mimeType: "video/mp4",
  buffer: fixture("timeline-10s-h264-aac.mp4"),
};
export const TIMELINE_WEBM = {
  name: "talk.webm",
  mimeType: "video/webm",
  buffer: fixture("timeline-10s-vp9-opus.webm"),
};

/** The clip this browser can work with, and the file it can make of it; null if it can make none. */
export async function workable(page: Page): Promise<{
  can: BrowserCodecs;
  clip: { file: typeof TIMELINE_MP4; container: "mp4" | "webm"; mime: string } | null;
}> {
  const can = await browserCodecs(page);
  const mp4 = can.decodeAvc && can.decodeAac && can.encodeAvc && can.encodeAac;
  const webm = can.decodeVp9 && can.decodeOpus && can.encodeVp9 && can.encodeOpus;
  if (!can.offscreenCanvas || (!mp4 && !webm)) return { can, clip: null };
  return {
    can,
    clip: mp4
      ? { file: TIMELINE_MP4, container: "mp4", mime: "video/mp4" }
      : { file: TIMELINE_WEBM, container: "webm", mime: "video/webm" },
  };
}

/** The WebM clip without its sound, its pictures spaced out by `stretch`. */
export async function silentClip(name: string, stretch = 1) {
  const input = new Input({
    source: new BufferSource(TIMELINE_WEBM.buffer),
    formats: ALL_FORMATS,
  });
  const video = await input.getPrimaryVideoTrack();
  if (!video) throw new Error("no video in the fixture");
  const output = new Output({ format: new WebMOutputFormat(), target: new BufferTarget() });
  const packets = new EncodedVideoPacketSource("vp9");
  output.addVideoTrack(packets);
  await output.start();
  const config = await video.getDecoderConfig();
  let first = true;
  for await (const { data, type, timestamp, duration } of new EncodedPacketSink(video).packets()) {
    const packet = new EncodedPacket(data, type, timestamp * stretch, duration * stretch);
    await packets.add(packet, first && config ? { decoderConfig: config } : undefined);
    first = false;
  }
  await output.finalize();
  return {
    name,
    mimeType: "video/webm",
    buffer: Buffer.from(output.target.buffer ?? new ArrayBuffer(0)),
  };
}
