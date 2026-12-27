import { defineTool } from "@networksinsights/tool-sdk";
import { z } from "zod";

export default defineTool({
  id: "readability-checker",
  name: "Readability Checker",
  category: "text",
  summary:
    "Score English text with six readability formulas, including Flesch-Kincaid and SMOG, and see which sentences and words are hard to read.",
  tags: ["readability", "flesch", "grade-level", "writing"],
  runtime: "client",
  status: "beta",
  input: z.object({ text: z.string() }),
  related: ["word-counter", "ats-resume-checker", "diff-checker", "case-converter"],
  added: "2026-12-24",
  updated: "2026-12-24",
});
