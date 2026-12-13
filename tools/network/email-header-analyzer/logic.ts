// Pure logic of Email Header Analyzer. It reads pasted email headers (RFC 5322) on the device and
// sends nothing anywhere: no DNS, no network. It finds the path the message took from its Received
// headers (RFC 5321 section 4.4), the delay at each hop, the receiver's verdicts from
// Authentication-Results (RFC 8601), the DKIM signatures (RFC 6376), and whether the domains that
// were checked line up with the From domain.

export const LIMITS = { maxBytes: 256 * 1024 } as const;

export type Level = "pass" | "warn" | "fail" | "info";

export interface Finding {
  level: Level;
  text: string;
}

export interface Header {
  name: string;
  value: string;
}

/**
 * The headers of a message: everything before the first empty line, with folded lines joined
 * (RFC 5322 section 2.2.3). A line that is neither a header nor a continuation is skipped.
 */
export function parseHeaders(text: string): Header[] {
  const headers: Header[] = [];
  for (const line of text.replace(/^﻿/, "").split(/\r?\n/)) {
    if (line.trim() === "") {
      if (headers.length > 0) break;
      continue;
    }
    const last = headers.at(-1);
    if (/^[ \t]/.test(line) && last) {
      last.value = `${last.value} ${line.trim()}`;
      continue;
    }
    const match = /^([!-9;-~]+):[ \t]*(.*)$/.exec(line);
    if (match) headers.push({ name: match[1] ?? "", value: (match[2] ?? "").trim() });
  }
  return headers;
}

/** Every value of one header, case ignored, top first. */
export const valuesOf = (headers: readonly Header[], name: string): string[] =>
  headers
    .filter((header) => header.name.toLowerCase() === name.toLowerCase())
    .map((header) => header.value);

/** A header's first value, or undefined. */
export const first = (headers: readonly Header[], name: string): string | undefined =>
  valuesOf(headers, name)[0];

/** The text without its (comments), nested ones too. */
export function withoutComments(text: string): string {
  let result = text;
  let before = "";
  while (before !== result) {
    before = result;
    result = result.replace(/\([^()]*\)/g, " ");
  }
  return result.replace(/\s+/g, " ").trim();
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

/** The obsolete zone names RFC 5322 section 4.3 still lets a date use, in minutes from UTC. */
const ZONES: Readonly<Record<string, number>> = {
  ut: 0,
  utc: 0,
  gmt: 0,
  z: 0,
  est: -300,
  edt: -240,
  cst: -360,
  cdt: -300,
  mst: -420,
  mdt: -360,
  pst: -480,
  pdt: -420,
};

/**
 * The time of an RFC 5322 date ("Mon, 9 Dec 2026 10:00:00 -0800 (PST)") in milliseconds since
 * 1970, or undefined. Read by hand: `Date.parse` reads such dates differently in each browser.
 */
export function parseDate(text: string): number | undefined {
  const match =
    /(\d{1,2})\s+([a-z]{3})[a-z]*\s+(\d{2,4})\s+(\d{1,2}):(\d{2})(?::(\d{2}))?(?:\.\d+)?\s*([+-]\d{4}|[a-z]{1,5})?/i.exec(
      withoutComments(text),
    );
  if (!match) return;
  const month = MONTHS.indexOf((match[2] ?? "").toLowerCase());
  if (month < 0) return;
  let year = Number(match[3]);
  if (year < 50) year += 2000;
  else if (year < 100) year += 1900;
  const zone = match[7] ?? "+0000";
  let offset: number | undefined;
  if (/^[+-]\d{4}$/.test(zone)) {
    const sign = zone.startsWith("-") ? -1 : 1;
    offset = sign * (Number(zone.slice(1, 3)) * 60 + Number(zone.slice(3, 5)));
  } else {
    offset = ZONES[zone.toLowerCase()];
  }
  if (typeof offset === "undefined") offset = 0;
  const [day, hour, minute, second] = [match[1], match[4], match[5], match[6]].map((part) =>
    Number(part ?? 0),
  ) as [number, number, number, number];
  if (day < 1 || day > 31 || hour > 23 || minute > 59 || second > 60) return;
  return Date.UTC(year, month, day, hour, minute, second) - offset * 60_000;
}

/** A time as "2026-12-09 18:00:00 UTC". */
export function utcText(time: number): string {
  return `${new Date(time).toISOString().slice(0, 19).replace("T", " ")} UTC`;
}

/** A duration as people read it: "under 1 s", "45 s", "2 min 5 s", "3 h 2 min", "2 days 1 h". */
export function durationText(ms: number): string {
  const seconds = Math.round(Math.abs(ms) / 1000);
  const sign = ms < 0 ? "minus " : "";
  if (seconds < 1) return "under 1 s";
  const parts: [number, string][] = [
    [Math.floor(seconds / 86400), "day"],
    [Math.floor((seconds % 86400) / 3600), "h"],
    [Math.floor((seconds % 3600) / 60), "min"],
    [seconds % 60, "s"],
  ];
  const shown = parts
    .filter(([count]) => count > 0)
    .slice(0, 2)
    .map(([count, unit]) => `${count} ${unit === "day" && count !== 1 ? "days" : unit}`);
  return `${sign}${shown.join(" ")}`;
}

/** One server the message passed through, oldest first. */
export interface Hop {
  /** 1 for the first server, counting forwards. */
  step: number;
  from?: string;
  /** The sending server's IP address, when the receiving server wrote it down. */
  ip?: string;
  by?: string;
  with?: string;
  time?: number;
  /** Time since the hop before; negative when a clock is wrong. */
  delay?: number;
  /** True when the hop says it used TLS (ESMTPS, SMTPS or a TLS version). */
  encrypted: boolean;
  raw: string;
}

/** Reads one Received header. */
export function parseReceived(value: string, step: number): Hop {
  const semicolon = value.lastIndexOf(";");
  const clauses = semicolon >= 0 ? value.slice(0, semicolon) : value;
  const time = semicolon >= 0 ? parseDate(value.slice(semicolon + 1)) : void 0;
  const plain = withoutComments(clauses);
  const hop: Hop = { step, encrypted: false, raw: value };
  const from = /\bfrom\s+(\S+)/i.exec(plain)?.[1];
  const by = /\bby\s+(\S+)/i.exec(plain)?.[1];
  const using = /\bwith\s+(.+?)(?=\s+(?:id|for|via|from|by)\b|$)/i.exec(plain)?.[1];
  if (from) hop.from = from.replace(/\.$/, "");
  if (by) hop.by = by.replace(/\.$/, "");
  if (using) hop.with = using.trim();
  // The address is in the comment after "from": "(mail.example.com. [192.0.2.1])" or "(2603:10a6::1)".
  const fromComment = /\bfrom\s+\S+\s+\(([^)]*)\)/i.exec(clauses)?.[1] ?? "";
  const ip =
    /\[(?:IPv6:)?([0-9a-f:.]+)\]/i.exec(fromComment)?.[1] ??
    /(?:^|[\s(])((?:\d{1,3}\.){3}\d{1,3}|[0-9a-f]{1,4}(?::[0-9a-f]{0,4}){2,7})(?=$|[\s)])/i.exec(
      fromComment,
    )?.[1];
  if (ip) hop.ip = ip;
  hop.encrypted =
    /\b(?:ESMTPS|ESMTPSA|SMTPS|UTF8SMTPS|LMTPS)\b/i.test(using ?? "") ||
    /\bversion=TLS|\bTLSv?1\.[0-3]|\bTLS1_[0-3]/i.test(clauses);
  if (typeof time !== "undefined") hop.time = time;
  return hop;
}

