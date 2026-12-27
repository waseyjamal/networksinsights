import { defineTool } from "@networksinsights/tool-sdk";
import { z } from "zod";
import { MAX_DICE } from "./logic";

export default defineTool({
  id: "dice-roller",
  name: "Dice Roller",
  category: "generators",
  summary:
    "Roll virtual dice from d4 to d100, or type notation such as 4d6kh3, and see the exact odds of every total.",
  tags: ["dice", "random", "rpg", "dnd", "probability", "board-games"],
  runtime: "client",
  status: "stable",
  input: z.object({
    notation: z.string().min(1).max(120),
    count: z.number().int().min(1).max(MAX_DICE),
  }),
  related: ["wheel-spinner", "password-generator", "percentage-calculator"],
  added: "2026-12-17",
  updated: "2026-12-17",
});
