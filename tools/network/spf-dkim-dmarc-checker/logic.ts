// Pure logic of SPF DKIM DMARC Checker. It reads the three email-authentication records of a domain
// and says what each means and what is wrong with it. The questions go out from ui.tsx through a
// lookup function passed in here, to Cloudflare DNS or Google Public DNS only (ADR 0082); every
// check stops after LIMITS.maxQueries questions.
//
// SPF follows RFC 7208, DMARC RFC 7489 and DKIM RFC 6376 (with RFC 8463 for Ed25519 keys).

import {
  checkName,
  type DnsAnswer,
  type Lookup,
  type RecordType,
  recordsOf,
  STATUS,
} from "@networksinsights/tool-sdk/dns";

export const LIMITS = {
  /** RFC 7208 section 4.6.4: more DNS lookups than this is a permanent error. */
  spfLookups: 10,
  /** RFC 7208 section 4.6.4: more lookups that find nothing than this is a permanent error. */
  spfVoidLookups: 2,
  /** Selectors the visitor may type at once. */
  selectors: 5,
  /** The most questions one check sends, to one service. */
  maxQueries: 24,
  timeoutMs: 8000,
} as const;

/**
 * Selectors that mail services commonly use, tried when none is typed. DNS cannot list a domain's
 * selectors, so finding none here does not mean DKIM is off.
 */
export const COMMON_SELECTORS = [
  "google",
  "selector1",
  "selector2",
  "default",
  "k1",
  "s1",
  "s2",
  "dkim",
] as const;

export interface Input {
  domain: string;
  /** Selectors to check, separated by commas or spaces; empty tries COMMON_SELECTORS. */
  selectors: string;
  resolver: "cloudflare" | "google";
}

export type Level = "pass" | "warn" | "fail" | "info";

export interface Finding {
  level: Level;
  text: string;
}

/** The worst level of a list of findings, for a section's badge. */
export function worst(findings: readonly Finding[]): Level {
  for (const level of ["fail", "warn", "pass"] as const) {
    if (findings.some((finding) => finding.level === level)) return level;
  }
  return "info";
}

/** Thrown when a check would pass LIMITS.maxQueries. */
export class TooManyQueries extends Error {
  constructor() {
    super(`The check stopped after ${LIMITS.maxQueries} DNS questions.`);
    this.name = "TooManyQueries";
  }
}

/** Counts the questions of one check, and stops it past the limit. */
export function counted(lookup: Lookup): { lookup: Lookup; count: () => number } {
  let asked = 0;
  return {
    lookup: (name: string, type: RecordType) => {
      asked += 1;
      if (asked > LIMITS.maxQueries) return Promise.reject(new TooManyQueries());
      return lookup(name, type);
    },
    count: () => asked,
  };
}

/** The TXT strings of an answer that begin with `prefix`, case ignored. */
const txtStarting = (answer: DnsAnswer, prefix: RegExp): string[] =>
  recordsOf(answer, "TXT")
    .map((record) => record.data.trim())
    .filter((text) => prefix.test(text));

// SPF -----------------------------------------------------------------------------------------

export type Qualifier = "+" | "-" | "~" | "?";

/** One term of an SPF record. */
export interface SpfTerm {
  raw: string;
  /** "mechanism" (ip4, include, all…) or "modifier" (redirect=, exp=…). */
  kind: "mechanism" | "modifier" | "unknown";
  name: string;
  qualifier: Qualifier;
  value: string;
}

const MECHANISMS = new Set(["all", "include", "a", "mx", "ptr", "ip4", "ip6", "exists"]);
/** The terms that cost a DNS lookup (RFC 7208 section 4.6.4). */
const COSTS_LOOKUP = new Set(["include", "a", "mx", "ptr", "exists", "redirect"]);

