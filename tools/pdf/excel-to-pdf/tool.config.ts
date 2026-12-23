import { defineTool } from "@networksinsights/tool-sdk";
import { z } from "zod";
import { LIMITS } from "./logic";

export default defineTool({
  id: "excel-to-pdf",
  name: "Excel to PDF Converter",
  category: "pdf",
  summary:
    "Turn an Excel workbook into a PDF with its formats, colours, borders and merged cells, fitted to the page width, Hindi included.",
  tags: ["excel", "xlsx", "pdf", "convert"],
  accepts: ["XLSX"],
  produces: ["PDF"],
  runtime: "worker",
  status: "stable",
  input: z.object({
    fit: z.enum(["width", "file", "actual"]),
    paper: z.enum(["auto", "a4", "a3", "letter", "legal"]),
    orientation: z.enum(["auto", "portrait", "landscape"]),
    gridLines: z.boolean(),
    region: z.enum(["us", "in", "other"]),
  }),
  limits: { maxInputBytes: LIMITS.maxInputBytes, maxFiles: LIMITS.maxFiles },
  related: ["word-to-pdf", "compare-excel-files", "merge-pdf", "pdf-table-to-excel"],
  added: "2026-12-24",
  updated: "2026-12-24",
});
