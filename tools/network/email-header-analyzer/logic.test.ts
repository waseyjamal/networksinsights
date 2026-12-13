import { describe, expect, it } from "vitest";
import {
  analyze,
  domainOf,
  durationText,
  LIMITS,
  parentDomain,
  parseAuthResults,
  parseDate,
  parseHeaders,
  parseReceived,
  parseSignature,
  relation,
  utcText,
  verdictLevel,
  withoutComments,
} from "./logic";

// Invented headers in the shape real servers write them, with example domains (RFC 2606) and
// documentation addresses (RFC 5737, RFC 3849).
const SAMPLE = [
  "Delivered-To: reader@example.net",
  "Received: by 2001:db8::1 with SMTP id q12csp100;",
  "        Wed, 9 Dec 2026 10:00:09 -0800 (PST)",
  "Authentication-Results: mx.example.net;",
  "       dkim=pass header.i=@example.com header.s=s1 header.b=abc;",
  "       spf=pass (example.net: domain of bounce@mail.example.com designates 192.0.2.10 as permitted sender) smtp.mailfrom=bounce@mail.example.com;",
  "       dmarc=pass (p=REJECT sp=REJECT dis=NONE) header.from=example.com",
  "Received: from out.mail.example.com (out.mail.example.com. [192.0.2.10])",
  "        by mx.example.net with ESMTPS id x5si200",
  "        for <reader@example.net>",
  "        (version=TLS1_3 cipher=TLS_AES_256_GCM_SHA384);",
  "        Wed, 09 Dec 2026 10:00:07 -0800 (PST)",
  "Received: from [127.0.0.1] (localhost [127.0.0.1]) by out.mail.example.com (Postfix) with ESMTPSA id 4AB;",
  " Wed, 9 Dec 2026 18:00:02 +0000 (UTC)",
  "DKIM-Signature: v=1; a=rsa-sha256; c=relaxed/relaxed; d=example.com; s=s1;",
  "        h=from:to:subject:date:message-id; bh=xyz=; b=abc",
  "Return-Path: <bounce@mail.example.com>",
  'From: "Example Shop" <orders@example.com>',
  "To: reader@example.net",
  "Subject: Your order",
  "Date: Wed, 9 Dec 2026 18:00:00 +0000",
  "Message-ID: <1@example.com>",
  "X-Spam-Status: No, score=-0.1",
  "",
  "Body text that is not a header: here",
].join("\r\n");

const ok = (text: string) => {
  const outcome = analyze(text);
  if (!outcome.ok) throw new Error(outcome.problem);
  return outcome.analysis;
};

describe("parseHeaders", () => {
  it("joins folded lines and stops at the body", () => {
    const headers = parseHeaders(SAMPLE);
    expect(headers.map((header) => header.name)).toContain("X-Spam-Status");
    expect(headers.map((header) => header.name)).not.toContain("Body text that is not a header");
    expect(headers.find((header) => header.name === "DKIM-Signature")?.value).toBe(
      "v=1; a=rsa-sha256; c=relaxed/relaxed; d=example.com; s=s1; h=from:to:subject:date:message-id; bh=xyz=; b=abc",
    );
  });

  it("skips blank lines before the headers start", () => {
    expect(parseHeaders("\n\nSubject: Hi\n").map((header) => header.value)).toEqual(["Hi"]);
  });
});