/** The terms of an SPF record, after its `v=spf1`. */
export function parseSpf(record: string): SpfTerm[] {
  return record
    .trim()
    .split(/\s+/)
    .slice(1)
    .filter((raw) => raw !== "")
    .map((raw): SpfTerm => {
      const modifier = /^([a-z][a-z0-9_.-]*)=(.*)$/i.exec(raw);
      if (modifier) {
        return {
          raw,
          kind: "modifier",
          name: (modifier[1] ?? "").toLowerCase(),
          qualifier: "+",
          value: modifier[2] ?? "",
        };
      }
      const qualified = /^[+\-~?]/.test(raw);
      const qualifier: Qualifier = qualified ? (raw[0] as Qualifier) : "+";
      const body = qualified ? raw.slice(1) : raw;
      const name = (/^[a-z0-9]+/i.exec(body)?.[0] ?? body).toLowerCase();
      const rest = body.slice(name.length);
      return {
        raw,
        kind: MECHANISMS.has(name) ? "mechanism" : "unknown",
        name,
        qualifier,
        // "include:_spf.example.com" gives "_spf.example.com"; "mx/24" keeps "/24".
        value: rest.startsWith(":") ? rest.slice(1) : rest,
      };
    });
}

/** One SPF record in the tree: the domain's own, or one it includes. */
export interface SpfNode {
  domain: string;
  /** How this record was reached: the domain itself, an include or a redirect. */
  via: "domain" | "include" | "redirect";
  record?: string;
  /** DNS lookups this record's own terms cost. */
  lookups: number;
  children: SpfNode[];
  problem?: string;
}

export interface SpfReport {
  /** Every `v=spf1` record found at the domain: more than one is an error. */
  records: string[];
  tree?: SpfNode;
  lookups: number;
  voidLookups: number;
  /** The `all` term that ends evaluation, of the domain's own record or its redirect. */
  all?: Qualifier;
  findings: Finding[];
}

const ALL_WORDS: Record<Qualifier, Finding> = {
  "-": {
    level: "pass",
    text: "Ends in -all: mail from any other server fails SPF.",
  },
  "~": {
    level: "pass",
    text: "Ends in ~all (soft fail): mail from other servers is marked, not refused. Common, and enough with a DMARC policy.",
  },
  "?": {
    level: "warn",
    text: "Ends in ?all (neutral): SPF says nothing about other servers, so it protects nothing.",
  },
  "+": {
    level: "fail",
    text: "Ends in +all: every server in the world is allowed to send as this domain.",
  },
};

