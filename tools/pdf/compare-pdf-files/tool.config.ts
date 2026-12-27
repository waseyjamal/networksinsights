import { defineTool } from "@networksinsights/tool-sdk";
import { z } from "zod";
import { LIMITS } from "./logic";

export default defineTool({
  id: "compare-pdf-files",
  name: "Compare Two PDFs",
  category: "pdf",
  summary:
    "Compare two versions of a PDF side by side and see every added, removed and changed word highlighted on the pages.",
  tags: ["pdf", "compare", "difference", "contract"],
  accepts: ["PDF"],
  produces: ["PDF"],
  runtime: "worker",
  status: "stable",
  input: z.object({ method: z.enum(["auto", "looks"]), skipRepeats: z.boolean() }),
  limits: { maxInputBytes: LIMITS.maxInputBytes, maxFiles: LIMITS.maxFiles },
  related: ["diff-checker", "compare-excel-files", "pdf-to-text", "unlock-pdf"],
  added: "2026-12-24",
  updated: "2026-12-24",
});
