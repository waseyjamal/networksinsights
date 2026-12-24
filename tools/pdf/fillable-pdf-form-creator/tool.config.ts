import { defineTool } from "@networksinsights/tool-sdk";
import { z } from "zod";
import { KINDS, LIMITS } from "./logic";

export default defineTool({
  id: "fillable-pdf-form-creator",
  name: "Fillable PDF Form Creator",
  category: "pdf",
  summary:
    "Put text boxes, tick boxes, choices, dropdown lists and signature fields on a PDF or a blank page, so people can fill it in.",
  tags: ["pdf", "form", "fillable", "fields", "signature"],
  accepts: ["PDF"],
  produces: ["PDF"],
  runtime: "worker",
  status: "beta",
  input: z.object({
    items: z
      .array(z.object({ kind: z.enum(KINDS), page: z.number().int().min(1).max(LIMITS.maxPages) }))
      .max(LIMITS.maxItems),
  }),
  limits: { maxInputBytes: LIMITS.maxInputBytes, maxFiles: LIMITS.maxFiles },
  related: ["edit-pdf", "sign-pdf", "flatten-pdf-form", "word-to-pdf"],
  added: "2026-12-25",
  updated: "2026-12-25",
});
