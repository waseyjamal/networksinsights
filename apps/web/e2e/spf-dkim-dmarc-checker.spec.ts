import { generateKeyPairSync } from "node:crypto";
import { privacyStatement } from "@networksinsights/tool-sdk";
import { expect, type Page, test } from "@playwright/test";
import manifest from "../../../tools/network/spf-dkim-dmarc-checker/tool.config";
import { edgeURL } from "./edge";
import { connectSources, type FakeZone, fakeDns, SERVICES } from "./fake-dns";
import { collectErrors } from "./helpers";
import {
  expectNoAxeViolations,
  expectQuickFacts,
  expectStructuredData,
  openTool,
  useTheme,
  watchViolations,
} from "./tool-page";

// SPF DKIM DMARC Checker against `wrangler dev` (the real headers and CSP, ADR 0082). The DNS
// services are answered by e2e/fake-dns.ts; DKIM keys are real RSA public keys made here.

test.use({ baseURL: edgeURL });

const PATH = "/spf-dkim-dmarc-checker/";
const workspace = (page: Page) => page.locator("#spf-dkim-dmarc-checker-workspace");
const section = (page: Page, name: "spf" | "dkim" | "dmarc") =>
  page.locator(`#spf-dkim-dmarc-checker-${name}`);

const key = (bits: number) =>
  generateKeyPairSync("rsa", { modulusLength: bits })
    .publicKey.export({ type: "spki", format: "der" })
    .toString("base64");

const HEALTHY: FakeZone = {
  "MX example.com": { records: [["MX", "10 mx.example.com."]] },
  "TXT example.com": { records: [["TXT", "v=spf1 include:_spf.example.com -all"]] },
  "TXT _spf.example.com": { records: [["TXT", "v=spf1 ip4:192.0.2.0/24 ip6:2001:db8::/32 -all"]] },
  "TXT _dmarc.example.com": {
    records: [["TXT", "v=DMARC1; p=reject; rua=mailto:dmarc@example.com"]],
  },
  "TXT google._domainkey.example.com": { records: [["TXT", `v=DKIM1; k=rsa; p=${key(2048)}`]] },
};

async function check(page: Page, domain: string, selectors = "", resolver = "cloudflare") {
  await page.locator("#spf-dkim-dmarc-checker-domain").fill(domain);
  await page.locator("#spf-dkim-dmarc-checker-selectors").fill(selectors);
  await page.locator("#spf-dkim-dmarc-checker-resolver").selectOption(resolver);
  await page.locator("#spf-dkim-dmarc-checker-run").click();
  await expect(workspace(page)).not.toHaveAttribute("data-state", /idle|checking/);
}

test("may reach the two DNS services, and says so before anything is sent", async ({ page }) => {
  const response = await page.goto(PATH);
  const sources = connectSources(response?.headers()["content-security-policy"]);
  expect(sources).toEqual(expect.arrayContaining([SERVICES.cloudflare, SERVICES.google]));
  await expect(page.locator(".ni-workspace__footer")).toHaveText(
    privacyStatement(manifest.runtime, manifest.security).text,
  );
});

test("passes a domain with SPF, DKIM and DMARC in order, asking Google only", async ({ page }) => {
  const errors = collectErrors(page);
  const violations = await watchViolations(page);
  const requests = await fakeDns(page, { google: HEALTHY });
  await openTool(page, PATH);
  await check(page, "Example.com", "", "google");
  await expect(workspace(page)).toHaveAttribute("data-state", "done");

  await expect(page.locator("#spf-dkim-dmarc-checker-mx")).toHaveText(
    "Mail servers of example.com: 10 mx.example.com",
  );
  for (const name of ["spf", "dkim", "dmarc"] as const) {
    await expect(section(page, name)).toHaveAttribute("data-level", "pass");
  }
  await expect(section(page, "spf")).toContainText("1 of the 10 DNS lookups SPF allows.");
  await expect(page.locator("#spf-dkim-dmarc-checker-tree li")).toHaveText([
    "example.com (1 lookup)",
    "include _spf.example.com (0 lookups)",
  ]);
  await expect(section(page, "dkim")).toContainText("google._domainkey.example.com: RSA 2048-bit");
  await expect(section(page, "dmarc")).toContainText(
    "Policy p=reject: mail that fails is refused.",
  );

  const asked = requests.map((request) => `${request.service} ${request.type} ${request.name}`);
  expect(new Set(requests.map((request) => request.service))).toEqual(new Set(["google"]));
  expect(asked).toContain("google TXT _dmarc.example.com");
  expect(asked).toContain("google TXT selector1._domainkey.example.com");
  await expect(page.locator("#spf-dkim-dmarc-checker-queries")).toHaveText(
    `${requests.length} DNS questions sent to Google Public DNS.`,
  );
  expect(errors).toEqual([]);
  expect(await violations()).toEqual([]);
});

