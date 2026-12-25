import { defineTool } from "@networksinsights/tool-sdk";
import { z } from "zod";
import { LIMITS } from "./logic";

export default defineTool({
  id: "school-timetable-maker",
  name: "School Timetable Maker",
  category: "generators",
  summary:
    "Make weekly timetables for every class of a school, see at once when a teacher or room is booked twice, and print one for each teacher.",
  tags: ["timetable", "school", "class", "teacher", "periods"],
  produces: ["PDF", "PNG", "XLSX"],
  runtime: "worker",
  status: "stable",
  input: z.object({
    classes: z.array(z.object({ name: z.string().max(LIMITS.className) })).max(LIMITS.classes),
    lessons: z.array(
      z.object({
        day: z.number().int().min(0).max(6),
        period: z.number().int(),
        subject: z.string().max(LIMITS.subject),
        teacher: z.string().max(LIMITS.teacher),
        room: z.string().max(LIMITS.room),
      }),
    ),
  }),
  keeps: { what: "your timetables" },
  related: ["seating-chart-planner", "gantt-chart-maker", "certificate-maker"],
  added: "2026-12-25",
  updated: "2026-12-25",
});
