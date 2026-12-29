import { defineTool } from "@networksinsights/tool-sdk";
import { z } from "zod";
import { LIMITS, SPORTS, type SportId } from "./logic";

export default defineTool({
  id: "live-scoreboard",
  name: "Live Scoreboard",
  category: "generators",
  summary:
    "Show a big match score on any screen, with periods, sets or overs, a match clock, and buttons made for a thumb.",
  tags: ["scoreboard", "score", "match", "sports", "cricket", "badminton", "volleyball"],
  runtime: "client",
  status: "beta",
  input: z.object({
    sport: z.enum(Object.keys(SPORTS) as [SportId, ...SportId[]]),
    title: z.string().max(LIMITS.title),
    teams: z.array(z.string().max(LIMITS.name)).length(2),
  }),
  // May keep the screen on while the board fills it, on this page only (ADR 0104).
  security: { adr: "0104", permissions: ["screen-wake-lock"] },
  keeps: { what: "your scoreboard" },
  related: ["tournament-bracket-maker", "stopwatch", "online-timer", "coin-flip"],
  added: "2026-12-29",
  updated: "2026-12-29",
});
