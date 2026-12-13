// Pure logic of DNS Lookup. It decides what to ask, reads the answers into rows, compares the two
// services and words every outcome. The questions themselves go out from ui.tsx, through a lookup
// function passed in here, to Cloudflare DNS or Google Public DNS only (ADR 0082); the shared
// DNS-over-HTTPS code is @networksinsights/tool-sdk/dns.

import {
  checkName,
  type DnsAnswer,
  type DnsRecord,
  RESOLVERS,
  type RecordType,
  type ResolverId,
  reverseName,
  STATUS,
  typeName,
} from "@networksinsights/tool-sdk/dns";

/** The types the visitor can ask for; "ALL" asks the common ones in turn. */
export const LOOKUP_TYPES = [
  "ALL",
  "A",
  "AAAA",
  "CNAME",
  "MX",
  "NS",
  "TXT",
  "SOA",
  "CAA",
  "SRV",
] as const;

export type LookupType = (typeof LOOKUP_TYPES)[number];

/** What "All common types" asks, in this order. SRV needs a `_service._proto` name, so it is not one. */
export const COMMON_TYPES: readonly RecordType[] = [
  "A",
  "AAAA",
  "CNAME",
  "MX",
  "NS",
  "TXT",
  "SOA",
  "CAA",
];

export const RESOLVER_CHOICES = ["cloudflare", "google", "both"] as const;

export type ResolverChoice = (typeof RESOLVER_CHOICES)[number];

export const RESOLVER_LABELS: Readonly<Record<ResolverChoice, string>> = {
  cloudflare: RESOLVERS.cloudflare.name,
  google: RESOLVERS.google.name,
  both: "Compare both",
};

export const TYPE_LABELS: Readonly<Record<LookupType, string>> = {
  ALL: "All common types",
  A: "A (IPv4 address)",
  AAAA: "AAAA (IPv6 address)",
  CNAME: "CNAME (alias)",
  MX: "MX (mail servers)",
  NS: "NS (name servers)",
  TXT: "TXT (text, SPF, verification)",
  SOA: "SOA (zone authority)",
  CAA: "CAA (certificate authorities)",
  SRV: "SRV (services)",
};

/** The most questions one lookup sends: every common type, to both services. */
export const LIMITS = { maxQueries: COMMON_TYPES.length * 2, timeoutMs: 8000 } as const;

export interface Input {
  name: string;
  type: LookupType;
  resolver: ResolverChoice;
}

/** What one lookup will ask, once the name is checked. */
export type Plan =
  | {
      ok: true;
      /** The name sent: the domain in ASCII form, or the reverse name of an IP address. */
      name: string;
      /** The IP address, when this is a reverse lookup. */
      address?: string;
      types: RecordType[];
      resolvers: ResolverId[];
    }
  | { ok: false; problem: string };

export function plan(input: Input): Plan {
  const resolvers: ResolverId[] =
    input.resolver === "both" ? ["cloudflare", "google"] : [input.resolver];
  const reverse = reverseName(input.name);
  if (reverse) {
    return { ok: true, name: reverse, address: input.name.trim(), types: ["PTR"], resolvers };
  }
  const checked = checkName(input.name);
  if (!checked.ok) return checked;
  const types = input.type === "ALL" ? [...COMMON_TYPES] : [input.type];
  return { ok: true, name: checked.name, types, resolvers };
}

/** One row of the results. */
export interface Row {
  type: string;
  name: string;
  value: string;
  ttl: number;
}

const NAMED_DATA = new Set(["NS", "CNAME", "PTR", "MX", "SOA", "SRV"]);

/** A record's value as people read it: the names in it without their final dots. */
export function displayValue(record: DnsRecord): string {
  return NAMED_DATA.has(typeName(record.type))
    ? record.data.replace(/\.(?=\s|$)/g, "")
    : record.data;
}

/** What one service said about one type. */
export interface TypeResult {
  type: RecordType;
  status: number;
  rows: Row[];
}

/** Everything one service said. */
export interface ResolverResult {
  resolver: ResolverId;
  /** True when every answer was checked with DNSSEC. */
  authenticated: boolean;
  types: TypeResult[];
  /** Set when the service could not be asked or gave no usable answer. */
  error?: string;
}

/** Asks one service one question; ui.tsx passes the fetch. */
export type Ask = (resolver: ResolverId, name: string, type: RecordType) => Promise<DnsAnswer>;

