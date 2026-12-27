import { defineTool } from "@networksinsights/tool-sdk";
import { z } from "zod";
import { LIMITS } from "./logic";

export default defineTool({
  id: "vocal-remover",
  name: "Vocal Remover",
  category: "video-audio",
  summary:
    "Take the voice out of a song for karaoke, or keep only the voice. The song never leaves your device.",
  tags: ["vocals", "karaoke", "instrumental", "music", "ai"],
  accepts: ["MP3", "WAV", "M4A", "OGG", "FLAC"],
  produces: ["MP3", "WAV", "M4A"],
  runtime: "worker",
  status: "beta",
  input: z.object({ output: z.enum(["mp3", "wav", "m4a"]) }),
  limits: { maxInputBytes: LIMITS.maxInputBytes, maxFiles: LIMITS.maxFiles },
  related: ["audio-noise-remover", "audio-cutter", "audio-to-mp3", "audio-to-video"],
  added: "2026-12-27",
  updated: "2026-12-27",
});
