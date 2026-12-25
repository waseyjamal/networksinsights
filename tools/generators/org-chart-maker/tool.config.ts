import { defineTool } from "@networksinsights/tool-sdk";
import { LIST_LIMITS } from "@networksinsights/tool-sdk/lists";
import { z } from "zod";
import { LAYOUTS, LIMITS } from "./logic";

export default defineTool({
  id: "org-chart-maker",
  name: "Org Chart Maker",
  category: "generators",
  summary:
    "Draw an organization chart from an Excel list or by hand: names, titles and departments, laid out for you and saved as a PDF or PNG.",
  tags: ["org-chart", "organization", "hierarchy", "team", "company"],
  accepts: ["XLSX", "CSV"],
  produces: ["PDF", "PNG"],
  runtime: "worker",
  status: "stable",
  input: z.object({
    people: z
      .array(
        z.object({
          name: z.string().max(LIMITS.name),
          title: z.string().max(LIMITS.title),
          group: z.string().max(LIMITS.group),
          boss: z.number().int().nullable(),
        }),
      )
      .max(LIMITS.people),
    layout: z.enum(LAYOUTS),
  }),
  limits: { maxInputBytes: LIST_LIMITS.maxInputBytes, maxFiles: 1 },
  keeps: { what: "your org chart" },
  related: ["family-tree-maker", "gantt-chart-maker", "poster-printer"],
  added: "2026-12-25",
  updated: "2026-12-25",
});
