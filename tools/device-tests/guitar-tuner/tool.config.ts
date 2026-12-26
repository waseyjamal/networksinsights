import { defineTool } from "@networksinsights/tool-sdk";
import { z } from "zod";
import { A4, TUNINGS, type TuningId } from "./logic";

export default defineTool({
  id: "guitar-tuner",
  name: "Guitar and Ukulele Tuner",
  category: "device-tests",
  summary:
    "Tune a guitar, bass or ukulele with your microphone, string by string, and see how many cents each one is off.",
  tags: ["guitar", "ukulele", "bass", "tuner", "microphone", "music"],
  runtime: "client",
  status: "beta",
  input: z.object({
    tuning: z.enum(Object.keys(TUNINGS) as [TuningId, ...TuningId[]]),
    a4: z.number().min(A4.min).max(A4.max),
  }),
  // The page may ask for the microphone and keep the screen on, for this site only; the browser
  // still asks the visitor before it turns the microphone on.
  security: { adr: "0101", permissions: ["microphone", "screen-wake-lock"] },
  related: ["microphone-test", "audio-cutter", "audio-noise-remover", "stopwatch"],
  added: "2026-12-26",
  updated: "2026-12-26",
});