/** One method's verdict in Authentication-Results: spf=pass smtp.mailfrom=example.com. */
export interface Verdict {
  method: string;
  result: string;
  props: Record<string, string>;
}

/** Reads an Authentication-Results header into its server and verdicts. */
export function parseAuthResults(value: string): { server: string; verdicts: Verdict[] } {
  const parts = withoutComments(value).split(";");
  const server = (parts[0] ?? "").trim().split(/\s+/)[0] ?? "";
  const verdicts: Verdict[] = [];
  for (const part of parts.slice(1)) {
    const words = part.trim().split(/\s+/);
    const head = /^([a-z0-9-]+)=([a-z0-9-]+)$/i.exec(words[0] ?? "");
    if (!head) continue;
    const props: Record<string, string> = {};
    for (const word of words.slice(1)) {
      const prop = /^([a-z0-9-]+(?:\.[a-z0-9-]+)?)=(.+)$/i.exec(word);
      if (prop) props[(prop[1] ?? "").toLowerCase()] = (prop[2] ?? "").replace(/^"|"$/g, "");
    }
    verdicts.push({
      method: (head[1] ?? "").toLowerCase(),
      result: (head[2] ?? "").toLowerCase(),
      props,
    });
  }
  return { server, verdicts };
}

/** One DKIM signature's tags that matter to a reader. */
export interface Signature {
  domain: string;
  selector: string;
  algorithm: string;
  /** The headers it signs. */
  signs: string[];
}

export function parseSignature(value: string): Signature {
  const tags: {
    d?: string;
    s?: string;
    a?: string;
    h?: string;
    [tag: string]: string | undefined;
  } = {};
  for (const part of value.split(";")) {
    const at = part.indexOf("=");
    if (at > 0)
      tags[part.slice(0, at).trim().toLowerCase()] = part.slice(at + 1).replace(/\s+/g, "");
  }
  return {
    domain: (tags.d ?? "").toLowerCase(),
    selector: tags.s ?? "",
    algorithm: tags.a ?? "",
    signs: (tags.h ?? "")
      .split(":")
      .map((name) => name.trim().toLowerCase())
      .filter((name) => name !== ""),
  };
}

