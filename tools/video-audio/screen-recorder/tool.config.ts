import { defineTool } from "@networksinsights/tool-sdk";
import { z } from "zod";
import { CONTAINERS, type Container, QUALITIES, type Quality } from "./logic";

export default defineTool({
  id: "screen-recorder",
  name: "Screen Recorder",
  category: "video-audio",
  summary:
    "Record your screen, a window or a browser tab, with its sound and your microphone if you like, and save it as MP4 or WebM.",
  tags: ["screen-recorder", "screen-capture", "record", "tutorial", "microphone", "video"],
  produces: ["MP4", "WebM"],
  runtime: "worker",
  status: "beta",
  input: z.object({
    container: z.enum(Object.keys(CONTAINERS) as [Container, ...Container[]]),
    quality: z.enum(Object.keys(QUALITIES) as [Quality, ...Quality[]]),
    screenSound: z.boolean(),
    microphone: z.boolean(),
  }),
  // The page may ask for the screen and the microphone, for this site only; the browser still
  // asks the visitor, and shows while either is in use.
  security: { adr: "0079", permissions: ["display-capture", "microphone"] },
  related: [
    "video-trimmer",
    "video-compressor",
    "subtitle-generator",
    "video-to-gif",
    "webcam-test",
  ],
  added: "2026-12-12",
  updated: "2026-12-12",
});
