import { defineTool } from "@networksinsights/tool-sdk";
import { z } from "zod";
import { LIMITS } from "./logic";

export default defineTool({
  id: "test-paper-checker",
  name: "Test Paper Checker",
  category: "generators",
  summary:
    "Print bubble answer sheets, mark them with your phone camera, and get every score and a report on each question.",
  tags: ["omr", "answer-sheet", "bubble-sheet", "grading", "teacher", "exam", "multiple-choice"],
  accepts: ["JPG", "PNG", "WEBP", "XLSX", "CSV"],
  produces: ["PDF", "XLSX", "CSV"],
  runtime: "worker",
  status: "beta",
  input: z.object({
    title: z.string().max(LIMITS.title),
    questions: z.number().int().max(100),
    choices: z.number().int().max(5),
    students: z
      .array(z.object({ roll: z.string().max(6), name: z.string().max(LIMITS.name) }))
      .max(LIMITS.students),
  }),
  // The camera reads the sheets, and the screen stays on while it does, on this page only (ADR 0104).
  security: { adr: "0104", permissions: ["camera", "screen-wake-lock"] },
  keeps: { what: "your tests with their class lists and scores" },
  related: ["quiz-board", "school-timetable-maker", "seating-chart-planner", "certificate-maker"],
  budget: {
    maxInitialJsKb: 43,
    reason:
      "Four steps in one workspace: printing, the key, the camera with its questions to the teacher, and the results (42.5 KB measured, ADR 0104)",
  },
  added: "2026-12-29",
  updated: "2026-12-29",
});