/**
 * Asks every question of the plan. A single type shows the CNAMEs that led to its records; "all
 * common types" shows each type's own records only, so a CNAME is not repeated eight times. A name
 * that does not exist stops that service's questions: every other type would say the same.
 */
export async function runLookup(
  planned: Extract<Plan, { ok: true }>,
  ask: Ask,
): Promise<ResolverResult[]> {
  const single = planned.types.length === 1;
  return Promise.all(
    planned.resolvers.map(async (resolver): Promise<ResolverResult> => {
      const result: ResolverResult = { resolver, authenticated: true, types: [] };
      for (const type of planned.types) {
        let answer: DnsAnswer;
        try {
          answer = await ask(resolver, planned.name, type);
        } catch (error) {
          result.error = askProblem(resolver, error);
          result.authenticated = false;
          return result;
        }
        result.authenticated &&= answer.authenticated;
        const records = single
          ? answer.records
          : answer.records.filter((record) => typeName(record.type) === type);
        result.types.push({
          type,
          status: answer.status,
          rows: records.map((record) => ({
            type: typeName(record.type),
            name: record.name,
            value: displayValue(record),
            ttl: record.ttl,
          })),
        });
        if (answer.status === 3) break;
      }
      return result;
    }),
  );
}

/** Why a service could not be asked, in words. */
export function askProblem(resolver: ResolverId, error: unknown): string {
  const name = RESOLVERS[resolver].name;
  if (error instanceof Error && error.name === "AbortError") {
    return `${name} did not answer within ${LIMITS.timeoutMs / 1000} seconds. Try again, or choose the other service.`;
  }
  return `${name} could not be reached. Check your connection, or choose the other service. Some networks and browser extensions block DNS services.`;
}

/** The plain-words outcome of one type, for the "Nothing found" list. */
export function statusText(result: TypeResult): string {
  if (result.status === 0) return `No ${result.type} records.`;
  const known = STATUS[result.status];
  return known ? `${known.code}: ${known.meaning}` : `Answer code ${result.status}.`;
}

/** The answer code that ended a lookup early, when the name does not exist or the servers failed. */
export function failure(result: ResolverResult): TypeResult | undefined {
  return result.types.find((type) => type.status !== 0);
}

/** A time to live as people read it: "300 s (5 min)". */
export function ttlText(seconds: number): string {
  const units: [number, string][] = [
    [86400, "day"],
    [3600, "h"],
    [60, "min"],
  ];
  for (const [size, unit] of units) {
    if (seconds >= size && seconds % size === 0) {
      const count = seconds / size;
      const label = unit === "day" && count !== 1 ? "days" : unit;
      return `${seconds} s (${count} ${label})`;
    }
  }
  return `${seconds} s`;
}

/** One row of the comparison: a record, and the TTL each service gave it, or undefined. */
export interface ComparedRow {
  type: string;
  value: string;
  ttl: Partial<Record<ResolverId, number>>;
}

/**
 * Lines up two services' records. TTLs are left out of the match: a cache counts down, so the two
 * rarely agree on it. Names are matched without regard to case, as DNS does.
 */
export function compare(results: readonly ResolverResult[]): {
  rows: ComparedRow[];
  differences: number;
} {
  const rows = new Map<string, ComparedRow>();
  for (const result of results) {
    for (const type of result.types) {
      for (const row of type.rows) {
        const key = `${row.type} ${row.type === "TXT" ? row.value : row.value.toLowerCase()}`;
        const seen = rows.get(key) ?? { type: row.type, value: row.value, ttl: {} };
        seen.ttl[result.resolver] = row.ttl;
        rows.set(key, seen);
      }
    }
  }
  const list = [...rows.values()];
  const differences = list.filter((row) =>
    results.some((result) => typeof row.ttl[result.resolver] === "undefined"),
  ).length;
  return { rows: list, differences };
}

/** The results as tab-separated text, one record a line, for the clipboard. */
export function asText(results: readonly ResolverResult[]): string {
  const lines = ["Service\tType\tName\tTTL\tValue"];
  for (const result of results) {
    for (const type of result.types) {
      for (const row of type.rows) {
        lines.push(
          [RESOLVERS[result.resolver].name, row.type, row.name, row.ttl, row.value].join("\t"),
        );
      }
    }
  }
  return lines.join("\n");
}
