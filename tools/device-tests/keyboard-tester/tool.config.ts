import { defineTool } from "@networksinsights/tool-sdk";
import { z } from "zod";

export default defineTool({
  id: "keyboard-tester",
  name: "Keyboard Tester",
  category: "device-tests",
  summary:
    "Test every key of your keyboard in your browser: each key lights up as you press it, and see how many keys it registers at once.",
  tags: ["keyboard", "keys", "rollover", "test"],
  runtime: "client",
  status: "beta",
  input: z.object({ numpad: z.boolean() }),
  related: ["webcam-test", "dead-pixel-test"],
  added: "2026-12-14",
  updated: "2026-12-14",
});
