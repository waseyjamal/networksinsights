import { defineTool } from "@networksinsights/tool-sdk";
import { z } from "zod";
import { FORMATS, LIMITS, ORDERS } from "./logic";

export default defineTool({
  id: "image-grid-splitter",
  name: "Image Grid Splitter",
  category: "image",
  summary:
    "Split a picture into a grid of equal pieces, such as a 3-column Instagram grid, and download each piece or all of them as a ZIP.",
  tags: ["split", "grid", "instagram", "tiles"],
  accepts: ["JPG", "PNG", "WEBP"],
  produces: ["JPG", "PNG", "WEBP", "ZIP"],
  runtime: "worker",
  status: "beta",
  input: z.object({
    rows: z.number().int().min(1).max(LIMITS.maxSide),
    columns: z.number().int().min(1).max(LIMITS.maxSide),
    format: z.enum(FORMATS),
    order: z.enum(ORDERS),
  }),
  limits: { maxInputBytes: LIMITS.maxInputBytes, maxFiles: 1 },
  related: ["crop-image", "resize-image", "photo-collage-maker", "zip-create-extract"],
  added: "2026-12-14",
  updated: "2026-12-14",
});
