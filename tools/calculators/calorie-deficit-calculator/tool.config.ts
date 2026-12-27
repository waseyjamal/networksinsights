import { defineTool } from "@networksinsights/tool-sdk";
import { z } from "zod";

export default defineTool({
  id: "calorie-deficit-calculator",
  name: "Calorie Deficit Calculator",
  category: "calculators",
  summary:
    "Estimate the calories you burn in a day and the daily intake for a steady, safe rate of weight loss.",
  tags: ["calories", "weight-loss", "tdee", "bmr", "health"],
  runtime: "client",
  status: "stable",
  input: z.object({
    system: z.enum(["metric", "imperial"]),
    sex: z.enum(["female", "male"]),
    age: z.string(),
    cm: z.string(),
    feet: z.string(),
    inches: z.string(),
    weight: z.string(),
    goal: z.string(),
    activity: z.enum(["sitting", "light", "active", "vigorous"]),
    pace: z.number().min(0.5).max(2),
  }),
  related: ["bmi-calculator", "unit-converter", "percentage-calculator"],
  added: "2026-12-23",
  updated: "2026-12-23",
});
