import { defineTool } from "@networksinsights/tool-sdk";
import { z } from "zod";
import { MAX_LAPS } from "./logic";

export default defineTool({
  id: "stopwatch",
  name: "Stopwatch",
  category: "date-time",
  summary:
    "Time anything to the hundredth of a second, with laps, the fastest and slowest marked, keyboard shortcuts and a CSV of the results.",
  tags: ["stopwatch", "laps", "lap-times", "split-times", "csv"],
  runtime: "client",
  status: "stable",
  input: z.object({ laps: z.array(z.number().int().min(0)).max(MAX_LAPS) }),
  related: ["online-timer", "alarm-clock", "date-difference-calculator"],
  keeps: { what: "your time and laps" },
  added: "2026-12-23",
  updated: "2026-12-23",
});
