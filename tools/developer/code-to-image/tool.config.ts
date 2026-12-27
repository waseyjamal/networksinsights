import { defineTool } from "@networksinsights/tool-sdk";
import { z } from "zod";
import { LANGUAGE_IDS, LIMITS } from "./logic";
import { THEME_IDS } from "./themes";

export default defineTool({
  id: "code-to-image",
  name: "Code to Image Converter",
  category: "developer",
  summary:
    "Turn a piece of code into a sharp picture with syntax colours, line numbers and a window frame, ready for a post or a slide.",
  tags: ["code", "screenshot", "syntax-highlighting", "snippet"],
  accepts: ["Plain text"],
  produces: ["PNG"],
  runtime: "worker",
  status: "stable",
  input: z.object({
    code: z.string().min(1).max(LIMITS.maxCharacters),
    language: z.enum(["auto", ...LANGUAGE_IDS]),
    theme: z.enum(THEME_IDS),
    numbers: z.boolean(),
  }),
  related: ["screenshot-beautifier", "json-formatter", "sql-formatter", "regex-tester"],
  added: "2026-12-26",
  updated: "2026-12-26",
});
