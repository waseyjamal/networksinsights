import { defineTool } from "@networksinsights/tool-sdk";
import { z } from "zod";
import { LIMITS, SHAPES } from "./logic";

export default defineTool({
  id: "seating-chart-planner",
  name: "Seating Chart Planner",
  category: "generators",
  summary:
    "Arrange round tables, long tables or classroom desks, seat your guest list with rules on who sits together or apart, and print the plan.",
  tags: ["seating", "wedding", "tables", "guests", "classroom"],
  accepts: ["XLSX", "CSV"],
  produces: ["PDF", "PNG"],
  runtime: "worker",
  status: "stable",
  input: z.object({
    tables: z
      .array(z.object({ shape: z.enum(SHAPES), seats: z.number().int() }))
      .max(LIMITS.tables),
    guests: z
      .array(z.object({ name: z.string().max(LIMITS.name), group: z.string().max(LIMITS.group) }))
      .max(LIMITS.guests),
  }),
  keeps: { what: "your seating plan" },
  related: ["school-timetable-maker", "address-label-maker", "poster-printer"],
  added: "2026-12-25",
  updated: "2026-12-25",
});
