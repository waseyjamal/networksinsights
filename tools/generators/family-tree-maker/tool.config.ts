import { defineTool } from "@networksinsights/tool-sdk";
import { z } from "zod";
import { GEDCOM_LIMITS, LIMITS, MOST_GENERATIONS } from "./logic";

export default defineTool({
  id: "family-tree-maker",
  name: "Family Tree Maker",
  category: "generators",
  summary:
    "Build a family tree with photos and dates, see ancestors and descendants of anyone in it, and save it as a PDF, PNG or GEDCOM file.",
  tags: ["family-tree", "genealogy", "ancestors", "gedcom", "pedigree"],
  accepts: ["GEDCOM", "JPG", "PNG", "WebP"],
  produces: ["PDF", "PNG", "GEDCOM"],
  runtime: "worker",
  status: "stable",
  input: z.object({
    people: z.array(z.object({ given: z.string(), surname: z.string() })).max(LIMITS.people),
    center: z.number().int().nullable(),
    up: z.number().int().min(0).max(MOST_GENERATIONS),
    down: z.number().int().min(0).max(MOST_GENERATIONS),
  }),
  limits: { maxInputBytes: GEDCOM_LIMITS.bytes, maxFiles: 1 },
  keeps: { what: "your family tree" },
  related: ["org-chart-maker", "poster-printer", "photo-collage-maker"],
  added: "2026-12-25",
  updated: "2026-12-25",
});