describe("dates and durations", () => {
  it("reads RFC 5322 dates with offsets, zone names and two-digit years", () => {
    const utc = Date.UTC(2026, 11, 9, 18, 0, 0);
    expect(parseDate("Wed, 9 Dec 2026 10:00:00 -0800 (PST)")).toBe(utc);
    expect(parseDate("9 Dec 2026 18:00:00 +0000")).toBe(utc);
    expect(parseDate("Wed, 09 Dec 2026 13:00:00 EST")).toBe(utc);
    expect(parseDate("Wed, 9 Dec 26 18:00 GMT")).toBe(utc);
    expect(parseDate("9 December 2026 18:00:00.123 Z")).toBe(utc);
    expect(parseDate("not a date")).toBeUndefined();
    expect(parseDate("31 Foo 2026 10:00:00 +0000")).toBeUndefined();
    expect(utcText(utc)).toBe("2026-12-09 18:00:00 UTC");
  });

  it("writes durations in the two largest units", () => {
    expect(durationText(400)).toBe("under 1 s");
    expect(durationText(45_000)).toBe("45 s");
    expect(durationText(125_000)).toBe("2 min 5 s");
    expect(durationText(3 * 3600_000 + 120_000 + 5_000)).toBe("3 h 2 min");
    expect(durationText(2 * 86400_000 + 3600_000)).toBe("2 days 1 h");
    expect(durationText(-90_000)).toBe("minus 1 min 30 s");
  });

  it("removes comments, nested ones too", () => {
    expect(withoutComments("a (b (c) d) e")).toBe("a e");
  });
});

describe("parseReceived", () => {
  it("reads the servers, the address, the protocol, the time and TLS", () => {
    const hop = parseReceived(
      "from out.mail.example.com (out.mail.example.com. [192.0.2.10]) by mx.example.net with ESMTPS id x5si200 for <reader@example.net> (version=TLS1_3); Wed, 09 Dec 2026 10:00:07 -0800 (PST)",
      2,
    );
    expect(hop).toMatchObject({
      step: 2,
      from: "out.mail.example.com",
      ip: "192.0.2.10",
      by: "mx.example.net",
      with: "ESMTPS",
      encrypted: true,
      time: Date.UTC(2026, 11, 9, 18, 0, 7),
    });
  });

  it("reads a Microsoft hop, with an IPv6 address in its comment", () => {
    const hop = parseReceived(
      "from AB1PR01.example.outlook.com (2001:db8:10::5) by CD2PR02.example.outlook.com (2001:db8:20::6) with Microsoft SMTP Server (version=TLS1_2, cipher=TLS_ECDHE_RSA_WITH_AES_256_GCM_SHA384) id 15.20.1; Wed, 9 Dec 2026 18:00:01 +0000",
      1,
    );
    expect(hop).toMatchObject({
      ip: "2001:db8:10::5",
      by: "CD2PR02.example.outlook.com",
      with: "Microsoft SMTP Server",
      encrypted: true,
    });
  });

  it("says nothing it cannot read: no from, no time, plain SMTP", () => {
    const hop = parseReceived("by 2001:db8::1 with SMTP id q12", 3);
    expect(hop.from).toBeUndefined();
    expect(hop.time).toBeUndefined();
    expect(hop.encrypted).toBe(false);
  });
});

describe("authentication", () => {
  it("reads Authentication-Results verdicts and their properties, without comments", () => {
    const { server, verdicts } = parseAuthResults(
      "mx.example.net; spf=pass (domain of x designates 192.0.2.10) smtp.mailfrom=bounce@mail.example.com; dkim=fail header.d=example.com; arc=none",
    );
    expect(server).toBe("mx.example.net");
    expect(verdicts).toEqual([
      { method: "spf", result: "pass", props: { "smtp.mailfrom": "bounce@mail.example.com" } },
      { method: "dkim", result: "fail", props: { "header.d": "example.com" } },
      { method: "arc", result: "none", props: {} },
    ]);
    expect([verdictLevel("pass"), verdictLevel("softfail"), verdictLevel("fail")]).toEqual([
      "pass",
      "warn",
      "fail",
    ]);
  });

  it("reads a DKIM signature's domain, selector, algorithm and signed headers", () => {
    expect(parseSignature("v=1; a=rsa-sha256; d=Example.com; s=s1; h=From : To; b=x")).toEqual({
      domain: "example.com",
      selector: "s1",
      algorithm: "rsa-sha256",
      signs: ["from", "to"],
    });
  });

  it("finds an address's domain, and how it relates to the From domain", () => {
    expect(domainOf('"Ann" <ann@Mail.Example.com>')).toBe("mail.example.com");
    expect(domainOf("bounce@example.org (Bounces)")).toBe("example.org");
    expect(domainOf("undisclosed-recipients:;")).toBeUndefined();
    expect(parentDomain("a.b.example.co.uk")).toBe("example.co.uk");
    expect(parentDomain("mail.example.com")).toBe("example.com");
    expect(relation("example.com", "example.com")).toBe("same");
    expect(relation("mail.example.com", "example.com")).toBe("parent");
    expect(relation("example.org", "example.com")).toBe("different");
  });
});

