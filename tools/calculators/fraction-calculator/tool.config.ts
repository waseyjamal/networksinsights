import { defineTool } from "@networksinsights/tool-sdk";
import { z } from "zod";
import { OPERATIONS } from "./logic";

export default defineTool({
  id: "fraction-calculator",
  name: "Fraction Calculator",
  category: "calculators",
  summary:
    "Add, subtract, multiply and divide fractions and mixed numbers, with every step of the working shown.",
  tags: ["fractions", "mixed-numbers", "math", "decimals", "homework"],
  runtime: "client",
  status: "stable",
  input: z.object({ first: z.string(), second: z.string(), operation: z.enum(OPERATIONS) }),
  related: ["percentage-calculator", "unit-converter", "grade-calculator"],
  added: "2026-12-23",
  updated: "2026-12-23",
});
