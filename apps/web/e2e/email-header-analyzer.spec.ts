import { privacyStatements } from "@networksinsights/tool-sdk";
import { expect, type Page, test } from "@playwright/test";
import manifest from "../../../tools/network/email-header-analyzer/tool.config";
import { edgeURL } from "./edge";
import { connectSources, SERVICES } from "./fake-dns";
import { collectErrors } from "./helpers";
import {
  expectNoAxeViolations,
  expectQuickFacts,
  expectStructuredData,
  openTool,
  useTheme,
  watchViolations,
} from "./tool-page";

// Email Header Analyzer against `wrangler dev`. It reads the headers on the page and sends nothing:
// the spec watches every request while it works, and the page keeps the site's policy.

test.use({ baseURL: edgeURL });

const PATH = "/email-header-analyzer/";
const workspace = (page: Page) => page.locator("#email-header-analyzer-workspace");

// Invented headers in the shape servers write them, with example domains and documentation
// addresses only.
const SAMPLE = [
  "Received: by 2001:db8::1 with SMTP id q12; Wed, 9 Dec 2026 10:00:09 -0800 (PST)",
  "Authentication-Results: mx.example.net; dkim=pass header.d=example.com header.s=s1; spf=pass smtp.mailfrom=bounce@mail.example.com; dmarc=pass header.from=example.com",
  "Received: from out.mail.example.com (out.mail.example.com. [192.0.2.10])",
  "        by mx.example.net with ESMTPS id x5 (version=TLS1_3);",
  "        Wed, 09 Dec 2026 10:00:07 -0800 (PST)",
  "Received: from [127.0.0.1] (localhost [127.0.0.1]) by out.mail.example.com (Postfix) with ESMTPSA id 4AB; Wed, 9 Dec 2026 18:00:02 +0000",
  "DKIM-Signature: v=1; a=rsa-sha256; d=example.com; s=s1; h=from:to:subject; bh=x; b=y",
  "Return-Path: <bounce@mail.example.com>",
  'From: "Example Shop" <orders@example.com>',
  "To: reader@example.net",
  "Subject: Your order",
  "Date: Wed, 9 Dec 2026 18:00:00 +0000",
  "X-Spam-Status: No, score=-0.1",
  "",
  "Hello, this is the body.",
].join("\n");

async function analyze(page: Page, text: string) {
  await page.locator("#email-header-analyzer-input").fill(text);
  await page.locator("#email-header-analyzer-run").click();
  await expect(workspace(page)).not.toHaveAttribute("data-state", "idle");
}

test("keeps the site policy: it may reach no outside service", async ({ page }) => {
  const response = await page.goto(PATH);
  const sources = connectSources(response?.headers()["content-security-policy"]);
  expect(sources).not.toContain(SERVICES.cloudflare);
  expect(sources).not.toContain(SERVICES.google);
  await expect(page.locator(".ni-workspace__footer")).toHaveText(privacyStatements.onDevice);
});

test("lays out the path, the checks and the domains, sending nothing", async ({ page }) => {
  const errors = collectErrors(page);
  const violations = await watchViolations(page);
  await openTool(page, PATH);
  const origin = new URL(page.url()).origin;
  const outside: string[] = [];
  page.on("request", (request) => {
    if (!request.url().startsWith(origin) && !request.url().startsWith("data:")) {
      outside.push(request.url());
    }
  });
  await analyze(page, SAMPLE);
  await expect(workspace(page)).toHaveAttribute("data-state", "done");

  await expect(page.locator("#email-header-analyzer-findings")).toHaveCount(0);
  await expect(page.locator("#email-header-analyzer-total")).toHaveText(
    "3 hops, 9 s from the Date header to the last.",
  );
  const hops = page.locator("#email-header-analyzer-hops tbody tr");
  await expect(hops).toHaveCount(3);
  await expect(hops.nth(0).locator("th, td")).toHaveText([
    "1",
    "[127.0.0.1]",
    "out.mail.example.com",
    "ESMTPSA (TLS)",
    "2026-12-09 18:00:02",
    "2 s",
  ]);
  await expect(hops.nth(1).locator("td").first()).toHaveText("out.mail.example.com [192.0.2.10]");
  await expect(page.locator("#email-header-analyzer-verdicts li")).toHaveText([
    /^DKIM pass/,
    /^SPF pass/,
    /^DMARC pass/,
  ]);
  await expect(page.locator("#email-header-analyzer-alignment tbody tr")).toHaveText([
    /mail\.example\.com.*Shares the From domain's parent/,
    /example\.com.*Same as From/,
  ]);
  await expect(
    page
      .locator("#email-header-analyzer-results")
      .getByRole("link", { name: "SPF DKIM DMARC Checker" }),
  ).toHaveAttribute("href", "/spf-dkim-dmarc-checker/");
  await expect(page.locator("#email-header-analyzer-spam")).toContainText("score=-0.1");

  expect(outside).toEqual([]);
  expect(errors).toEqual([]);
  expect(await violations()).toEqual([]);
});

test("points out a failed check, a slow hop and a Reply-To elsewhere", async ({ page }) => {
  await openTool(page, PATH);
  await analyze(
    page,
    [
      "Authentication-Results: mx.example.net; spf=fail smtp.mailfrom=x@example.org; dmarc=fail header.from=example.com",
      "Received: from b.example.org (b.example.org [192.0.2.20]) by mx.example.net with ESMTPS; Wed, 9 Dec 2026 21:00:00 +0000",
      "Received: from a.example.org (a.example.org [192.0.2.30]) by b.example.org with ESMTPS; Wed, 9 Dec 2026 18:00:05 +0000",
      "Return-Path: <x@example.org>",
      "From: <billing@example.com>",
      "Reply-To: <pay@example.org>",
      "Date: Wed, 9 Dec 2026 18:00:00 +0000",
    ].join("\n"),
  );
  const findings = page.locator("#email-header-analyzer-findings li");
  await expect(findings.filter({ hasText: "SPF fail" })).toHaveAttribute("data-level", "fail");
  await expect(findings.filter({ hasText: "Hop 2 took 2 h 59 min" })).toHaveAttribute(
    "data-level",
    "warn",
  );
  await expect(findings.filter({ hasText: "Replies go to example.org" })).toHaveCount(1);
});

test("says what to paste when the text is not headers", async ({ page }) => {
  await openTool(page, PATH);
  await analyze(page, "Dear reader,\nthis is a letter, not headers.");
  await expect(workspace(page)).toHaveAttribute("data-state", "error");
  await expect(page.locator("#email-header-analyzer-problem")).toContainText(
    "These do not look like email headers.",
  );
  await page.locator("#email-header-analyzer-clear").click();
  await expect(page.locator("#email-header-analyzer-input")).toHaveValue("");
  await expect(workspace(page)).toHaveAttribute("data-state", "idle");
});

for (const theme of ["light", "dark"] as const) {
  test(`axe finds no violations, ${theme} theme`, async ({ page }) => {
    await useTheme(page, theme);
    await openTool(page, PATH);
    await analyze(page, SAMPLE);
    await expect(page.locator("#email-header-analyzer-hops")).toBeVisible();
    await expectNoAxeViolations(page);
  });
}

test("structured data and Quick facts match the page and the manifest", async ({ page }) => {
  await openTool(page, PATH);
  await expectStructuredData(page, manifest, PATH);
  await expectQuickFacts(page, manifest);
});
