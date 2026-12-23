import { defineTool } from "@networksinsights/tool-sdk";
import { z } from "zod";

export default defineTool({
  id: "time-calculator",
  name: "Time Calculator",
  category: "calculators",
  summary:
    "Add and subtract hours, minutes and seconds, or total a week of start and end times with breaks.",
  tags: ["time", "duration", "hours", "work-hours", "timesheet"],
  runtime: "client",
  status: "stable",
  input: z.object({
    lines: z.string(),
    colon: z.enum(["hm", "ms"]),
    shifts: z.array(z.object({ start: z.string(), end: z.string(), rest: z.string() })).max(7),
    rate: z.string(),
  }),
  related: ["date-difference-calculator", "online-timer", "stopwatch", "time-zone-converter"],
  added: "2026-12-23",
  updated: "2026-12-23",
});
