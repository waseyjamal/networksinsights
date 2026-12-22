import { defineTool } from "@networksinsights/tool-sdk";
import { z } from "zod";
import { LIMITS } from "./logic";

export default defineTool({
  id: "pdf-to-word",
  name: "PDF to Word",
  category: "pdf",
  summary:
    "Turn a PDF into an editable Word document in your browser, with its paragraphs, headings, bold and italic text and pictures.",
  tags: ["pdf", "word", "docx", "convert"],
  accepts: ["PDF"],
  produces: ["DOCX"],
  runtime: "worker",
  status: "stable",
  input: z.object({
    which: z.enum(["all", "chosen"]),
    pages: z.string().max(1000),
    pageBreaks: z.boolean(),
  }),
  limits: { maxInputBytes: LIMITS.maxInputBytes, maxFiles: LIMITS.maxFiles },
  related: ["word-to-pdf", "pdf-to-text", "pdf-table-to-excel", "ocr"],
  added: "2026-12-22",
  updated: "2026-12-22",
});
