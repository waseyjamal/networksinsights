import { defineTool } from "@networksinsights/tool-sdk";
import { z } from "zod";
import { LIMITS, LINES, type LinePlace, LOOKS, type LookId, SPEED } from "./logic";

export default defineTool({
  id: "teleprompter",
  name: "Teleprompter",
  category: "video-audio",
  summary:
    "Read your script from a scrolling screen, mirrored for teleprompter glass, at a pace set in words a minute.",
  tags: ["teleprompter", "script", "autocue", "speech", "video"],
  accepts: ["Plain text", "TXT", "DOCX"],
  runtime: "worker",
  status: "beta",
  input: z.object({
    script: z.string().max(LIMITS.maxCharacters),
    speed: z.number().int().min(SPEED.min).max(SPEED.max),
    size: z.number(),
    margin: z.number(),
    line: z.enum(Object.keys(LINES) as [LinePlace, ...LinePlace[]]),
    look: z.enum(Object.keys(LOOKS) as [LookId, ...LookId[]]),
    countdown: z.number(),
    mirror: z.boolean(),
    flip: z.boolean(),
    screenOn: z.boolean(),
  }),
  limits: { maxInputBytes: LIMITS.maxFileBytes, maxFiles: 1 },
  // May keep the screen on while the script moves, on this page only (ADR 0101).
  security: { adr: "0101", permissions: ["screen-wake-lock"] },
  keeps: { what: "your script and settings" },
  related: ["screen-recorder", "webcam-test", "microphone-test", "word-counter", "video-trimmer"],
  added: "2026-12-26",
  updated: "2026-12-26",
});