describe("analyze", () => {
  it("lays out the path oldest first, with the delay at each hop and in total", () => {
    const analysis = ok(SAMPLE);
    expect(analysis.hops.map((hop) => [hop.step, hop.by, hop.delay])).toEqual([
      [1, "out.mail.example.com", 2_000],
      [2, "mx.example.net", 5_000],
      [3, "2001:db8::1", 2_000],
    ]);
    expect(analysis.total).toBe(9_000);
    expect(analysis.authServer).toBe("mx.example.net");
    expect(analysis.verdicts.map((verdict) => `${verdict.method}=${verdict.result}`)).toEqual([
      "dkim=pass",
      "spf=pass",
      "dmarc=pass",
    ]);
    expect(analysis.alignment).toEqual([
      { label: "Return-Path (SPF)", domain: "mail.example.com", relation: "parent" },
      { label: "DKIM signature (s=s1)", domain: "example.com", relation: "same" },
    ]);
    expect(analysis.spam).toEqual([{ name: "X-Spam-Status", value: "No, score=-0.1" }]);
    expect(analysis.summary.map((line) => line.label)).toEqual([
      "From",
      "To",
      "Subject",
      "Date",
      "Return-Path",
      "Message-ID",
    ]);
    expect(analysis.findings).toEqual([]);
  });

  it("points out a slow hop, a wrong clock, a failed check and a Reply-To elsewhere", () => {
    const text = [
      "Authentication-Results: mx.example.net; spf=fail smtp.mailfrom=x@example.org; dmarc=fail header.from=example.com",
      "Received: from b.example.org (b.example.org [192.0.2.20]) by mx.example.net with SMTP; Wed, 9 Dec 2026 17:00:00 +0000",
      "Received: from a.example.org (a.example.org [192.0.2.30]) by b.example.org with ESMTPS; Wed, 9 Dec 2026 19:30:00 +0000",
      "Return-Path: <x@example.org>",
      "From: <billing@example.com>",
      "Reply-To: <pay@example.org>",
      "Date: Wed, 9 Dec 2026 18:00:00 +0000",
    ].join("\n");
    const findings = ok(text).findings.map((finding) => `${finding.level}: ${finding.text}`);
    expect(findings.join("\n")).toMatch(/warn: Hop 2 is timed before/);
    expect(findings.join("\n")).toMatch(/warn: Hop 1 took 1 h 30 min/);
    expect(findings.join("\n")).toMatch(/info: Hop 2 does not say it used encryption/);
    expect(findings.join("\n")).toMatch(/fail: SPF fail/);
    expect(findings.join("\n")).toMatch(/fail: DMARC fail/);
    expect(findings.join("\n")).toMatch(/warn: Replies go to example.org/);
    expect(findings.join("\n")).toMatch(/warn: Neither the Return-Path nor any DKIM signature/);
  });

  it("says when the receiver's results are missing, or there is no path", () => {
    const findings = ok("From: a@example.com\nSubject: Draft").findings.map((one) => one.text);
    expect(findings.join("\n")).toMatch(/^No Received headers/);
    expect(findings.join("\n")).toMatch(/No Authentication-Results header/);
  });

  it("refuses text that is not headers, and more than the limit", () => {
    expect(analyze("hello there\nthis is a letter")).toMatchObject({ ok: false });
    expect(analyze("Subject: only a subject")).toMatchObject({ ok: false });
    const big = analyze(`Subject: x\n${"X-Pad: y\n".repeat(LIMITS.maxBytes / 8)}`);
    expect(big).toMatchObject({ ok: false });
    expect(!big.ok && big.problem).toMatch(/more than 256 KB/);
  });
});
