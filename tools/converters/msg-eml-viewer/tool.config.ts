import { defineTool } from "@networksinsights/tool-sdk";
import { z } from "zod";
import { LIMITS } from "./logic";

export default defineTool({
  id: "msg-eml-viewer",
  name: "Outlook MSG and EML Viewer",
  category: "converters",
  summary:
    "Open .msg and .eml emails without Outlook: read the message, see where its links lead, save the attachments or keep it as a PDF.",
  tags: ["msg", "eml", "outlook", "email", "viewer"],
  accepts: ["MSG", "EML"],
  produces: ["PDF"],
  runtime: "worker",
  status: "beta",
  input: z.object({ paper: z.enum(["a4", "letter"]) }),
  limits: { maxInputBytes: LIMITS.maxInputBytes, maxFiles: LIMITS.maxFiles },
  related: ["email-header-analyzer", "word-to-pdf", "epub-to-pdf", "zip-create-extract"],
  added: "2026-12-25",
  updated: "2026-12-25",
});
