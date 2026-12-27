import { defineTool } from "@networksinsights/tool-sdk";
import { z } from "zod";
import { LIMITS, MODES } from "./logic";

export default defineTool({
  id: "gif-compressor",
  name: "GIF Compressor",
  category: "image",
  summary:
    "Make an animated GIF smaller with lossy packing, fewer colours, a smaller size or fewer frames, and compare before and after.",
  tags: ["gif", "compress", "reduce-size", "animation", "optimize"],
  accepts: ["GIF"],
  produces: ["GIF"],
  runtime: "worker",
  status: "stable",
  input: z.object({
    mode: z.enum(MODES),
    loss: z.number().int().min(0).max(LIMITS.maxLoss),
    colours: z.number().int().min(LIMITS.minColours).max(LIMITS.maxColours),
    width: z.number().int().positive(),
    step: z.number().int().min(1).max(LIMITS.maxStep),
    targetKb: z.number().int().min(LIMITS.minTargetKb).max(LIMITS.maxTargetKb),
  }),
  limits: { maxInputBytes: LIMITS.maxInputBytes, maxFiles: LIMITS.maxFiles },
  related: ["images-to-gif", "video-to-gif", "compress-image", "resize-image"],
  added: "2026-12-24",
  updated: "2026-12-24",
});
