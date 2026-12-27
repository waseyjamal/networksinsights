import { defineTool } from "@networksinsights/tool-sdk";
import { z } from "zod";

export default defineTool({
  id: "mutual-fund-lumpsum-calculator",
  name: "Mutual Fund Lumpsum Calculator",
  category: "calculators",
  summary:
    "Estimate what a one-time mutual fund investment could grow to, the sum needed for a goal, or the yearly return (CAGR) earned, with inflation and a table.",
  tags: ["lumpsum", "mutual-fund", "investment", "cagr", "inflation", "india"],
  runtime: "client",
  status: "stable",
  input: z.object({
    amount: z.string(),
    rate: z.string(),
    years: z.string(),
    inflation: z.string(),
    cost: z.string(),
  }),
  related: ["sip-calculator", "compound-interest-calculator", "nps-calculator", "fd-calculator"],
  added: "2026-12-23",
  updated: "2026-12-23",
});
