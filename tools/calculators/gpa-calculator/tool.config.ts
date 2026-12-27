import { defineTool } from "@networksinsights/tool-sdk";
import { z } from "zod";

export default defineTool({
  id: "gpa-calculator",
  name: "GPA Calculator",
  category: "calculators",
  summary:
    "Work out your semester GPA and cumulative GPA or CGPA from grades and credits, on a 4.0, 4.3 or 10-point scale, and the GPA you need to reach a target.",
  tags: ["gpa", "cgpa", "sgpa", "grades", "college", "school"],
  runtime: "client",
  status: "stable",
  input: z.object({
    rows: z.array(
      z.object({ name: z.string(), grade: z.string(), credits: z.string(), extra: z.number() }),
    ),
    scale: z.string(),
    weighted: z.boolean(),
  }),
  related: ["grade-calculator", "percentage-calculator", "scientific-calculator"],
  added: "2026-12-23",
  updated: "2026-12-23",
});
