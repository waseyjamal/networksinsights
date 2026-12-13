import { privacyStatement } from "@networksinsights/tool-sdk";
import { expect, type Page, test } from "@playwright/test";
import manifest from "../../../tools/network/dns-lookup/tool.config";
import { edgeURL } from "./edge";
import { connectSources, type FakeZone, fakeDns, SERVICES, tryFetch } from "./fake-dns";
import { collectErrors } from "./helpers";
import {
  expectNoAxeViolations,
  expectQuickFacts,
  expectStructuredData,
  openTool,
  useTheme,
  watchViolations,
} from "./tool-page";

// DNS Lookup against `wrangler dev` (the real headers and CSP, ADR 0082). The DNS services are
// answered by e2e/fake-dns.ts, so nothing here depends on the live internet; the requests it logs
// show exactly what left the page, and to which service.

test.use({ baseURL: edgeURL });

const PATH = "/dns-lookup/";
const workspace = (page: Page) => page.locator("#dns-lookup-workspace");
const table = (page: Page) => page.locator("#dns-lookup-table");

const ZONE: FakeZone = {
  "A example.com": { records: [["A", "192.0.2.1", 300]], authenticated: true },
  "AAAA example.com": { records: [["AAAA", "2001:db8::1", 300]], authenticated: true },
  "MX example.com": { records: [["MX", "10 mail.example.com.", 3600]], authenticated: true },
  "NS example.com": {
    records: [
      ["NS", "ns1.example.com.", 86400],
      ["NS", "ns2.example.com.", 86400],
    ],
    authenticated: true,
  },
  "TXT example.com": { records: [["TXT", "v=spf1 -all", 300]], authenticated: true },
  "SOA example.com": {
    records: [["SOA", "ns1.example.com. admin.example.com. 2026121301 7200 3600 1209600 300", 300]],
    authenticated: true,
  },
  "CNAME example.com": { authenticated: true },
  "CAA example.com": { authenticated: true },
};

async function lookUp(page: Page, name: string, type = "ALL", resolver = "cloudflare") {
  await page.locator("#dns-lookup-name").fill(name);
  await page.locator("#dns-lookup-type").selectOption(type);
  await page.locator("#dns-lookup-resolver").selectOption(resolver);
  await page.locator("#dns-lookup-run").click();
  await expect(workspace(page)).not.toHaveAttribute("data-state", /idle|looking/);
}

test("may reach the two DNS services, and says so before anything is sent", async ({ page }) => {
  const response = await page.goto(PATH);
  const sources = connectSources(response?.headers()["content-security-policy"]);
  expect(sources).toEqual(expect.arrayContaining([SERVICES.cloudflare, SERVICES.google]));
  const sentence = privacyStatement(manifest.runtime, manifest.security).text;
  expect(sentence).toBe(
    "Runs in your browser — the names you look up are sent to Cloudflare DNS or Google Public DNS",
  );
  await expect(page.locator(".ni-workspace__footer")).toHaveText(sentence);
  await expectQuickFacts(page, manifest);
});

test("another page cannot reach the DNS services", async ({ page }) => {
  const requests = await fakeDns(page, { google: ZONE });
  const response = await page.goto("/email-header-analyzer/");
  const sources = connectSources(response?.headers()["content-security-policy"]);
  expect(sources).not.toContain(SERVICES.google);
  expect(sources).not.toContain(SERVICES.cloudflare);
  expect(await tryFetch(page, `${SERVICES.google}/resolve?name=example.com&type=A`)).toBe(
    "blocked",
  );
  expect(requests).toEqual([]);
});

