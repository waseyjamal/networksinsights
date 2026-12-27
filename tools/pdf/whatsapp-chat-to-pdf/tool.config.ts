import { defineTool } from "@networksinsights/tool-sdk";
import { z } from "zod";
import { LIMITS } from "./logic";

export default defineTool({
  id: "whatsapp-chat-to-pdf",
  name: "WhatsApp Chat to PDF",
  category: "pdf",
  summary:
    "Turn an exported WhatsApp chat into a PDF you can read and print, with names, dates, photos and emoji, for all or some of its days.",
  tags: ["whatsapp", "chat", "pdf", "export", "print"],
  accepts: ["TXT", "ZIP"],
  produces: ["PDF"],
  runtime: "worker",
  status: "beta",
  input: z.object({ title: z.string(), from: z.string(), to: z.string() }),
  limits: { maxInputBytes: LIMITS.maxInputBytes, maxFiles: LIMITS.maxFiles },
  related: ["word-to-pdf", "merge-pdf", "zip-create-extract", "compress-pdf"],
  added: "2026-12-24",
  updated: "2026-12-24",
});
