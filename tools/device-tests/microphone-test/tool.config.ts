import { defineTool } from "@networksinsights/tool-sdk";
import { z } from "zod";

export default defineTool({
  id: "microphone-test",
  name: "Microphone Test",
  category: "device-tests",
  summary:
    "Test your microphone in your browser: see its live level and waveform, check its settings, and record a short clip to play back.",
  tags: ["microphone", "mic", "audio", "test", "recording", "video-call"],
  produces: ["WebM", "M4A"],
  runtime: "client",
  status: "beta",
  input: z.object({
    echoCancellation: z.boolean(),
    noiseSuppression: z.boolean(),
    autoGainControl: z.boolean(),
  }),
  // The page may ask for the microphone, for this site only; the browser still asks the visitor.
  security: { adr: "0085", permissions: ["microphone"] },
  related: ["webcam-test", "screen-recorder", "audio-noise-remover", "speech-to-text"],
  added: "2026-12-15",
  updated: "2026-12-15",
});
