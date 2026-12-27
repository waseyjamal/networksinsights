import { defineTool } from "@networksinsights/tool-sdk";
import { z } from "zod";

export default defineTool({
  id: "nps-calculator",
  name: "NPS Calculator",
  category: "calculators",
  summary:
    "Estimate your National Pension System corpus, the lump sum the exit rules allow and the monthly pension, for government and other subscribers in India.",
  tags: ["nps", "pension", "retirement", "annuity", "india"],
  runtime: "client",
  status: "stable",
  input: z.object({
    sector: z.enum(["other", "government"]),
    leaving: z.enum(["normal", "early", "late"]),
    age: z.string(),
    exit: z.string(),
    corpus: z.string(),
    monthly: z.string(),
    rise: z.string(),
    rate: z.string(),
    share: z.string(),
    annuityRate: z.string(),
    inflation: z.string(),
  }),
  related: ["mutual-fund-lumpsum-calculator", "sip-calculator", "income-tax-calculator-india"],
  added: "2026-12-23",
  updated: "2026-12-23",
});
