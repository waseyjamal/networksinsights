import { defineTool } from "@networksinsights/tool-sdk";
import { LIST_LIMITS } from "@networksinsights/tool-sdk/lists";
import { z } from "zod";
import { LIMITS, SCALES } from "./logic";

export default defineTool({
  id: "gantt-chart-maker",
  name: "Gantt Chart Maker",
  category: "generators",
  summary:
    "Plan a project on a timeline: tasks, milestones, progress and what waits for what, with weekends and holidays left out. Save it as PDF or Excel.",
  tags: ["gantt", "project", "timeline", "schedule", "tasks"],
  accepts: ["XLSX", "CSV"],
  produces: ["PDF", "PNG", "XLSX"],
  runtime: "worker",
  status: "stable",
  input: z.object({
    tasks: z
      .array(
        z.object({
          name: z.string().max(LIMITS.name),
          start: z.string(),
          days: z.number().int().min(0).max(LIMITS.days),
          done: z.number().int().min(0).max(100),
          after: z.array(z.number().int()).max(LIMITS.links),
        }),
      )
      .max(LIMITS.tasks),
    scale: z.enum(SCALES),
  }),
  limits: { maxInputBytes: LIST_LIMITS.maxInputBytes, maxFiles: 1 },
  keeps: { what: "your project plan" },
  related: ["org-chart-maker", "school-timetable-maker", "poster-printer"],
  added: "2026-12-25",
  updated: "2026-12-25",
});
