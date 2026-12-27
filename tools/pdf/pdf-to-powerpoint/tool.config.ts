import { defineTool } from "@networksinsights/tool-sdk";
import { z } from "zod";
import { LIMITS } from "./logic";

export default defineTool({
  id: "pdf-to-powerpoint",
  name: "PDF to PowerPoint",
  category: "pdf",
  summary:
    "Turn each page of a PDF into a PowerPoint slide, with its text in boxes you can edit over a picture of the rest of the page.",
  tags: ["pdf", "powerpoint", "pptx", "slides", "convert"],
  accepts: ["PDF"],
  produces: ["PPTX"],
  runtime: "worker",
  status: "beta",
  input: z.object({ mode: z.enum(["editable", "pictures"]), pages: z.string() }),
  limits: { maxInputBytes: LIMITS.maxInputBytes, maxFiles: LIMITS.maxFiles },
  related: ["pdf-to-word", "pdf-to-jpg", "pdf-table-to-excel", "image-to-pdf"],
  added: "2026-12-25",
  updated: "2026-12-25",
});
