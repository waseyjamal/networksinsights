import { defineTool } from "@networksinsights/tool-sdk";
import { z } from "zod";
import { MAX_TOTAL_CHARACTERS } from "./logic";

export default defineTool({
  id: "online-notepad",
  name: "Online Notepad",
  category: "text",
  summary:
    "A notepad in your browser that keeps your notes on this device, with several notes, find and replace, counts and .txt files.",
  tags: ["notepad", "notes", "text-editor", "autosave", "txt"],
  runtime: "client",
  status: "stable",
  input: z.object({
    text: z.string().max(MAX_TOTAL_CHARACTERS),
    find: z.string(),
    replacement: z.string(),
    matchCase: z.boolean(),
    wholeWord: z.boolean(),
  }),
  related: ["word-counter", "case-converter", "remove-duplicate-lines", "diff-checker"],
  keeps: { what: "your notes" },
  added: "2026-12-17",
  updated: "2026-12-17",
});
