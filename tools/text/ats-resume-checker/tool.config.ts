import { defineTool } from "@networksinsights/tool-sdk";
import { z } from "zod";
import { LIMITS } from "./logic";

export default defineTool({
  id: "ats-resume-checker",
  name: "ATS Resume Checker",
  category: "text",
  summary:
    "See the plain text that hiring software can read from your resume, what may get lost, and which words of a job advert are missing.",
  tags: ["resume", "cv", "ats", "job", "keywords"],
  accepts: ["PDF", "DOCX"],
  produces: ["Plain text"],
  runtime: "worker",
  status: "beta",
  input: z.object({ kind: z.enum(["pdf", "docx"]) }),
  limits: { maxInputBytes: LIMITS.maxInputBytes, maxFiles: LIMITS.maxFiles },
  related: ["readability-checker", "word-to-pdf", "pdf-to-text", "compress-pdf"],
  added: "2026-12-24",
  updated: "2026-12-24",
});
