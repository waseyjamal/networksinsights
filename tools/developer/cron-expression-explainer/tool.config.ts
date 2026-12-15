import { defineTool } from "@networksinsights/tool-sdk";
import { z } from "zod";
import { MAX_CHARS } from "./logic";

export default defineTool({
  id: "cron-expression-explainer",
  name: "Cron Expression Explainer",
  category: "developer",
  summary:
    "Explain a cron expression in plain English and list its next run times, in UTC or your own time zone, with every field checked.",
  tags: ["cron", "crontab", "schedule", "linux"],
  runtime: "client",
  status: "beta",
  input: z.object({ text: z.string().max(MAX_CHARS) }),
  limits: { maxInputBytes: MAX_CHARS },
  related: ["unix-timestamp-converter", "time-zone-converter", "chmod-calculator", "regex-tester"],
  added: "2026-12-14",
  updated: "2026-12-14",
});
