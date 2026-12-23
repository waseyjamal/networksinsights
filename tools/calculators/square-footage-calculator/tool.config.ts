import { defineTool } from "@networksinsights/tool-sdk";
import { z } from "zod";
import { MAX_SHAPES } from "./logic";

export default defineTool({
  id: "square-footage-calculator",
  name: "Square Footage Calculator",
  category: "calculators",
  summary:
    "Find the area of rooms and odd shapes in square feet, with material, waste and cost worked out.",
  tags: ["square-feet", "area", "flooring", "room", "cost"],
  runtime: "client",
  status: "stable",
  input: z.object({
    system: z.enum(["feet", "metres"]),
    shapes: z
      .array(
        z.object({
          kind: z.enum(["rectangle", "triangle", "circle", "trapezoid", "lshape"]),
          sides: z.array(z.string()).max(4),
          remove: z.boolean(),
        }),
      )
      .max(MAX_SHAPES),
    waste: z.string(),
    box: z.string(),
    price: z.string(),
    priceUnit: z.enum(["area", "box"]),
  }),
  related: ["unit-converter", "percentage-calculator", "fraction-calculator"],
  added: "2026-12-23",
  updated: "2026-12-23",
});
