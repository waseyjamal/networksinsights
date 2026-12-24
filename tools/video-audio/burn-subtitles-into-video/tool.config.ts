import { defineTool } from "@networksinsights/tool-sdk";
import { z } from "zod";
import { LIMITS, LOOKS, PLACES } from "./logic";

export default defineTool({
  id: "burn-subtitles-into-video",
  name: "Burn Subtitles into Video",
  category: "video-audio",
  summary:
    "Put SRT or VTT subtitles into the picture of a video for good, in English or Hindi, with your own size, colour and position.",
  tags: ["video", "subtitles", "captions", "srt", "hindi"],
  accepts: ["MP4", "MOV", "WebM", "MKV", "SRT", "VTT"],
  produces: ["MP4", "WebM"],
  runtime: "worker",
  status: "stable",
  input: z.object({
    size: z.enum(["small", "medium", "large", "huge"]),
    place: z.enum(PLACES),
    look: z.enum(LOOKS),
    colour: z.string().regex(/^#[0-9a-f]{6}$/i),
    container: z.enum(["mp4", "webm"]),
    shift: z.number(),
  }),
  limits: { maxInputBytes: LIMITS.maxInputBytes, maxFiles: LIMITS.maxFiles },
  related: ["subtitle-generator", "resize-video", "auto-jump-cut", "video-trimmer"],
  added: "2026-12-24",
  updated: "2026-12-24",
});