/** The domain of the first address in a header: `"Ann" <ann@Mail.Example.com>` gives mail.example.com. */
export function domainOf(value: string | undefined): string | undefined {
  if (!value) return;
  const address = /<([^>]*)>/.exec(value)?.[1] ?? withoutComments(value);
  const at = address.lastIndexOf("@");
  if (at < 0) return;
  const domain = address
    .slice(at + 1)
    .trim()
    .replace(/[>\s,;].*$/, "")
    .toLowerCase();
  if (domain === "") return;
  return domain;
}

/** Second-level labels under which country codes register names: example.co.uk, example.com.au. */
const UNDER_COUNTRY = new Set(["co", "com", "net", "org", "ac", "gov", "edu", "ne", "or"]);

/**
 * A domain's organisational domain, approximately: the last two labels, or three under a country
 * code's second level (example.co.uk). The exact rule needs the Public Suffix List, which this tool
 * does not carry; the page says the match is approximate.
 */
export function parentDomain(domain: string): string {
  const labels = domain.split(".");
  const country = labels.length >= 3 && (labels.at(-1) ?? "").length === 2;
  const keep = country && UNDER_COUNTRY.has(labels.at(-2) ?? "") ? 3 : 2;
  return labels.slice(-keep).join(".");
}

export type Relation = "same" | "parent" | "different";

/** How a checked domain relates to the From domain, as DMARC alignment asks. */
export function relation(domain: string, from: string): Relation {
  if (domain === from) return "same";
  return parentDomain(domain) === parentDomain(from) ? "parent" : "different";
}

export interface Alignment {
  label: string;
  domain: string;
  relation: Relation;
}

/** The spam-filter headers a reader may want, shown as they are. */
const SPAM_HEADERS = [
  "X-Spam-Status",
  "X-Spam-Score",
  "X-Spam-Flag",
  "X-Spam-Level",
  "X-MS-Exchange-Organization-SCL",
  "X-Forefront-Antispam-Report",
  "X-Microsoft-Antispam",
  "X-Mimecast-Spam-Score",
  "X-Proofpoint-Spam-Details",
];

export interface Analysis {
  headers: Header[];
  summary: { label: string; value: string }[];
  hops: Hop[];
  /** The Date header's time: when the sender's program says it sent the message. */
  sent?: number;
  /** From the Date header, or the first hop, to the last hop. */
  total?: number;
  authServer?: string;
  verdicts: Verdict[];
  signatures: Signature[];
  fromDomain?: string;
  alignment: Alignment[];
  spam: Header[];
  findings: Finding[];
}

/** A hop slower than this is pointed out: a server held the message. */
export const SLOW_HOP_MS = 60 * 60 * 1000;

const VERDICT_LEVEL: Readonly<Record<string, Level>> = {
  pass: "pass",
  fail: "fail",
  softfail: "warn",
  neutral: "warn",
  none: "warn",
  temperror: "warn",
  permerror: "fail",
  policy: "warn",
  bestguesspass: "info",
};

/** The level of one verdict's result, for its badge. */
export const verdictLevel = (result: string): Level => VERDICT_LEVEL[result] ?? "info";

export type Outcome = { ok: true; analysis: Analysis } | { ok: false; problem: string };

