import { defineTool } from "@networksinsights/tool-sdk";
import { z } from "zod";
import { LIMITS } from "./logic";

export default defineTool({
  id: "protect-pdf",
  name: "Protect PDF with Password",
  category: "pdf",
  summary:
    "Lock a PDF with a password before you send it, and limit printing, copying or changes, with AES-256 encryption done on your device.",
  tags: ["pdf", "password", "protect", "encrypt", "lock"],
  accepts: ["PDF"],
  produces: ["PDF"],
  runtime: "worker",
  status: "beta",
  input: z.object({ open: z.string(), lift: z.string() }),
  limits: { maxInputBytes: LIMITS.maxInputBytes, maxFiles: LIMITS.maxFiles },
  budget: {
    maxOnDemandJsKb: 3000,
    reason:
      "PDFium compiled to WebAssembly encrypts the PDF and PDF.js checks the copy; both load only when the visitor chooses a PDF",
  },
  related: ["unlock-pdf", "redact-pdf", "compress-pdf", "watermark-pdf"],
  added: "2026-12-24",
  updated: "2026-12-24",
});
