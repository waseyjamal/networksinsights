import { defineTool } from "@networksinsights/tool-sdk";
import { z } from "zod";
import { LIMITS, PAPERS, type PaperId } from "./logic";

export default defineTool({
  id: "poster-printer",
  name: "Poster Printer",
  category: "image",
  summary:
    "Print a large poster on a normal printer: split a photo or a PDF page over many A4, A3 or Letter sheets, with overlap and cutting marks.",
  tags: ["poster", "tile", "split", "enlarge", "print"],
  accepts: ["JPG", "PNG", "WebP", "PDF"],
  produces: ["PDF"],
  runtime: "worker",
  status: "stable",
  input: z.object({
    paper: z.enum(Object.keys(PAPERS) as [PaperId, ...PaperId[]]),
    across: z.number().int().min(1).max(30),
    margin: z.number().min(0).max(40),
    overlap: z.number().min(0).max(60),
  }),
  limits: { maxInputBytes: LIMITS.maxInputBytes, maxFiles: 1 },
  related: ["image-grid-splitter", "image-upscaler", "crop-pdf"],
  added: "2026-12-24",
  updated: "2026-12-24",
});
