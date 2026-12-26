import { defineTool } from "@networksinsights/tool-sdk";
import { MAX_PICTURE_BYTES } from "@networksinsights/tool-sdk/picture-input";
import { z } from "zod";
import { LIMITS } from "./logic";

export default defineTool({
  id: "photo-to-cross-stitch",
  name: "Photo to Cross-Stitch Pattern",
  category: "image",
  summary:
    "Make a cross-stitch chart from a photo: choose the size and the number of thread colours, then print the pattern with symbols and a legend.",
  tags: ["cross-stitch", "embroidery", "pattern", "craft"],
  accepts: ["JPG", "PNG", "WebP"],
  produces: ["PDF", "PNG"],
  runtime: "worker",
  status: "stable",
  input: z.object({
    width: z.number().int().min(LIMITS.minStitches).max(LIMITS.maxStitches),
    colors: z.number().int().min(LIMITS.minColors).max(LIMITS.maxColors),
    dither: z.boolean(),
  }),
  limits: { maxInputBytes: MAX_PICTURE_BYTES, maxFiles: 1 },
  related: ["photo-to-lithophane", "color-palette-from-image", "poster-printer"],
  added: "2026-12-26",
  updated: "2026-12-26",
});
