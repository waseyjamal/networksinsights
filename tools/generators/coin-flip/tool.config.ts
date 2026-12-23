import { defineTool } from "@networksinsights/tool-sdk";
import { z } from "zod";
import { MAX_FLIPS, MAX_NAME } from "./logic";

export default defineTool({
  id: "coin-flip",
  name: "Coin Flip",
  category: "generators",
  summary:
    "Flip one coin or up to 1,000 at once, count heads, tails and streaks, and see the exact odds of the result.",
  tags: ["coin", "random", "probability", "heads-or-tails", "decision"],
  runtime: "client",
  status: "stable",
  input: z.object({
    count: z.number().int().min(1).max(MAX_FLIPS),
    heads: z.string().max(MAX_NAME),
    tails: z.string().max(MAX_NAME),
  }),
  related: ["dice-roller", "wheel-spinner", "random-number-generator"],
  added: "2026-12-23",
  updated: "2026-12-23",
});
