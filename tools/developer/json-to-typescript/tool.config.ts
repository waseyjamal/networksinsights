import { defineTool } from "@networksinsights/tool-sdk";
import { z } from "zod";
import { MAX_CHARS, STYLES } from "./logic";

export default defineTool({
  id: "json-to-typescript",
  name: "JSON to TypeScript",
  category: "developer",
  summary:
    "Turn a JSON sample into TypeScript interfaces or types, with optional keys and unions worked out from every item, in your browser.",
  tags: ["json", "typescript", "types", "interface"],
  runtime: "client",
  status: "beta",
  input: z.object({
    text: z.string().max(MAX_CHARS),
    rootName: z.string().max(100),
    style: z.enum(STYLES),
    exported: z.boolean(),
  }),
  limits: { maxInputBytes: MAX_CHARS },
  related: ["json-formatter", "csv-to-json", "json-to-csv", "yaml-formatter"],
  added: "2026-12-14",
  updated: "2026-12-14",
});
