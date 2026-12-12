import { defineTool } from "@networksinsights/tool-sdk";
import { z } from "zod";
import { LIMITS } from "./logic";

export default defineTool({
  id: "subtitle-generator",
  name: "Auto Subtitle Generator",
  category: "video-audio",
  summary:
    "Make SRT or VTT subtitles from an English video or recording of up to three minutes, with the Whisper tiny model running in your browser.",
  tags: ["subtitles", "captions", "srt", "vtt", "whisper", "ai"],
  accepts: ["MP4", "MOV", "WebM", "MKV", "MP3", "WAV", "M4A"],
  produces: ["SRT", "VTT", "TXT"],
  runtime: "worker",
  status: "beta",
  input: z.object({}),
  limits: { maxInputBytes: LIMITS.maxInputBytes, maxFiles: 1 },
  related: [
    "speech-to-text",
    "video-to-audio",
    "video-trimmer",
    "audio-cutter",
    "video-compressor",
  ],
  added: "2026-12-12",
  updated: "2026-12-12",
});
