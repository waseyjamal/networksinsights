import { defineTool } from "@networksinsights/tool-sdk";
import { z } from "zod";
import { BASES, MAX_CODE } from "./logic";

export default defineTool({
  id: "binary-translator",
  name: "Binary Translator",
  category: "converters",
  summary:
    "Turn text into binary, hex, octal or decimal bytes and back again, with every character's bytes shown.",
  tags: ["binary", "text", "hex", "octal", "utf-8", "ascii"],
  runtime: "client",
  status: "stable",
  input: z.object({
    direction: z.enum(["encode", "decode"]),
    text: z.string().max(MAX_CODE),
    base: z.enum(BASES),
    separator: z.enum(["space", "comma", "line", "none"]),
    prefix: z.boolean(),
  }),
  related: ["base64", "url-encode-decode", "unit-converter", "number-to-words"],
  added: "2026-12-23",
  updated: "2026-12-23",
});
