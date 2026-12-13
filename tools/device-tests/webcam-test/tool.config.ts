import { defineTool } from "@networksinsights/tool-sdk";
import { z } from "zod";
import { RESOLUTIONS, type Resolution } from "./logic";

export default defineTool({
  id: "webcam-test",
  name: "Webcam Test",
  category: "device-tests",
  summary:
    "Test your webcam in your browser: see its live picture, the resolution and frame rate it really delivers, and save a snapshot.",
  tags: ["webcam", "camera", "test", "video-call", "resolution", "frame-rate"],
  produces: ["PNG"],
  runtime: "client",
  status: "beta",
  input: z.object({
    resolution: z.enum(Object.keys(RESOLUTIONS) as [Resolution, ...Resolution[]]),
    mirror: z.boolean(),
  }),
  // The page may ask for the camera, for this site only; the browser still asks the visitor.
  security: { adr: "0079", permissions: ["camera"] },
  related: ["screen-recorder", "passport-photo-maker", "background-remover", "crop-image"],
  added: "2026-12-12",
  updated: "2026-12-12",
});
