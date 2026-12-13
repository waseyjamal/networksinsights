import { defineTool } from "@networksinsights/tool-sdk";
import { z } from "zod";
import { LOOKUP_TYPES, RESOLVER_CHOICES } from "./logic";

export default defineTool({
  id: "dns-lookup",
  name: "DNS Lookup",
  category: "network",
  summary:
    "Look up a domain's DNS records (A, AAAA, MX, TXT, NS, CNAME, SOA, CAA, SRV) or an IP address's name, through Cloudflare or Google DNS.",
  tags: ["dns", "domain", "records", "mx", "txt", "nameserver"],
  runtime: "client",
  status: "beta",
  input: z.object({
    name: z.string(),
    type: z.enum(LOOKUP_TYPES),
    resolver: z.enum(RESOLVER_CHOICES),
  }),
  // The page may ask these two DNS services, and only them; its privacy line names them (ADR 0082).
  security: {
    adr: "0082",
    sources: { "connect-src": ["https://cloudflare-dns.com", "https://dns.google"] },
  },
  related: [
    "spf-dkim-dmarc-checker",
    "email-header-analyzer",
    "subnet-calculator",
    "ipv6-expander-compressor",
  ],
  added: "2026-12-13",
  updated: "2026-12-13",
});