test("names what is broken: too many lookups, p=none, a weak key", async ({ page }) => {
  const includes = Array.from({ length: 6 }, (_, i) => `include:i${i}.example.org`).join(" ");
  const zone: Record<string, { records: [string, string][] }> = {
    "TXT example.org": { records: [["TXT", `v=spf1 ${includes} ~all`]] },
    "TXT _dmarc.example.org": { records: [["TXT", "v=DMARC1; p=none"]] },
    "TXT mail._domainkey.example.org": { records: [["TXT", `v=DKIM1; p=${key(1024)}`]] },
  };
  for (let i = 0; i < 6; i += 1) {
    zone[`TXT i${i}.example.org`] = { records: [["TXT", "v=spf1 a mx -all"]] };
  }
  await fakeDns(page, { cloudflare: zone });
  await openTool(page, PATH);
  await check(page, "example.org", "mail");
  await expect(section(page, "spf")).toHaveAttribute("data-level", "fail");
  await expect(section(page, "spf")).toContainText("More than 10 DNS lookups");
  await expect(section(page, "dmarc")).toHaveAttribute("data-level", "warn");
  await expect(section(page, "dmarc")).toContainText("No rua= address");
  await expect(section(page, "dkim")).toHaveAttribute("data-level", "warn");
  await expect(section(page, "dkim")).toContainText("An RSA key of 1024 bits");
});

test("says plainly that no common selector does not mean no DKIM", async ({ page }) => {
  await fakeDns(page, { cloudflare: {} });
  await openTool(page, PATH);
  await check(page, "example.net");
  await expect(section(page, "dkim")).toHaveAttribute("data-level", "info");
  await expect(section(page, "dkim")).toContainText("That does not mean DKIM is off");
  await expect(section(page, "spf")).toContainText("No SPF record.");
  await expect(section(page, "dmarc")).toContainText("No DMARC record at _dmarc.example.net.");
});

test("refuses a bad selector before asking, and says when DNS cannot be reached", async ({
  page,
}) => {
  const requests = await fakeDns(page, {}, { unreachable: ["cloudflare"] });
  await openTool(page, PATH);
  await check(page, "example.com", "bad!");
  await expect(page.locator("#spf-dkim-dmarc-checker-problem")).toContainText(
    '"bad!" is not a selector',
  );
  expect(requests).toEqual([]);
  await check(page, "example.com");
  await expect(workspace(page)).toHaveAttribute("data-state", "error");
  await expect(page.locator("#spf-dkim-dmarc-checker-problem")).toContainText(
    "Cloudflare DNS could not be reached.",
  );
});

for (const theme of ["light", "dark"] as const) {
  test(`axe finds no violations, ${theme} theme`, async ({ page }) => {
    await useTheme(page, theme);
    await fakeDns(page, { cloudflare: HEALTHY });
    await openTool(page, PATH);
    await check(page, "example.com");
    await expect(section(page, "spf")).toBeVisible();
    await expectNoAxeViolations(page);
  });
}

test("structured data and Quick facts match the page and the manifest", async ({ page }) => {
  await openTool(page, PATH);
  await expectStructuredData(page, manifest, PATH);
  await expectQuickFacts(page, manifest);
});