/** Reads the domain's SPF record and every record it includes, counting lookups as receivers do. */
export async function checkSpf(domain: string, lookup: Lookup): Promise<SpfReport> {
  const findings: Finding[] = [];
  let lookups = 0;
  let voidLookups = 0;
  const seen = new Set<string>();
  // The domain's own answer, kept by the first visit: the findings need it.
  let own: { status: number; spf: string[] } = { status: 0, spf: [] };

  const visit = async (
    name: string,
    via: SpfNode["via"],
    depth: number,
  ): Promise<{ node: SpfNode; all?: Qualifier }> => {
    const node: SpfNode = { domain: name, via, lookups: 0, children: [] };
    if (seen.has(name)) {
      node.problem = "Included more than once in the chain: a loop, which receivers count again.";
      return { node };
    }
    seen.add(name);
    const answer = await lookup(name, "TXT");
    const spf = txtStarting(answer, /^v=spf1(\s|$)/i);
    if (via === "domain") own = { status: answer.status, spf };
    if (spf.length === 0) {
      if (via !== "domain") voidLookups += 1;
      node.problem =
        answer.status === 3
          ? "This domain does not exist."
          : `No SPF record${via === "domain" ? "" : ": receivers treat this as a permanent error"}.`;
      return { node };
    }
    if (spf.length > 1)
      node.problem = `${spf.length} SPF records: receivers treat this as an error.`;
    const record = spf[0] ?? "";
    node.record = record;
    const terms = parseSpf(record);
    let all: Qualifier | undefined;
    let redirect: string | undefined;
    for (const term of terms) {
      if (COSTS_LOOKUP.has(term.name)) {
        node.lookups += 1;
        lookups += 1;
      }
      if (term.name === "all") all = term.qualifier;
      if (term.kind === "modifier" && term.name === "redirect") redirect = term.value;
    }
    for (const term of terms) {
      if (term.name !== "include" || term.value === "") continue;
      if (lookups > LIMITS.spfLookups || depth >= LIMITS.spfLookups) break;
      node.children.push((await visit(term.value.toLowerCase(), "include", depth + 1)).node);
    }
    // A redirect is followed only when the record has no all (RFC 7208 section 6.1).
    if (redirect && typeof all === "undefined" && lookups <= LIMITS.spfLookups) {
      const followed = await visit(redirect.toLowerCase(), "redirect", depth + 1);
      node.children.push(followed.node);
      all = followed.all;
    }
    return typeof all === "undefined" ? { node } : { node, all };
  };

  const { node, all } = await visit(domain, "domain", 0);
  if (own.spf.length === 0) {
    findings.push({
      level: "fail",
      text:
        own.status === 3
          ? "This domain does not exist in DNS."
          : "No SPF record. Receivers cannot tell which servers may send mail as this domain.",
    });
    return { records: [], lookups: 0, voidLookups: 0, findings };
  }

  if (own.spf.length > 1) {
    findings.push({
      level: "fail",
      text: `${own.spf.length} SPF records. A domain may have only one: receivers return a permanent error, so SPF fails for every message.`,
    });
  }
  if (lookups > LIMITS.spfLookups) {
    findings.push({
      level: "fail",
      text: `More than ${LIMITS.spfLookups} DNS lookups (${lookups} counted before stopping). Receivers return a permanent error, so SPF fails. Remove includes you no longer use, or replace them with ip4 and ip6 ranges.`,
    });
  } else {
    findings.push({
      level: lookups >= LIMITS.spfLookups - 1 ? "warn" : "pass",
      text: `${lookups} of the ${LIMITS.spfLookups} DNS lookups SPF allows.${lookups >= LIMITS.spfLookups - 1 ? " One more include would break it." : ""}`,
    });
  }
  if (voidLookups > LIMITS.spfVoidLookups) {
    findings.push({
      level: "fail",
      text: `${voidLookups} includes find no SPF record. More than ${LIMITS.spfVoidLookups} is a permanent error.`,
    });
  } else if (voidLookups > 0) {
    findings.push({
      level: "fail",
      text: `${voidLookups === 1 ? "An include finds" : `${voidLookups} includes find`} no SPF record: receivers return a permanent error when they reach it.`,
    });
  }
  const terms = parseSpf(node.record ?? "");
  const unknown = terms.filter((term) => term.kind === "unknown");
  if (unknown.length > 0) {
    findings.push({
      level: "fail",
      text: `Unknown ${unknown.length === 1 ? "term" : "terms"} ${unknown.map((term) => term.raw).join(", ")}: receivers return a permanent error.`,
    });
  }
  if (terms.some((term) => term.name === "ptr")) {
    findings.push({
      level: "warn",
      text: "Uses ptr, which RFC 7208 says not to use: it is slow, and some receivers ignore it.",
    });
  }
  if (all) {
    findings.push(ALL_WORDS[all]);
  } else {
    findings.push({
      level: "warn",
      text: "No all at the end, so mail from other servers gets a neutral result. End the record with -all or ~all.",
    });
  }
  return { records: own.spf, tree: node, lookups, voidLookups, ...(all ? { all } : {}), findings };
}

// DMARC ---------------------------------------------------------------------------------------

/** The tags of a DMARC or DKIM record, the ones this tool reads by name. */
export interface Tags {
  v?: string;
  p?: string;
  sp?: string;
  pct?: string;
  rua?: string;
  adkim?: string;
  aspf?: string;
  k?: string;
  t?: string;
  [tag: string]: string | undefined;
}

export interface DmarcReport {
  name: string;
  records: string[];
  tags: Tags;
  findings: Finding[];
}

/** The tags of a DMARC record: `v=DMARC1; p=reject` gives { v: "DMARC1", p: "reject" }. */
export function parseTags(record: string): Tags {
  const tags: Tags = {};
  for (const part of record.split(";")) {
    const at = part.indexOf("=");
    if (at < 0) continue;
    const name = part.slice(0, at).trim().toLowerCase();
    if (name !== "" && !(name in tags)) tags[name] = part.slice(at + 1).trim();
  }
  return tags;
}

const POLICY_WORDS: Record<string, Finding> = {
  none: {
    level: "warn",
    text: "Policy p=none: receivers only report, and deliver failing mail as usual. A first step; move to quarantine or reject once the reports look right.",
  },
  quarantine: {
    level: "pass",
    text: "Policy p=quarantine: mail that fails is put in spam.",
  },
  reject: { level: "pass", text: "Policy p=reject: mail that fails is refused." },
};

