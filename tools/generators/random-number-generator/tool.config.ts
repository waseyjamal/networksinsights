import { defineTool } from "@networksinsights/tool-sdk";
import { z } from "zod";
import { MAX_PLACES, ORDERS } from "./logic";

export default defineTool({
  id: "random-number-generator",
  name: "Random Number Generator",
  category: "generators",
  summary:
    "Draw random whole or decimal numbers in any range, with or without repeats, sorted or in the order drawn.",
  tags: ["random", "numbers", "lottery", "raffle", "integers"],
  runtime: "client",
  status: "stable",
  input: z.object({
    min: z.string(),
    max: z.string(),
    count: z.string(),
    places: z.number().int().min(0).max(MAX_PLACES),
    multiple: z.string(),
    exclude: z.string(),
    unique: z.boolean(),
    order: z.enum(ORDERS),
  }),
  related: ["dice-roller", "wheel-spinner", "coin-flip", "password-generator", "uuid-generator"],
  added: "2026-12-23",
  updated: "2026-12-23",
});
