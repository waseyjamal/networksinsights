import { defineTool } from "@networksinsights/tool-sdk";
import { z } from "zod";
import { LIMITS, ROTATIONS } from "./logic";

export default defineTool({
  id: "rotate-flip-video",
  name: "Rotate and Flip Video",
  category: "video-audio",
  summary:
    "Rotate a video by 90 or 180 degrees or mirror it, in your browser, losslessly where the file allows it.",
  tags: ["video", "rotate", "flip", "mirror", "orientation"],
  accepts: ["MP4", "MOV", "WebM", "MKV"],
  produces: ["MP4", "MOV", "WebM", "MKV"],
  runtime: "worker",
  status: "stable",
  input: z.object({
    rotation: z.union(ROTATIONS.map((rotation) => z.literal(rotation))),
    mirror: z.boolean(),
    upsideDown: z.boolean(),
    reencode: z.boolean(),
  }),
  limits: { maxInputBytes: LIMITS.maxInputBytes, maxFiles: LIMITS.maxFiles },
  related: [
    "video-trimmer",
    "video-speed-changer",
    "video-compressor",
    "rotate-pdf",
    "resize-video",
  ],
  added: "2026-12-15",
  updated: "2026-12-15",
});
