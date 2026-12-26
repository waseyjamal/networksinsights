import { defineTool } from "@networksinsights/tool-sdk";
import { z } from "zod";
import { LIMITS } from "./logic";

export default defineTool({
  id: "rar-7z-extractor",
  name: "RAR and 7Z Extractor",
  category: "converters",
  summary:
    "Open RAR and 7Z files on any device, also split and password protected ones, and save the files inside one by one or as a ZIP.",
  tags: ["rar", "7z", "unzip", "archive", "extract"],
  accepts: ["RAR", "7Z"],
  produces: ["ZIP", "Any file"],
  runtime: "worker",
  status: "beta",
  input: z.object({ password: z.string().max(LIMITS.password) }),
  limits: { maxInputBytes: LIMITS.maxInputBytes, maxFiles: LIMITS.maxFiles },
  related: ["zip-create-extract", "file-encrypt-decrypt", "msg-eml-viewer"],
  added: "2026-12-26",
  updated: "2026-12-26",
});
