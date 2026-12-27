import { defineTool } from "@networksinsights/tool-sdk";
import { z } from "zod";
import { SOURCE_TYPES } from "./logic";

export default defineTool({
  id: "citation-generator",
  name: "Citation Generator",
  category: "generators",
  summary:
    "Make references and in-text citations in APA, MLA, Harvard and Chicago style, filled in from a DOI or an ISBN or typed by hand.",
  tags: ["citation", "apa", "mla", "harvard", "chicago", "bibliography"],
  runtime: "client",
  status: "beta",
  input: z.object({ type: z.enum(SOURCE_TYPES), title: z.string() }),
  // The page may ask Crossref and Open Library, and only them; its privacy line names them (ADR 0093).
  security: {
    adr: "0093",
    sources: { "connect-src": ["https://api.crossref.org", "https://openlibrary.org"] },
  },
  related: ["readability-checker", "word-counter", "case-converter", "url-encode-decode"],
  added: "2026-12-24",
  updated: "2026-12-24",
});
