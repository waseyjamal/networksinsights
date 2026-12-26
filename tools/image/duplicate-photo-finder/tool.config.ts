import { defineTool } from "@networksinsights/tool-sdk";
import { z } from "zod";
import { LIMITS } from "./logic";

export default defineTool({
  id: "duplicate-photo-finder",
  name: "Duplicate Photo Finder",
  category: "image",
  summary:
    "Find photos that are the same or nearly the same in a folder, even resized or saved again, compare them and choose which ones to keep.",
  tags: ["duplicates", "photos", "clean-up", "folder"],
  accepts: ["JPG", "PNG", "WebP", "HEIC"],
  produces: ["CSV"],
  runtime: "worker",
  status: "stable",
  input: z.object({ level: z.enum(["strict", "normal", "loose"]) }),
  limits: { maxInputBytes: LIMITS.maxInputBytes, maxFiles: LIMITS.maxFiles },
  related: ["heic-to-jpg", "compress-image", "exif-viewer-remover"],
  added: "2026-12-26",
  updated: "2026-12-26",
});