/** Reads the domain's DMARC record at `_dmarc.<domain>`. */
export async function checkDmarc(domain: string, lookup: Lookup): Promise<DmarcReport> {
  const name = `_dmarc.${domain}`;
  const answer = await lookup(name, "TXT");
  const records = txtStarting(answer, /^v\s*=\s*DMARC1\s*(;|$)/i);
  const findings: Finding[] = [];
  if (records.length === 0) {
    findings.push({
      level: "fail",
      text: `No DMARC record at ${name}. Receivers apply no policy to mail that fails SPF and DKIM, and send no reports. If this is a subdomain, its parent domain's record may apply.`,
    });
    return { name, records, tags: {}, findings };
  }
  if (records.length > 1) {
    findings.push({
      level: "fail",
      text: `${records.length} DMARC records. Receivers ignore DMARC when there is more than one.`,
    });
  }
  const tags = parseTags(records[0] ?? "");
  const policy = tags.p?.toLowerCase();
  const known = policy ? POLICY_WORDS[policy] : void 0;
  findings.push(
    known ?? {
      level: "fail",
      text: policy
        ? `Unknown policy p=${tags.p}: it must be none, quarantine or reject.`
        : "No p= tag: the record must say a policy (none, quarantine or reject).",
    },
  );
  const sub = tags.sp?.toLowerCase();
  if (sub && sub !== policy && POLICY_WORDS[sub]) {
    findings.push({ level: "info", text: `Subdomains have their own policy, sp=${sub}.` });
  }
  if (typeof tags.pct !== "undefined") {
    const pct = Number(tags.pct);
    if (!Number.isInteger(pct) || pct < 0 || pct > 100) {
      findings.push({
        level: "fail",
        text: `pct=${tags.pct} is not a whole number from 0 to 100.`,
      });
    } else if (pct < 100 && policy !== "none") {
      findings.push({
        level: "warn",
        text: `pct=${pct}: the policy applies to ${pct}% of failing mail; the rest is treated one step more leniently.`,
      });
    }
  }
  if (tags.rua) {
    findings.push({
      level: "pass",
      text: `Aggregate reports go to ${tags.rua
        .split(",")
        .map((uri) => uri.trim().replace(/^mailto:/i, ""))
        .join(", ")}.`,
    });
  } else {
    findings.push({
      level: "warn",
      text: "No rua= address, so nobody receives reports of who sends mail as this domain.",
    });
  }
  for (const [tag, label] of [
    ["adkim", "DKIM"],
    ["aspf", "SPF"],
  ] as const) {
    if (tags[tag]?.toLowerCase() === "s") {
      findings.push({
        level: "info",
        text: `${label} alignment is strict (${tag}=s): the signing domain must match the From domain exactly, not just share it.`,
      });
    }
  }
  return { name, records, tags, findings };
}

// DKIM ----------------------------------------------------------------------------------------

export interface DkimKey {
  selector: string;
  name: string;
  record: string;
  /** "RSA 2048-bit", "Ed25519", or what could be read. */
  key: string;
  bits?: number;
  revoked: boolean;
  testing: boolean;
  findings: Finding[];
}

export interface DkimReport {
  /** True when the visitor typed the selectors; false when the common ones were tried. */
  typed: boolean;
  selectors: string[];
  keys: DkimKey[];
  /** Selectors that have no key. */
  missing: string[];
  findings: Finding[];
}

/** The selectors to try: the typed ones, checked, or the common list. */
export function selectorsFrom(text: string): { selectors: string[]; problem?: string } {
  const typed = text
    .split(/[\s,;]+/)
    .map((selector) => selector.trim().toLowerCase())
    .filter((selector) => selector !== "");
  if (typed.length === 0) return { selectors: [...COMMON_SELECTORS] };
  const unique = [...new Set(typed)];
  if (unique.length > LIMITS.selectors) {
    return { selectors: [], problem: `Type at most ${LIMITS.selectors} selectors.` };
  }
  const bad = unique.find((selector) => !/^[a-z0-9_](?:[a-z0-9._-]*[a-z0-9_])?$/.test(selector));
  if (typeof bad !== "undefined") {
    return {
      selectors: [],
      problem: `"${bad}" is not a selector: it is the s= value of a DKIM-Signature, such as google or selector1.`,
    };
  }
  return { selectors: unique };
}

