import { defineTool } from "@networksinsights/tool-sdk";
import { MAX_PICTURE_BYTES } from "@networksinsights/tool-sdk/picture-input";
import { z } from "zod";
import { RANGES, SHAPE_IDS } from "./logic";

export default defineTool({
  id: "photo-to-lithophane",
  name: "Photo to Lithophane STL",
  category: "image",
  summary:
    "Turn a photo into a lithophane for a 3D printer: a flat or curved panel or a lamp cylinder, saved as an STL file in millimetres.",
  tags: ["lithophane", "3d-printing", "stl", "photo"],
  accepts: ["JPG", "PNG", "WebP"],
  produces: ["STL"],
  runtime: "worker",
  status: "stable",
  input: z.object({
    shape: z.enum(SHAPE_IDS),
    width: z.number().min(RANGES.width.min).max(RANGES.width.max),
    thin: z.number().min(RANGES.thin.min).max(RANGES.thin.max),
    thick: z.number().min(RANGES.thick.min).max(RANGES.thick.max),
  }),
  limits: { maxInputBytes: MAX_PICTURE_BYTES, maxFiles: 1 },
  related: ["photo-to-cross-stitch", "crop-image", "image-to-svg", "poster-printer"],
  added: "2026-12-26",
  updated: "2026-12-26",
});
