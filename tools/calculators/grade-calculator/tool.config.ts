import { defineTool } from "@networksinsights/tool-sdk";
import { z } from "zod";
import { MAX_ROWS } from "./logic";

export default defineTool({
  id: "grade-calculator",
  name: "Grade Calculator",
  category: "calculators",
  summary:
    "Work out your weighted course grade and the score you need on the final exam to reach your target.",
  tags: ["grade", "weighted-average", "final-exam", "school", "marks"],
  runtime: "client",
  status: "stable",
  input: z.object({
    rows: z
      .array(z.object({ name: z.string().max(60), mark: z.string(), weight: z.string() }))
      .max(MAX_ROWS),
    current: z.string(),
    weight: z.string(),
    target: z.string(),
    scale: z.string(),
  }),
  related: ["percentage-calculator", "fraction-calculator"],
  added: "2026-12-23",
  updated: "2026-12-23",
});
