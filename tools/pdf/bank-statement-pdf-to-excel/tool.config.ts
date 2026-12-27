import { defineTool } from "@networksinsights/tool-sdk";
import { z } from "zod";
import { LIMITS } from "./logic";

export default defineTool({
  id: "bank-statement-pdf-to-excel",
  name: "Bank Statement PDF to Excel",
  category: "pdf",
  summary:
    "Turn bank statement PDFs into one Excel or CSV sheet with real dates, debits, credits and balances, and see any row that does not add up.",
  tags: ["bank-statement", "pdf", "excel", "csv", "transactions"],
  accepts: ["PDF"],
  produces: ["XLSX", "CSV"],
  runtime: "worker",
  status: "stable",
  input: z.object({ order: z.enum(["auto", "dmy", "mdy"]), year: z.string().max(4) }),
  limits: { maxInputBytes: LIMITS.maxInputBytes, maxFiles: LIMITS.maxFiles },
  related: ["pdf-table-to-excel", "compare-excel-files", "unlock-pdf", "csv-to-json"],
  added: "2026-12-24",
  updated: "2026-12-24",
});
