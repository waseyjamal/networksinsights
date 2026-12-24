import { defineTool } from "@networksinsights/tool-sdk";
import { LIST_LIMITS } from "@networksinsights/tool-sdk/lists";
import { z } from "zod";
import { ALIGNS, FONTS, LIMITS } from "./logic";

export default defineTool({
  id: "address-label-maker",
  name: "Address Label Maker",
  category: "generators",
  summary:
    "Turn a list of addresses, pasted or from Excel, into a PDF that prints on A4 or US Letter label sheets, starting at any free label.",
  tags: ["labels", "address", "mailing", "print", "avery"],
  accepts: ["XLSX", "CSV"],
  produces: ["PDF"],
  runtime: "worker",
  status: "stable",
  input: z.object({
    addresses: z.array(z.array(z.string())).max(LIMITS.maxAddresses),
    template: z.string(),
    font: z.enum(FONTS),
    align: z.enum(ALIGNS),
    start: z.number().int().min(1),
    copies: z.number().int().min(1).max(LIMITS.maxLabels),
  }),
  limits: { maxInputBytes: LIST_LIMITS.maxInputBytes, maxFiles: 1 },
  related: ["barcode-generator", "excel-to-pdf"],
  added: "2026-12-24",
  updated: "2026-12-24",
});
