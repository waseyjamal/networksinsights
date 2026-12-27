import { defineTool } from "@networksinsights/tool-sdk";
import { z } from "zod";
import { LIMITS, RANGES } from "./logic";

export default defineTool({
  id: "auto-jump-cut",
  name: "Auto Jump Cut",
  category: "video-audio",
  summary:
    "Find the silent pauses in a talking video and cut them out of picture and sound together, after you check every cut.",
  tags: ["video", "jump-cut", "silence", "pauses", "editing"],
  accepts: ["MP4", "MOV", "WebM", "MKV"],
  produces: ["MP4", "WebM"],
  runtime: "worker",
  status: "stable",
  input: z.object({
    threshold: z.number().min(RANGES.threshold.min).max(RANGES.threshold.max),
    pause: z.number().min(RANGES.pause.min).max(RANGES.pause.max),
    padding: z.number().min(RANGES.padding.min).max(RANGES.padding.max),
  }),
  limits: { maxInputBytes: LIMITS.maxInputBytes, maxFiles: LIMITS.maxFiles },
  related: ["audio-silence-remover", "video-trimmer", "burn-subtitles-into-video", "resize-video"],
  added: "2026-12-24",
  updated: "2026-12-24",
});
