import { defineTool } from "@networksinsights/tool-sdk";
import { z } from "zod";
import { LIMITS } from "./logic";

export default defineTool({
  id: "word-to-pdf",
  name: "Word to PDF Converter",
  category: "pdf",
  summary:
    "Turn a Word document into a PDF in your browser, with its headings, lists, tables, pictures, headers and footers, Hindi included.",
  tags: ["word", "docx", "pdf", "convert"],
  accepts: ["DOCX"],
  produces: ["PDF"],
  runtime: "worker",
  status: "stable",
  input: z.object({}),
  limits: { maxInputBytes: LIMITS.maxInputBytes, maxFiles: LIMITS.maxFiles },
  related: ["pdf-to-word", "merge-pdf", "compress-pdf", "add-page-numbers-to-pdf"],
  added: "2026-12-22",
  updated: "2026-12-22",
});
