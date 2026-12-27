import { defineTool } from "@networksinsights/tool-sdk";
import { z } from "zod";
import { FILLS, LIMITS, SHAPE_IDS } from "./logic";

export default defineTool({
  id: "resize-video",
  name: "Resize Video for Reels, Shorts & YouTube",
  category: "video-audio",
  summary:
    "Change a video to 9:16, 1:1, 4:5, 16:9 or your own size, by cropping it or by filling the sides with blur or a colour.",
  tags: ["video", "resize", "aspect-ratio", "vertical-video", "crop"],
  accepts: ["MP4", "MOV", "WebM", "MKV"],
  produces: ["MP4", "WebM"],
  runtime: "worker",
  status: "stable",
  input: z.object({
    shape: z.enum(SHAPE_IDS),
    width: z.number().int().min(LIMITS.minSide).max(LIMITS.maxSide),
    height: z.number().int().min(LIMITS.minSide).max(LIMITS.maxSide),
    quality: z.enum(["full", "light"]),
    fill: z.enum(FILLS),
    colour: z.string().regex(/^#[0-9a-f]{6}$/i),
    position: z.number().min(0).max(100),
  }),
  limits: { maxInputBytes: LIMITS.maxInputBytes, maxFiles: LIMITS.maxFiles },
  related: ["burn-subtitles-into-video", "video-compressor", "rotate-flip-video", "auto-jump-cut"],
  added: "2026-12-24",
  updated: "2026-12-24",
});
