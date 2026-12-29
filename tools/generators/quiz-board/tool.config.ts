import { defineTool } from "@networksinsights/tool-sdk";
import { z } from "zod";
import { LIMITS } from "./logic";

export default defineTool({
  id: "quiz-board",
  name: "Quiz Board with Scores and Buzzer",
  category: "generators",
  summary:
    "Make a question board with categories and points, then run it live in class with team scores, a buzzer and a countdown.",
  tags: ["quiz", "classroom", "buzzer", "trivia", "teams", "game"],
  accepts: ["XLSX", "CSV"],
  runtime: "worker",
  status: "beta",
  input: z.object({
    title: z.string().max(LIMITS.title),
    categories: z
      .array(
        z.object({
          name: z.string().max(LIMITS.category),
          clues: z.array(
            z.object({
              question: z.string().max(LIMITS.question),
              answer: z.string().max(LIMITS.answer),
            }),
          ),
        }),
      )
      .max(LIMITS.categories),
    teams: z.array(z.object({ name: z.string().max(LIMITS.team) })).max(LIMITS.teams),
  }),
  // May keep the screen on while the quiz fills it, on this page only (ADR 0104).
  security: { adr: "0104", permissions: ["screen-wake-lock"] },
  keeps: { what: "your quiz and its scores" },
  related: ["live-scoreboard", "wheel-spinner", "word-search-crossword-maker", "online-timer"],
  added: "2026-12-29",
  updated: "2026-12-29",
});
