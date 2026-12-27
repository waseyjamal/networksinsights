import { defineTool } from "@networksinsights/tool-sdk";
import { z } from "zod";
import { LIMITS } from "./logic";

export default defineTool({
  id: "compare-excel-files",
  name: "Compare Two Excel Files",
  category: "converters",
  summary:
    "Compare two Excel or CSV files and see every added, removed and changed row and cell, matched by an ID column or by position.",
  tags: ["excel", "compare", "difference", "csv", "spreadsheet"],
  accepts: ["XLSX", "CSV"],
  produces: ["XLSX"],
  runtime: "worker",
  status: "stable",
  input: z.object({
    match: z.enum(["auto", "order", "column"]),
    column: z.string(),
    ignoreCase: z.boolean(),
    ignoreSpaces: z.boolean(),
  }),
  limits: { maxInputBytes: LIMITS.maxInputBytes, maxFiles: LIMITS.maxFiles },
  related: ["diff-checker", "excel-to-pdf", "csv-to-json", "pdf-table-to-excel"],
  added: "2026-12-24",
  updated: "2026-12-24",
});
