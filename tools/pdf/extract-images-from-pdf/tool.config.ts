import { defineTool } from "@networksinsights/tool-sdk";
import { z } from "zod";
import { LIMITS } from "./logic";

export default defineTool({
  id: "extract-images-from-pdf",
  name: "Extract Images from PDF",
  category: "pdf",
  summary:
    "Save the pictures inside a PDF at their original size, photos byte for byte as stored, one by one or together in a ZIP.",
  tags: ["pdf", "images", "extract", "photos"],
  accepts: ["PDF"],
  produces: ["JPG", "PNG", "ZIP"],
  runtime: "worker",
  status: "stable",
  input: z.object({ hideTiny: z.boolean() }),
  limits: { maxInputBytes: LIMITS.maxInputBytes, maxFiles: LIMITS.maxFiles },
  budget: {
    maxOnDemandJsKb: 2300,
    reason:
      "PDFium, a PDF engine compiled to WebAssembly (about 2.1 MB gzip), loaded only when the visitor chooses a PDF",
  },
  related: ["pdf-to-jpg", "compress-pdf", "unlock-pdf", "compress-image"],
  added: "2026-12-24",
  updated: "2026-12-24",
});
