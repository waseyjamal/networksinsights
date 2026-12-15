import { defineTool } from "@networksinsights/tool-sdk";
import { z } from "zod";
import { LIMITS, SOUNDS, SPEEDS } from "./logic";

export default defineTool({
  id: "video-speed-changer",
  name: "Video Speed Changer",
  category: "video-audio",
  summary:
    "Speed up or slow down a video in your browser, from 0.25x to 4x, without re-encoding the picture, keeping the voice pitch natural.",
  tags: ["video", "speed", "slow-motion", "fast-forward", "playback-speed"],
  accepts: ["MP4", "MOV", "WebM", "MKV"],
  produces: ["MP4", "MOV", "WebM", "MKV"],
  runtime: "worker",
  status: "stable",
  input: z.object({
    speed: z.union(SPEEDS.map((speed) => z.literal(speed))),
    sound: z.enum(SOUNDS),
  }),
  limits: { maxInputBytes: LIMITS.maxInputBytes, maxFiles: LIMITS.maxFiles },
  related: ["video-trimmer", "mute-video", "video-compressor", "rotate-flip-video"],
  added: "2026-12-15",
  updated: "2026-12-15",
});
