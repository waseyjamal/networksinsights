import { defineTool } from "@networksinsights/tool-sdk";
import { z } from "zod";
import { MAX_YEAR, MIN_YEAR } from "./logic";

export default defineTool({
  id: "day-of-the-year",
  name: "Day of the Year",
  category: "date-time",
  summary:
    "See today's day number, the days left in the year and the ISO week, or turn a day number into its date.",
  tags: ["date", "calendar", "day-number", "julian-date", "iso-week"],
  runtime: "client",
  status: "stable",
  input: z.object({
    date: z.string().max(10),
    year: z.number().int().min(MIN_YEAR).max(MAX_YEAR),
    day: z.number().int().min(1).max(366),
  }),
  related: [
    "date-difference-calculator",
    "age-calculator",
    "unix-timestamp-converter",
    "time-zone-converter",
  ],
  added: "2026-12-23",
  updated: "2026-12-23",
});
