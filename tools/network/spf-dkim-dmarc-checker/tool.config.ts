import { defineTool } from "@networksinsights/tool-sdk";
import { z } from "zod";

export default defineTool({
  id: "spf-dkim-dmarc-checker",
  name: "SPF DKIM DMARC Checker",
  category: "network",
  summary:
    "Check a domain's SPF, DKIM and DMARC records: follow every include, count the 10-lookup limit, read the DMARC policy and the DKIM key.",
  tags: ["spf", "dkim", "dmarc", "email", "deliverability", "dns"],
  runtime: "client",
  status: "beta",
  input: z.object({
    domain: z.string(),
    selectors: z.string(),
    resolver: z.enum(["cloudflare", "google"]),
  }),
  // The page may ask these two DNS services, and only them; its privacy line names them (ADR 0082).
  security: {
    adr: "0082",
    sources: { "connect-src": ["https://cloudflare-dns.com", "https://dns.google"] },
  },
  related: ["dns-lookup", "email-header-analyzer", "subnet-calculator", "meta-tag-generator"],
  added: "2026-12-13",
  updated: "2026-12-13",
});
