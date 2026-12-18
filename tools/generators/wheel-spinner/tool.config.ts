import { defineTool } from "@networksinsights/tool-sdk";
import { z } from "zod";
import { MAX_ENTRIES, MAX_LABEL, MAX_WEIGHT } from "./logic";

export default defineTool({
  id: "wheel-spinner",
  name: "Wheel Spinner",
  category: "generators",
  summary:
    "Spin a wheel of names or choices to pick one at random, fairly, with weights, winner removal and a link to share the wheel.",
  tags: ["wheel", "random-picker", "spin-the-wheel", "decision", "names", "giveaway"],
  runtime: "client",
  status: "stable",
  input: z.object({
    entries: z
      .array(
        z.object({
          label: z.string().min(1).max(MAX_LABEL),
          weight: z.number().int().min(1).max(MAX_WEIGHT),
        }),
      )
      .min(1)
      .max(MAX_ENTRIES),
    removeWinners: z.boolean(),
  }),
  related: ["dice-roller", "password-generator", "uuid-generator"],
  added: "2026-12-17",
  updated: "2026-12-17",
});
