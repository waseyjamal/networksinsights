import { defineTool } from "@networksinsights/tool-sdk";
import { z } from "zod";
import { LIMITS } from "./logic";

export default defineTool({
  id: "object-remover",
  name: "Object Remover",
  category: "image",
  summary:
    "Remove an unwanted object, person or text from a photo: paint over it and the MI-GAN model fills the spot, in your browser.",
  tags: ["object", "remove", "inpaint", "erase", "photo", "ai"],
  accepts: ["JPG", "PNG", "WEBP"],
  produces: ["PNG", "JPG"],
  runtime: "worker",
  status: "beta",
  input: z.object({
    brush: z.enum(["small", "medium", "large"]),
    output: z.enum(["image/png", "image/jpeg"]),
  }),
  limits: { maxInputBytes: LIMITS.maxInputBytes, maxFiles: 1 },
  related: ["background-remover", "blur-censor-image", "image-upscaler", "crop-image"],
  added: "2026-12-14",
  updated: "2026-12-14",
});