test("looks up every common type through Cloudflare, sending only the name", async ({ page }) => {
  const errors = collectErrors(page);
  const violations = await watchViolations(page);
  const requests = await fakeDns(page, { cloudflare: ZONE });
  await openTool(page, PATH);
  await lookUp(page, "https://Example.com/path");
  await expect(workspace(page)).toHaveAttribute("data-state", "done");

  await expect(table(page).locator("tbody tr")).toHaveCount(7);
  await expect(table(page).locator("tbody tr").first().locator("th, td")).toHaveText([
    "A",
    "example.com",
    "192.0.2.1",
    "300 s (5 min)",
  ]);
  await expect(table(page)).toContainText("10 mail.example.com");
  await expect(table(page)).toContainText(
    "ns1.example.com admin.example.com 2026121301 7200 3600 1209600 300",
  );
  await expect(page.locator("#dns-lookup-empty")).toHaveText("None found: CNAME, CAA.");
  await expect(page.locator("[data-dnssec]")).toHaveText(
    "DNSSEC: Cloudflare DNS checked these answers' signatures.",
  );

  expect(requests.map((request) => `${request.service} ${request.type} ${request.name}`)).toEqual(
    ["A", "AAAA", "CNAME", "MX", "NS", "TXT", "SOA", "CAA"].map(
      (type) => `cloudflare ${type} example.com`,
    ),
  );
  for (const request of requests) {
    expect(request.headers.cookie).toBeUndefined();
    expect(request.headers.referer).toBeUndefined();
  }
  expect(errors).toEqual([]);
  expect(await violations()).toEqual([]);
});

test("compares the two services, and shows where they differ", async ({ page }) => {
  await fakeDns(page, {
    cloudflare: { "MX example.com": { records: [["MX", "10 new.example.com.", 300]] } },
    google: {
      "MX example.com": {
        records: [
          ["MX", "10 new.example.com.", 97],
          ["MX", "20 old.example.com.", 97],
        ],
      },
    },
  });
  await openTool(page, PATH);
  await lookUp(page, "example.com", "MX", "both");
  await expect(page.locator("#dns-lookup-comparison")).toContainText(
    "The services differ on 1 record",
  );
  await expect(table(page).locator("tbody tr")).toHaveText([
    /^MX10 new\.example\.com300 s \(5 min\)97 s$/,
    /^MX20 old\.example\.comNot returned97 s$/,
  ]);
});

test("looks up the name of an IP address", async ({ page }) => {
  const requests = await fakeDns(page, {
    google: { "PTR 1.2.0.192.in-addr.arpa": { records: [["PTR", "host.example.com.", 3600]] } },
  });
  await openTool(page, PATH);
  await lookUp(page, "192.0.2.1", "ALL", "google");
  await expect(page.locator("#dns-lookup-results")).toContainText(
    "Results for 192.0.2.1 (1.2.0.192.in-addr.arpa)",
  );
  await expect(table(page).locator("tbody tr")).toHaveText([
    /^PTR1\.2\.0\.192\.in-addr\.arpahost\.example\.com3600 s \(1 h\)$/,
  ]);
  expect(requests.map((request) => request.service)).toEqual(["google"]);
});

test("explains a name that does not exist, a bad name and a service it cannot reach", async ({
  page,
}) => {
  const requests = await fakeDns(
    page,
    { cloudflare: { "A nope.example": { status: 3 } } },
    { unreachable: ["google"] },
  );
  await openTool(page, PATH);
  await lookUp(page, "nope.example");
  await expect(page.locator("[data-status='3']")).toContainText(
    "NXDOMAIN: This name does not exist in DNS.",
  );
  expect(requests).toHaveLength(1);

  await lookUp(page, "not a domain");
  await expect(page.locator("#dns-lookup-problem")).toContainText(
    "A domain name has no spaces, such as example.com.",
  );
  expect(requests).toHaveLength(1);

  await lookUp(page, "example.com", "A", "google");
  await expect(workspace(page)).toHaveAttribute("data-state", "error");
  await expect(page.locator("#dns-lookup-results")).toContainText(
    "Google Public DNS could not be reached.",
  );
});

for (const theme of ["light", "dark"] as const) {
  test(`axe finds no violations, ${theme} theme`, async ({ page }) => {
    await useTheme(page, theme);
    await fakeDns(page, { cloudflare: ZONE });
    await openTool(page, PATH);
    await lookUp(page, "example.com");
    await expect(table(page)).toBeVisible();
    await expectNoAxeViolations(page);
  });
}

test("structured data and Quick facts match the page and the manifest", async ({ page }) => {
  await openTool(page, PATH);
  await expectStructuredData(page, manifest, PATH);
  await expectQuickFacts(page, manifest);
});
