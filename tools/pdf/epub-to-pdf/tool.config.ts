import { defineTool } from "@networksinsights/tool-sdk";
import { z } from "zod";
import { LIMITS } from "./logic";

export default defineTool({
  id: "epub-to-pdf",
  name: "EPUB to PDF",
  category: "pdf",
  summary:
    "Turn an EPUB e-book into a PDF with chapters, pictures, a clickable contents list and bookmarks, on the paper and text size you choose.",
  tags: ["epub", "ebook", "pdf", "convert", "print"],
  accepts: ["EPUB"],
  produces: ["PDF"],
  runtime: "worker",
  status: "beta",
  input: z.object({ size: z.number(), contents: z.boolean(), numbers: z.boolean() }),
  limits: { maxInputBytes: LIMITS.maxInputBytes, maxFiles: LIMITS.maxFiles },
  related: ["word-to-pdf", "pdf-to-text", "merge-pdf", "compress-pdf"],
  added: "2026-12-24",
  updated: "2026-12-24",
});
