import { defineTool } from "@networksinsights/tool-sdk";
import { z } from "zod";
import { LIMITS } from "./logic";

export default defineTool({
  id: "flatten-pdf-form",
  name: "Flatten PDF Form",
  category: "pdf",
  summary:
    "Flatten a filled PDF form in your browser: the answers become part of the page and can no longer be edited.",
  tags: ["pdf", "form", "flatten", "fillable", "acroform"],
  accepts: ["PDF"],
  produces: ["PDF"],
  runtime: "worker",
  status: "stable",
  input: z.object({}),
  limits: { maxInputBytes: LIMITS.maxInputBytes, maxFiles: LIMITS.maxFiles },
  related: ["sign-pdf", "edit-pdf", "unlock-pdf", "pdf-metadata-editor"],
  added: "2026-12-15",
  updated: "2026-12-15",
});
