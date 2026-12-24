import { defineTool } from "@networksinsights/tool-sdk";
import { LIST_LIMITS } from "@networksinsights/tool-sdk/lists";
import { z } from "zod";
import { LIMITS, TYPES } from "./logic";

export default defineTool({
  id: "barcode-generator",
  name: "Barcode Generator",
  category: "generators",
  summary:
    "Make EAN, UPC, Code 128, GS1-128, Code 39 and ITF-14 barcodes from one number, a list or an Excel file, as images or label sheets.",
  tags: ["barcode", "ean", "upc", "code-128", "labels"],
  accepts: ["XLSX", "CSV"],
  produces: ["PNG", "SVG", "PDF", "ZIP"],
  runtime: "worker",
  status: "stable",
  input: z.object({
    type: z.enum(TYPES),
    values: z.array(z.string()).max(LIMITS.maxCodes),
    module: z.number().min(LIMITS.module.min).max(LIMITS.module.max),
    height: z.number().min(LIMITS.height.min).max(LIMITS.height.max),
    text: z.boolean(),
  }),
  limits: { maxInputBytes: LIST_LIMITS.maxInputBytes, maxFiles: 1 },
  related: ["qr-code-generator", "invoice-generator"],
  added: "2026-12-24",
  updated: "2026-12-24",
});
