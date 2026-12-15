import { defineTool } from "@networksinsights/tool-sdk";
import { z } from "zod";
import { MAX_DEADZONE } from "./logic";

export default defineTool({
  id: "gamepad-tester",
  name: "Gamepad Tester",
  category: "device-tests",
  summary:
    "Test your game controller in your browser: see every button, trigger and stick respond, measure stick drift, and try its rumble.",
  tags: ["gamepad", "controller", "joystick", "stick-drift", "test"],
  runtime: "client",
  status: "beta",
  input: z.object({ deadzone: z.number().min(0).max(MAX_DEADZONE) }),
  // The page may read game controllers, for this site only; a controller shows itself to the page
  // only after a button on it is pressed (ADR 0085).
  security: { adr: "0085", permissions: ["gamepad"] },
  related: ["keyboard-tester", "microphone-test", "webcam-test", "dead-pixel-test"],
  added: "2026-12-15",
  updated: "2026-12-15",
});
