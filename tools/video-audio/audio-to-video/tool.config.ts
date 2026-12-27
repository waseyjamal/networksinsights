import { defineTool } from "@networksinsights/tool-sdk";
import { z } from "zod";
import { LIMITS, PICTURES, SHAPE_IDS, WAVES } from "./logic";

export default defineTool({
  id: "audio-to-video",
  name: "Audio to Video with Waveform",
  category: "video-audio",
  summary:
    "Turn a song, podcast clip or voice note into a video with your picture, a title and a waveform that moves with the sound.",
  tags: ["audio", "video", "waveform", "podcast", "audiogram"],
  accepts: ["MP3", "WAV", "M4A", "OGG", "FLAC"],
  produces: ["MP4", "WebM"],
  runtime: "worker",
  status: "stable",
  input: z.object({
    wave: z.enum(WAVES),
    title: z.string().max(LIMITS.maxTitle),
    artist: z.string().max(LIMITS.maxTitle),
    picture: z.enum(PICTURES),
    colour: z.string().regex(/^#[0-9a-f]{6}$/i),
    background: z.string().regex(/^#[0-9a-f]{6}$/i),
    shape: z.enum(SHAPE_IDS),
    quality: z.enum(["full", "light"]),
  }),
  limits: { maxInputBytes: LIMITS.maxInputBytes, maxFiles: LIMITS.maxFiles },
  related: ["audio-cutter", "video-to-audio", "subtitle-generator", "resize-video"],
  added: "2026-12-24",
  updated: "2026-12-24",
});
