import { defineTool } from "@networksinsights/tool-sdk";
import { z } from "zod";
import {
  HANDS,
  type HandId,
  HEIGHTS,
  LIMITS,
  PAPERS,
  type PaperId,
  RULINGS,
  type Ruling,
  TRACES,
  type Trace,
} from "./logic";

export default defineTool({
  id: "handwriting-worksheet-maker",
  name: "Handwriting Worksheet Maker",
  category: "generators",
  summary:
    "Turn any words into tracing practice sheets: print, joined or Hindi letters as dots or outlines on ruled lines, saved as a PDF.",
  tags: ["handwriting", "worksheet", "tracing", "hindi", "kids"],
  produces: ["PDF"],
  runtime: "worker",
  status: "stable",
  input: z.object({
    text: z.string().max(LIMITS.maxText),
    hand: z.enum(Object.keys(HANDS) as [HandId, ...HandId[]]),
    trace: z.enum(Object.keys(TRACES) as [Trace, ...Trace[]]),
    ruling: z.enum(Object.keys(RULINGS) as [Ruling, ...Ruling[]]),
    height: z.union(HEIGHTS.map((height) => z.literal(height))),
    paper: z.enum(Object.keys(PAPERS) as [PaperId, ...PaperId[]]),
  }),
  related: ["certificate-maker", "word-to-pdf"],
  added: "2026-12-24",
  updated: "2026-12-24",
});