/** Reads one DER length at `at`; returns it and where the content starts. */
function derLength(bytes: Uint8Array, at: number): [number, number] | undefined {
  const first = bytes[at];
  if (typeof first === "undefined") return;
  if (first < 0x80) return [first, at + 1];
  const count = first & 0x7f;
  if (count === 0 || count > 3) return;
  let length = 0;
  for (let index = 1; index <= count; index += 1) {
    const byte = bytes[at + index];
    if (typeof byte === "undefined") return;
    length = length * 256 + byte;
  }
  return [length, at + 1 + count];
}

/** The size in bits of the first INTEGER found by walking DER sequences, for an RSA modulus. */
function firstIntegerBits(bytes: Uint8Array, start: number, end: number): number | undefined {
  let at = start;
  while (at < end) {
    const tag = bytes[at];
    const read = derLength(bytes, at + 1);
    if (typeof tag === "undefined" || !read) return;
    const [length, content] = read;
    if (tag === 0x02) {
      let first = content;
      while (first < content + length && bytes[first] === 0) first += 1;
      const lead = bytes[first];
      if (typeof lead === "undefined") return;
      return (content + length - first - 1) * 8 + (32 - Math.clz32(lead));
    }
    if (tag === 0x30) {
      const inner = firstIntegerBits(bytes, content, content + length);
      if (typeof inner !== "undefined") return inner;
    } else if (tag === 0x03) {
      // A BIT STRING holds the key after one byte of unused-bit count.
      const inner = firstIntegerBits(bytes, content + 1, content + length);
      if (typeof inner !== "undefined") return inner;
    }
    at = content + length;
  }
  return;
}

/**
 * The bits of an RSA public key in base64 DER, as DKIM publishes it (SubjectPublicKeyInfo, or a
 * bare RSAPublicKey), or undefined when it cannot be read.
 */
export function rsaBits(base64: string): number | undefined {
  try {
    const binary = atob(base64.replace(/\s+/g, ""));
    const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
    return firstIntegerBits(bytes, 0, bytes.length);
  } catch {
    return;
  }
}

/** Reads one DKIM key record. */
export function readKey(selector: string, name: string, record: string): DkimKey {
  const tags = parseTags(record);
  const type = (tags.k ?? "rsa").toLowerCase();
  const p = (tags.p ?? "").replace(/\s+/g, "");
  const testing = (tags.t ?? "").split(":").some((flag) => flag.trim().toLowerCase() === "y");
  const findings: Finding[] = [];
  const key: DkimKey = { selector, name, record, key: "", revoked: p === "", testing, findings };
  if (key.revoked) {
    key.key = "Revoked";
    findings.push({
      level: "info",
      text: "The key is empty (p=): it was revoked, and mail signed with this selector fails DKIM.",
    });
  } else if (type === "ed25519") {
    key.key = "Ed25519";
    findings.push({ level: "pass", text: "An Ed25519 key (RFC 8463)." });
  } else if (type === "rsa") {
    const bits = rsaBits(p);
    if (typeof bits === "undefined") {
      key.key = "RSA (unreadable)";
      findings.push({
        level: "fail",
        text: "The key in p= could not be read: check that it was copied whole.",
      });
    } else {
      key.bits = bits;
      key.key = `RSA ${bits}-bit`;
      findings.push(
        bits >= 2048
          ? { level: "pass", text: `An RSA key of ${bits} bits.` }
          : bits >= 1024
            ? {
                level: "warn",
                text: `An RSA key of ${bits} bits: still accepted, but 2048 bits is the advice now (RFC 8301).`,
              }
            : {
                level: "fail",
                text: `An RSA key of ${bits} bits: too short, and receivers ignore it (RFC 8301).`,
              },
      );
    }
  } else {
    key.key = type;
    findings.push({ level: "fail", text: `Unknown key type k=${type}.` });
  }
  if (testing) {
    findings.push({
      level: "info",
      text: "Testing mode (t=y): receivers may treat a failing signature as if there were none.",
    });
  }
  return key;
}

