import { defineTool } from "@networksinsights/tool-sdk";
import { z } from "zod";

export default defineTool({
  id: "email-header-analyzer",
  name: "Email Header Analyzer",
  category: "network",
  summary:
    "Paste an email's headers to see every server it passed through, the delay at each hop, and its SPF, DKIM and DMARC results.",
  tags: ["email", "headers", "received", "spf", "dkim", "dmarc"],
  runtime: "client",
  status: "beta",
  input: z.object({ headers: z.string() }),
  limits: { maxInputBytes: 256 * 1024 },
  related: ["spf-dkim-dmarc-checker", "dns-lookup", "jwt-decoder", "diff-checker"],
  added: "2026-12-13",
  updated: "2026-12-13",
});
