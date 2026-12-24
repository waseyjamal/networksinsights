import { defineTool } from "@networksinsights/tool-sdk";
import { LIST_LIMITS } from "@networksinsights/tool-sdk/lists";
import { z } from "zod";
import { DESIGNS, LIMITS, PAGES, type PageId } from "./logic";

export default defineTool({
  id: "certificate-maker",
  name: "Bulk Certificate Maker",
  category: "generators",
  summary:
    "Make certificates for a whole class or team at once: choose a design, bring a list of names, and save one PDF or a ZIP with a file for each person.",
  tags: ["certificate", "diploma", "award", "bulk", "names"],
  accepts: ["XLSX", "CSV", "JPG", "PNG", "WebP"],
  produces: ["PDF", "ZIP"],
  runtime: "worker",
  status: "stable",
  input: z.object({
    names: z.array(z.string()).max(LIMITS.maxPeople),
    design: z.enum([...DESIGNS, "own"]),
    page: z.enum(Object.keys(PAGES) as [PageId, ...PageId[]]),
    output: z.enum(["pdf", "zip"]),
  }),
  // The list, the background, the logo and the signature.
  limits: { maxInputBytes: LIST_LIMITS.maxInputBytes, maxFiles: 4 },
  related: ["address-label-maker", "sign-pdf"],
  added: "2026-12-24",
  updated: "2026-12-24",
});
