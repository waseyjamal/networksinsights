import { defineTool } from "@networksinsights/tool-sdk";
import { MAX_PICTURE_BYTES } from "@networksinsights/tool-sdk/picture-input";
import { z } from "zod";
import { FORMAT_IDS } from "./logic";

export default defineTool({
  id: "screenshot-beautifier",
  name: "Screenshot Beautifier",
  category: "image",
  summary:
    "Put a screenshot on a coloured background with padding, round corners, a shadow and a window frame, then copy it or save it as a picture.",
  tags: ["screenshot", "background", "mockup", "frame"],
  accepts: ["JPG", "PNG", "WebP"],
  produces: ["PNG", "JPG", "WebP"],
  runtime: "client",
  status: "stable",
  input: z.object({
    background: z.string(),
    title: z.string().max(120),
    format: z.enum(FORMAT_IDS),
  }),
  limits: { maxInputBytes: MAX_PICTURE_BYTES, maxFiles: 1 },
  related: ["blur-censor-image", "crop-image", "add-text-to-image", "code-to-image"],
  added: "2026-12-26",
  updated: "2026-12-26",
});
