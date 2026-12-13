import { defineTool } from "@networksinsights/tool-sdk";
import { z } from "zod";
import { LIMITS, STRENGTH } from "./logic";

export default defineTool({
  id: "audio-noise-remover",
  name: "Audio Noise Remover",
  category: "video-audio",
  summary:
    "Remove steady background noise, such as a fan or room hiss, from a voice recording in your browser.",
  tags: ["noise", "denoise", "audio", "voice", "hiss"],
  accepts: ["WAV", "M4A", "OGG", "WebM"],
  produces: ["WAV", "M4A", "OGG"],
  runtime: "worker",
  status: "beta",
  input: z.object({
    strength: z.number().int().min(STRENGTH.min).max(STRENGTH.max),
    output: z.enum(["wav", "m4a", "ogg"]),
  }),
  limits: { maxInputBytes: LIMITS.maxInputBytes, maxFiles: LIMITS.maxFiles },
  budget: {
    maxOnDemandJsKb: 3400,
    reason:
      "RNNoise, a noise suppressor compiled to WebAssembly with its model inline (about 3.1 MB gzip), loaded only when the visitor presses Remove noise (ADR 0083)",
  },
  related: ["audio-silence-remover", "audio-converter", "speech-to-text", "audio-cutter"],
  added: "2026-12-13",
  updated: "2026-12-13",
});
