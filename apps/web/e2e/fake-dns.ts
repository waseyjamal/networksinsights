import type { Page } from "@playwright/test";

// A pretend DNS for the DNS tools' specs (ADR 0082): it answers both services' JSON APIs from a
// small zone, so a spec never depends on the live internet, and logs every request so a spec can
// check what left the page and where. The answers have the shape and CORS header the real services
// send; Cloudflare's TXT data is quoted, as Cloudflare quotes it.

export const SERVICES = {
  cloudflare: "https://cloudflare-dns.com",
  google: "https://dns.google",
} as const;

const TYPES: Readonly<Record<string, number>> = {
  A: 1,
  NS: 2,
  CNAME: 5,
  SOA: 6,
  PTR: 12,
  MX: 15,
  TXT: 16,
  AAAA: 28,
  SRV: 33,
  CAA: 257,
};

/** One name's answer: its records as [type, data, ttl], or a status such as 3 (NXDOMAIN). */
export interface FakeAnswer {
  records?: [string, string, number?][];
  status?: number;
  authenticated?: boolean;
}

/** Answers by "TYPE name", per service; a question the zone does not hold gets an empty answer. */
export type FakeZone = Readonly<Record<string, FakeAnswer>>;

export interface DnsRequest {
  service: keyof typeof SERVICES;
  name: string;
  type: string;
  headers: Record<string, string>;
}

export async function fakeDns(
  page: Page,
  zones: { cloudflare?: FakeZone; google?: FakeZone },
  options: { unreachable?: (keyof typeof SERVICES)[] } = {},
): Promise<DnsRequest[]> {
  const requests: DnsRequest[] = [];
  for (const service of Object.keys(SERVICES) as (keyof typeof SERVICES)[]) {
    await page.route(`${SERVICES[service]}/**`, async (route) => {
      const url = new URL(route.request().url());
      const name = url.searchParams.get("name") ?? "";
      const type = url.searchParams.get("type") ?? "";
      requests.push({ service, name, type, headers: route.request().headers() });
      if (options.unreachable?.includes(service)) {
        await route.abort("connectionrefused");
        return;
      }
      const answer = zones[service]?.[`${type} ${name}`] ?? {};
      const suffix = service === "google" ? "." : "";
      const body = {
        Status: answer.status ?? 0,
        TC: false,
        RD: true,
        RA: true,
        AD: answer.authenticated ?? false,
        CD: false,
        Question: [{ name: `${name}${suffix}`, type: TYPES[type] ?? 0 }],
        ...(answer.records
          ? {
              Answer: answer.records.map(([recordType, data, ttl]) => ({
                name: `${name}${suffix}`,
                type: TYPES[recordType] ?? 0,
                TTL: ttl ?? 300,
                data: recordType === "TXT" && service === "cloudflare" ? `"${data}"` : data,
              })),
            }
          : {}),
      };
      await route.fulfill({
        status: 200,
        contentType: service === "cloudflare" ? "application/dns-json" : "application/json",
        headers: { "access-control-allow-origin": "*" },
        body: JSON.stringify(body),
      });
    });
  }
  return requests;
}

/** The connect-src sources of a Content-Security-Policy header. */
export const connectSources = (policy: string | undefined): string[] =>
  (policy ?? "")
    .split(";")
    .map((part) => part.trim().split(/\s+/))
    .find(([name]) => name === "connect-src")
    ?.slice(1) ?? [];

/** Whether a page may fetch a URL: "reached" or "blocked" (by its CSP, or anything else). */
export const tryFetch = (page: Page, url: string) =>
  page.evaluate(
    (target) =>
      fetch(target).then(
        () => "reached",
        () => "blocked",
      ),
    url,
  );
