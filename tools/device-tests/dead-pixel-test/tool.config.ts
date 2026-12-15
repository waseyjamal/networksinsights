import { defineTool } from "@networksinsights/tool-sdk";
import { z } from "zod";

export default defineTool({
  id: "dead-pixel-test",
  name: "Dead Pixel Test",
  category: "device-tests",
  summary:
    "Check a screen for dead or stuck pixels: fill it with solid black, white, red, green, blue and grey, full screen, one colour at a time.",
  tags: ["screen", "monitor", "pixels", "display"],
  runtime: "client",
  status: "beta",
  input: z.object({ colour: z.number().int().min(0).max(5) }),
  related: ["keyboard-tester", "webcam-test", "color-blindness-simulator"],
  added: "2026-12-14",
  updated: "2026-12-14",
});
