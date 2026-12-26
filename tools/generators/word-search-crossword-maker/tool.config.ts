import { defineTool } from "@networksinsights/tool-sdk";
import { z } from "zod";
import { GRID, KINDS, LEVELS, type Level, LIMITS, LISTS, SHAPES, type Shape } from "./logic";

export default defineTool({
  id: "word-search-crossword-maker",
  name: "Word Search and Crossword Maker",
  category: "generators",
  summary:
    "Make a word search or a crossword from your own words and clues, and print it with its answer page.",
  tags: ["word-search", "crossword", "puzzle", "worksheet", "print"],
  produces: ["PDF", "PNG"],
  runtime: "worker",
  status: "beta",
  input: z.object({
    heading: z.string().max(LIMITS.heading),
    kind: z.enum(KINDS),
    text: z.string().max(LIMITS.text),
    size: z.number().int().min(0).max(GRID.max),
    level: z.enum(Object.keys(LEVELS) as [Level, ...Level[]]),
    shape: z.enum(Object.keys(SHAPES) as [Shape, ...Shape[]]),
    list: z.enum(LISTS),
    named: z.boolean(),
  }),
  keeps: { what: "your puzzle" },
  related: ["handwriting-worksheet-maker", "school-timetable-maker", "certificate-maker"],
  added: "2026-12-26",
  updated: "2026-12-26",
});
