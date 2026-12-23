import { defineTool } from "@networksinsights/tool-sdk";
import { z } from "zod";
import { MAX_LABEL } from "./logic";

export default defineTool({
  id: "alarm-clock",
  name: "Alarm Clock",
  category: "date-time",
  summary:
    "Set alarms for a time of day, once or on chosen weekdays, with names, snooze, a choice of sounds and a large full-screen clock.",
  tags: ["alarm", "clock", "wake-up", "snooze", "reminder"],
  runtime: "client",
  status: "stable",
  input: z.object({
    time: z.string().regex(/^(?:[01][0-9]|2[0-3]):[0-5][0-9]$/),
    days: z.array(z.number().int().min(0).max(6)).max(7),
    label: z.string().max(MAX_LABEL),
  }),
  related: ["online-timer", "stopwatch", "time-zone-converter", "unix-timestamp-converter"],
  // May keep the screen on while an alarm is set, on this page only (ADR 0088).
  security: { adr: "0088", permissions: ["screen-wake-lock"] },
  keeps: { what: "your alarms" },
  added: "2026-12-23",
  updated: "2026-12-23",
});
