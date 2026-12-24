import { defineTool } from "@networksinsights/tool-sdk";
import { z } from "zod";
import { LIMITS } from "./logic";

export default defineTool({
  id: "kruti-dev-to-unicode",
  name: "Kruti Dev to Unicode Converter",
  category: "converters",
  summary:
    "Turn Kruti Dev 010 text into Unicode Hindi and back, or convert a whole Word file and leave its English words as they are.",
  tags: ["kruti-dev", "unicode", "hindi", "mangal", "devanagari"],
  accepts: ["DOCX", "Plain text"],
  produces: ["DOCX", "Plain text"],
  runtime: "worker",
  status: "beta",
  input: z.object({ text: z.string() }),
  limits: { maxInputBytes: LIMITS.maxInputBytes, maxFiles: LIMITS.maxFiles },
  related: ["word-to-pdf", "ocr", "word-counter", "handwriting-worksheet-maker"],
  added: "2026-12-24",
  updated: "2026-12-24",
});