/** Looks for a key at each selector. */
export async function checkDkim(
  domain: string,
  selectors: readonly string[],
  typed: boolean,
  lookup: Lookup,
): Promise<DkimReport> {
  const keys: DkimKey[] = [];
  const missing: string[] = [];
  for (const selector of selectors) {
    const name = `${selector}._domainkey.${domain}`;
    const answer = await lookup(name, "TXT");
    const record = recordsOf(answer, "TXT")
      .map((one) => one.data.trim())
      .find((text) => /(^|;)\s*p\s*=/i.test(text));
    if (typeof record === "undefined") missing.push(selector);
    else keys.push(readKey(selector, name, record));
  }
  const findings: Finding[] = [];
  if (keys.length === 0) {
    findings.push(
      typed
        ? {
            level: "fail",
            text: `No DKIM key at ${selectors.map((selector) => `${selector}._domainkey`).join(", ")}. Check the selector in the s= of a message's DKIM-Signature header.`,
          }
        : {
            level: "info",
            text: `None of the common selectors (${selectors.join(", ")}) has a key. That does not mean DKIM is off: DNS cannot list selectors. Type the s= value from a message's DKIM-Signature header; Email Header Analyzer shows it.`,
          },
    );
  }
  return { typed, selectors: [...selectors], keys, missing, findings };
}

// The whole check -----------------------------------------------------------------------------

export interface Report {
  domain: string;
  mx: { hosts: string[]; nullMx: boolean; status: number };
  spf: SpfReport;
  dmarc: DmarcReport;
  dkim: DkimReport;
  queries: number;
}

export type Plan =
  | { ok: true; domain: string; selectors: string[]; typed: boolean }
  | { ok: false; problem: string };

export function plan(input: Input): Plan {
  const checked = checkName(input.domain);
  if (!checked.ok) return checked;
  const selectors = selectorsFrom(input.selectors);
  if (selectors.problem) return { ok: false, problem: selectors.problem };
  return {
    ok: true,
    domain: checked.name,
    selectors: selectors.selectors,
    typed: input.selectors.trim() !== "",
  };
}

/** Runs the whole check with one lookup function, at most LIMITS.maxQueries questions. */
export async function runCheck(
  planned: Extract<Plan, { ok: true }>,
  lookup: Lookup,
): Promise<Report> {
  const { lookup: ask, count } = counted(lookup);
  const mxAnswer = await ask(planned.domain, "MX");
  const hosts = recordsOf(mxAnswer, "MX").map((record) => record.data.replace(/\.$/, ""));
  const dmarc = await checkDmarc(planned.domain, ask);
  const dkim = await checkDkim(planned.domain, planned.selectors, planned.typed, ask);
  // SPF last: its includes may use up what is left of the questions.
  let spf: SpfReport;
  try {
    spf = await checkSpf(planned.domain, ask);
  } catch (error) {
    if (!(error instanceof TooManyQueries)) throw error;
    spf = {
      records: [],
      lookups: 0,
      voidLookups: 0,
      findings: [
        {
          level: "warn",
          text: `${error.message} The SPF record includes too many others to follow here.`,
        },
      ],
    };
  }
  return {
    domain: planned.domain,
    mx: {
      hosts,
      nullMx: hosts.length === 1 && /^0\s+\.?$/.test(hosts[0] ?? ""),
      status: mxAnswer.status,
    },
    spf,
    dmarc,
    dkim,
    queries: count(),
  };
}

/** What the mail servers line says. */
export function mxText(mx: Report["mx"]): string {
  if (mx.status !== 0) return STATUS[mx.status]?.meaning ?? `Answer code ${mx.status}.`;
  if (mx.nullMx) return "This domain says it receives no mail (a null MX).";
  if (mx.hosts.length === 0) {
    return "No MX records: mail to this domain goes to its address record, if it has one.";
  }
  return mx.hosts.join(", ");
}

/** An SPF tree as indented lines, for the page and the clipboard. */
export function spfLines(node: SpfNode, depth = 0): { depth: number; node: SpfNode }[] {
  return [{ depth, node }, ...node.children.flatMap((child) => spfLines(child, depth + 1))];
}

/** Every DKIM finding, the keys' own included, for the section's badge. */
export const dkimFindings = (report: DkimReport): Finding[] => [
  ...report.findings,
  ...report.keys.flatMap((key) => key.findings),
];