/** Reads pasted headers. */
export function analyze(text: string): Outcome {
  if (new TextEncoder().encode(text).length > LIMITS.maxBytes) {
    return {
      ok: false,
      problem: `That is more than ${LIMITS.maxBytes / 1024} KB. Paste the headers only, without the message body.`,
    };
  }
  const headers = parseHeaders(text);
  const received = valuesOf(headers, "Received");
  if (headers.length === 0 || (received.length === 0 && !first(headers, "From"))) {
    return {
      ok: false,
      problem:
        "These do not look like email headers. Copy the full original message (in Gmail, Show original; in Outlook, View message source) and paste it here.",
    };
  }
  const findings: Finding[] = [];

  // Received headers are added on top, so the oldest is last.
  const hops = [...received].reverse().map((value, index) => parseReceived(value, index + 1));
  const sentText = first(headers, "Date");
  const sent = sentText ? parseDate(sentText) : void 0;
  let previous = sent;
  for (const hop of hops) {
    if (typeof hop.time !== "undefined" && typeof previous !== "undefined")
      hop.delay = hop.time - previous;
    if (typeof hop.time !== "undefined") previous = hop.time;
  }
  const times = hops.flatMap((hop) => (typeof hop.time === "undefined" ? [] : [hop.time]));
  const start = sent ?? times[0];
  const end = times.at(-1);
  const total = typeof start !== "undefined" && typeof end !== "undefined" ? end - start : void 0;

  if (hops.length === 0) {
    findings.push({
      level: "info",
      text: "No Received headers: these may be the headers of a message that was never sent, or only part of them.",
    });
  }
  const backwards = hops.filter((hop) => typeof hop.delay !== "undefined" && hop.delay < -1000);
  if (backwards.length > 0) {
    findings.push({
      level: "warn",
      text: `${backwards.length === 1 ? `Hop ${backwards[0]?.step} is` : `Hops ${backwards.map((hop) => hop.step).join(", ")} are`} timed before the hop that sent ${backwards.length === 1 ? "it" : "them"}: a server's clock is wrong, so its delay cannot be trusted.`,
    });
  }
  for (const hop of hops) {
    if (typeof hop.delay !== "undefined" && hop.delay > SLOW_HOP_MS) {
      findings.push({
        level: "warn",
        text: `Hop ${hop.step} took ${durationText(hop.delay)}: a server held the message, often a queue, greylisting or a retry after an error.`,
      });
    }
  }
  const plain = hops.filter((hop) => hop.from && !hop.encrypted && hop.ip);
  if (plain.length > 0) {
    findings.push({
      level: "info",
      text: `${plain.length === 1 ? `Hop ${plain[0]?.step} does` : `Hops ${plain.map((hop) => hop.step).join(", ")} do`} not say it used encryption (TLS). Some servers leave it out.`,
    });
  }

  // The topmost Authentication-Results was added by the receiving server, the one to trust.
  const authHeader = first(headers, "Authentication-Results");
  const auth = authHeader ? parseAuthResults(authHeader) : void 0;
  const verdicts = auth?.verdicts ?? [];
  if (!auth) {
    findings.push({
      level: "info",
      text: "No Authentication-Results header: the receiving server adds it. Paste the headers of the copy you received, not of a sent message.",
    });
  }
  for (const verdict of verdicts) {
    if (
      ["spf", "dkim", "dmarc"].includes(verdict.method) &&
      verdictLevel(verdict.result) === "fail"
    ) {
      findings.push({
        level: "fail",
        text: `${verdict.method.toUpperCase()} ${verdict.result}: the receiving server could not confirm this part of the sender's identity.`,
      });
    }
  }

  const signatures = valuesOf(headers, "DKIM-Signature").map(parseSignature);
  const fromDomain = domainOf(first(headers, "From"));
  const alignment: Alignment[] = [];
  if (fromDomain) {
    const returnPath = domainOf(first(headers, "Return-Path"));
    if (returnPath) {
      alignment.push({
        label: "Return-Path (SPF)",
        domain: returnPath,
        relation: relation(returnPath, fromDomain),
      });
    }
    for (const signature of signatures) {
      if (signature.domain) {
        alignment.push({
          label: `DKIM signature (s=${signature.selector})`,
          domain: signature.domain,
          relation: relation(signature.domain, fromDomain),
        });
      }
    }
    const replyTo = domainOf(first(headers, "Reply-To"));
    if (replyTo && relation(replyTo, fromDomain) === "different") {
      findings.push({
        level: "warn",
        text: `Replies go to ${replyTo}, not to the From domain ${fromDomain}. Normal for some mailing services; a warning sign in a message that asks for money or a password.`,
      });
    }
    if (alignment.length > 0 && alignment.every((one) => one.relation === "different")) {
      findings.push({
        level: "warn",
        text: `Neither the Return-Path nor any DKIM signature belongs to ${fromDomain}, so DMARC cannot pass for this message.`,
      });
    }
  }

  const summary = [
    ["From", first(headers, "From")],
    ["To", first(headers, "To")],
    ["Subject", first(headers, "Subject")],
    ["Date", sentText],
    ["Reply-To", first(headers, "Reply-To")],
    ["Return-Path", first(headers, "Return-Path")],
    ["Message-ID", first(headers, "Message-ID")],
  ].flatMap(([label, value]) => (value ? [{ label: label ?? "", value }] : []));

  const spam = headers.filter((header) =>
    SPAM_HEADERS.some((name) => name.toLowerCase() === header.name.toLowerCase()),
  );

  const analysis: Analysis = {
    headers,
    summary,
    hops,
    verdicts,
    signatures,
    alignment,
    spam,
    findings,
  };
  if (typeof sent !== "undefined") analysis.sent = sent;
  if (typeof total !== "undefined") analysis.total = total;
  if (auth?.server) analysis.authServer = auth.server;
  if (fromDomain) analysis.fromDomain = fromDomain;
  return { ok: true, analysis };
}

/** How a relation reads on the page. */
export const RELATION_TEXT: Readonly<Record<Relation, string>> = {
  same: "Same as From",
  parent: "Shares the From domain's parent (relaxed alignment)",
  different: "Different from From",
};
