import { defineTool } from "@networksinsights/tool-sdk";
import { z } from "zod";

export default defineTool({
  id: "scientific-calculator",
  name: "Scientific Calculator",
  category: "calculators",
  summary:
    "Type or tap a whole expression with powers, roots, logs, trigonometry in degrees or radians, factorials, memory and a history of past results.",
  tags: ["scientific", "trigonometry", "logarithm", "math", "calculator"],
  runtime: "client",
  status: "stable",
  input: z.object({
    expression: z.string().max(500),
    angle: z.enum(["deg", "rad"]),
    ans: z.number(),
    mem: z.number(),
  }),
  related: ["fraction-calculator", "percentage-calculator", "unit-converter", "gpa-calculator"],
  added: "2026-12-23",
  updated: "2026-12-23",
});
