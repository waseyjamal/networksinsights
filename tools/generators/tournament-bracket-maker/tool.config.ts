import { defineTool } from "@networksinsights/tool-sdk";
import { z } from "zod";
import { KINDS, LIMITS } from "./logic";

export default defineTool({
  id: "tournament-bracket-maker",
  name: "Tournament Bracket Maker",
  category: "generators",
  summary:
    "Make a knockout, double elimination or round robin tournament: seeds or a random draw, scores that move the winner on, and a bracket to print.",
  tags: ["bracket", "knockout", "round-robin", "league", "sports"],
  produces: ["PDF", "PNG"],
  runtime: "worker",
  status: "stable",
  input: z.object({
    kind: z.enum(KINDS),
    teams: z.array(z.object({ name: z.string().max(LIMITS.name) })).max(LIMITS.teams),
    results: z.array(
      z.object({ match: z.string(), x: z.number().nullable(), y: z.number().nullable() }),
    ),
  }),
  keeps: { what: "your tournament" },
  related: ["wheel-spinner", "random-number-generator", "coin-flip"],
  added: "2026-12-25",
  updated: "2026-12-25",
});
