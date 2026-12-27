import { defineTool } from "@networksinsights/tool-sdk";
import { z } from "zod";
import { LIMITS } from "./logic";

export default defineTool({
  id: "pdf-table-to-excel",
  name: "PDF Table to Excel",
  category: "pdf",
  summary:
    "Turn the tables in a PDF, such as a bank statement or an invoice, into an Excel or CSV file, with a preview, without uploading it.",
  tags: ["pdf", "excel", "xlsx", "csv", "table", "bank-statement"],
  accepts: ["PDF"],
  produces: ["XLSX", "CSV"],
  runtime: "worker",
  status: "beta",
  input: z.object({
    which: z.enum(["all", "chosen"]),
    pages: z.string().max(1000),
    joinPages: z.boolean(),
    joinWrapped: z.boolean(),
  }),
  limits: { maxInputBytes: LIMITS.maxInputBytes, maxFiles: LIMITS.maxFiles },
  related: [
    "bank-statement-pdf-to-excel",
    "pdf-to-text",
    "ocr",
    "csv-to-json",
    "split-pdf",
    "unlock-pdf",
  ],
  added: "2026-12-12",
  updated: "2026-12-12",
});
