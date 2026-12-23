import { defineTool } from "@networksinsights/tool-sdk";
import { z } from "zod";
import { MAX_LABEL, MAX_LENGTH_MS } from "./logic";

export default defineTool({
  id: "online-timer",
  name: "Online Timer",
  category: "date-time",
  summary:
    "Set one or several countdown timers with names, presets, repeat and a sound that rings even when the tab is in the background.",
  tags: ["timer", "countdown", "kitchen-timer", "interval", "alarm"],
  runtime: "client",
  status: "stable",
  input: z.object({
    lengthMs: z.number().int().min(1000).max(MAX_LENGTH_MS),
    label: z.string().max(MAX_LABEL),
    repeat: z.boolean(),
  }),
  related: ["stopwatch", "alarm-clock", "time-zone-converter", "date-difference-calculator"],
  // May keep the screen on while a timer runs, on this page only (ADR 0088).
  security: { adr: "0088", permissions: ["screen-wake-lock"] },
  keeps: { what: "your timers" },
  added: "2026-12-23",
  updated: "2026-12-23",
});
