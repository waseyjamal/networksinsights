// DNS over HTTPS, shared by DNS Lookup and SPF DKIM DMARC Checker (ADR 0082). Pure: it builds the
// request URL, checks a name before it is sent, and reads the JSON answer. The tool's ui.tsx does
// the fetch, to one of the two services listed in services.ts and allowed on its page only.
//
// Both services answer the same JSON (RFC 8484's JSON form): Cloudflare at /dns-query with
// `accept: application/dns-json`, Google at /resolve. They differ in two ways this file hides:
// Cloudflare quotes TXT strings ("part one" "part two") where Google joins them, and Google ends
// names with a dot. No Zod here: the answer is checked by hand, so a page stays small.

/** The two services a page may ask, by id. Their origins are the keys of CONNECT_SERVICES. */
export const RESOLVERS = {
  cloudflare: {
    name: "Cloudflare DNS",
    origin: "https://cloudflare-dns.com",
    endpoint: "https://cloudflare-dns.com/dns-query",
  },
  google: {
    name: "Google Public DNS",
    origin: "https://dns.google",
    endpoint: "https://dns.google/resolve",
  },
} as const;

export type ResolverId = keyof typeof RESOLVERS;

/** The `accept` header both services understand; Cloudflare requires it. */
export const DOH_ACCEPT = "application/dns-json";

/** Record types by name, with their numbers (IANA DNS parameters). */
export const RECORD_TYPES = {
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
} as const;

export type RecordType = keyof typeof RECORD_TYPES;

const TYPE_NAMES = new Map<number, string>(
  Object.entries(RECORD_TYPES).map(([name, code]) => [code, name]),
);

/** A record type's name from its number: "MX", or "TYPE99" for one this file does not name. */
export const typeName = (code: number): string => TYPE_NAMES.get(code) ?? `TYPE${code}`;

/** The answer codes a visitor can meet, in plain words (RFC 1035, RFC 6895). */
export const STATUS: Readonly<Record<number, { code: string; meaning: string }>> = {
  0: { code: "NOERROR", meaning: "The name exists." },
  1: { code: "FORMERR", meaning: "The DNS service could not read the question." },
  2: {
    code: "SERVFAIL",
    meaning:
      "The domain's DNS servers did not give a usable answer. They may be down or misconfigured, or a DNSSEC signature failed to check.",
  },
  3: { code: "NXDOMAIN", meaning: "This name does not exist in DNS." },
  4: { code: "NOTIMP", meaning: "The DNS service does not support this kind of question." },
  5: { code: "REFUSED", meaning: "The DNS service refused to answer." },
};

/** One record of an answer, with its name normalised and TXT strings joined. */
export interface DnsRecord {
  name: string;
  /** The record type's number; `typeName` gives its name. */
  type: number;
  ttl: number;
  data: string;
}

/** An answer, read and checked. */
export interface DnsAnswer {
  /** The answer code: 0 is NOERROR, 3 is NXDOMAIN (see STATUS). */
  status: number;
  /** True when the service checked the answer's DNSSEC signatures (the AD flag). */
  authenticated: boolean;
  /** The records, the CNAMEs that led to them included, in the order given. */
  records: DnsRecord[];
}

/** Asks one service one question. A tool's logic takes it as a parameter, so it stays pure. */
export type Lookup = (name: string, type: RecordType) => Promise<DnsAnswer>;

// The one piece of the URL API this file uses, to turn an international label into Punycode. Every
// runtime a tool runs in has it; the SDK compiles against the ES library only (see worker.ts).
declare const URL: new (input: string) => { readonly hostname: string };

/** The URL that asks `resolver` for `type` records of `name`. */
export function dohUrl(resolver: ResolverId, name: string, type: RecordType): string {
  return `${RESOLVERS[resolver].endpoint}?name=${encodeURIComponent(name)}&type=${type}`;
}

/** A name without its final dot: "smtp.google.com." becomes "smtp.google.com". */
export const withoutDot = (name: string): string =>
  name.length > 1 && name.endsWith(".") ? name.slice(0, -1) : name;

/**
 * The text of a TXT record. Cloudflare sends the record's strings quoted, with backslash escapes
 * (`"v=DKIM1; p=MIIB" "IjAN"`), and a record's strings are one value joined without spaces
 * (RFC 7208 section 3.3). Google sends the joined text already.
 */
export function txtText(data: string): string {
  if (!data.startsWith('"')) return data;
  let text = "";
  let index = 0;
  while (index < data.length) {
    if (data[index] !== '"') {
      index += 1;
      continue;
    }
    index += 1;
    while (index < data.length && data[index] !== '"') {
      const char = data[index] ?? "";
      if (char === "\\") {
        const digits = data.slice(index + 1, index + 4);
        if (/^\d{3}$/.test(digits)) {
          text += String.fromCharCode(Number(digits));
          index += 4;
        } else {
          text += data[index + 1] ?? "";
          index += 2;
        }
      } else {
        text += char;
        index += 1;
      }
    }
    index += 1;
  }
  return text;
}

/** The fields of a service's JSON answer that this file reads, unchecked. */
interface DohJson {
  Status?: unknown;
  AD?: unknown;
  Answer?: unknown;
}

/** The fields of one answer record, unchecked. */
interface DohRecord {
  name?: unknown;
  type?: unknown;
  TTL?: unknown;
  data?: unknown;
}

const isObject = (value: unknown): value is object =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Reads a service's JSON answer. Throws when it is not one. */
export function readAnswer(json: unknown): DnsAnswer {
  const body: DohJson = isObject(json) ? json : {};
  if (typeof body.Status !== "number") {
    throw new Error("The DNS service sent something that is not a DNS answer.");
  }
  const records: DnsRecord[] = [];
  const answer: unknown[] = Array.isArray(body.Answer) ? body.Answer : [];
  for (const raw of answer) {
    const item: DohRecord = isObject(raw) ? raw : {};
    if (
      typeof item.name !== "string" ||
      typeof item.type !== "number" ||
      typeof item.data !== "string"
    ) {
      throw new Error("The DNS service sent a record it could not describe.");
    }
    const type = item.type;
    records.push({
      name: withoutDot(item.name),
      type,
      ttl: typeof item.TTL === "number" ? item.TTL : 0,
      data: type === RECORD_TYPES.TXT ? txtText(item.data) : item.data,
    });
  }
  return { status: body.Status, authenticated: body.AD === true, records };
}

/** The records of one type in an answer, without the CNAMEs that led there. */
export const recordsOf = (answer: DnsAnswer, type: RecordType): DnsRecord[] =>
  answer.records.filter((record) => record.type === RECORD_TYPES[type]);

/** The longest a name may be (RFC 1035), and a label in it. */
export const NAME_LIMITS = { name: 253, label: 63 } as const;

export type NameCheck = { ok: true; name: string } | { ok: false; problem: string };

/**
 * A name ready to send: trimmed, without a scheme, path, port or final dot, lower-cased, and in
 * its ASCII (Punycode) form. A pasted URL or email address gives its domain. Underscores are allowed,
 * because `_dmarc` and `selector._domainkey` names need them.
 */
export function checkName(input: string): NameCheck {
  let text = input.trim().toLowerCase();
  if (text === "") return { ok: false, problem: "Type a domain name, such as example.com." };
  if (text.includes("@")) text = text.slice(text.lastIndexOf("@") + 1);
  text = text.replace(/^[a-z][a-z0-9+.-]*:\/\//, "");
  text = text.split(/[/?#]/)[0] ?? "";
  text = text.replace(/:\d+$/, "");
  text = withoutDot(text);
  if (text === "" || /\s/.test(text)) {
    return { ok: false, problem: "A domain name has no spaces, such as example.com." };
  }
  let ascii = text;
  if (/[^\x20-\x7e]/.test(text)) {
    try {
      // The URL parser turns an international label into Punycode. Each label on its own, so an
      // ASCII label with an underscore (which a host name may not have) is left as it is.
      ascii = text
        .split(".")
        .map((label) =>
          /^[\x20-\x7e]*$/.test(label) ? label : new URL(`http://${label}`).hostname,
        )
        .join(".");
    } catch {
      return { ok: false, problem: "That is not a domain name this tool can look up." };
    }
  }
  if (ascii.length > NAME_LIMITS.name) {
    return { ok: false, problem: `A domain name has at most ${NAME_LIMITS.name} characters.` };
  }
  const labels = ascii.split(".");
  if (labels.some((label) => label === "")) {
    return { ok: false, problem: "A domain name has no empty parts between its dots." };
  }
  for (const label of labels) {
    if (label.length > NAME_LIMITS.label) {
      return {
        ok: false,
        problem: `Each part of a domain name has at most ${NAME_LIMITS.label} characters.`,
      };
    }
    if (!/^[a-z0-9_](?:[a-z0-9_-]*[a-z0-9_])?$/.test(label)) {
      return {
        ok: false,
        problem:
          "A domain name uses only letters, digits and hyphens, with no hyphen at the start or end of a part.",
      };
    }
  }
  return { ok: true, name: ascii };
}

/** The four numbers of an IPv4 address, or undefined. */
function ipv4(text: string): number[] | undefined {
  const parts = text.split(".");
  if (parts.length !== 4) return undefined;
  const numbers = parts.map((part) => (/^\d{1,3}$/.test(part) ? Number(part) : Number.NaN));
  return numbers.every((value) => value >= 0 && value <= 255) ? numbers : undefined;
}

/** The 32 hex digits of an IPv6 address, or undefined. */
function ipv6(text: string): string | undefined {
  if (!/^[0-9a-f:]+$/i.test(text) || !text.includes(":")) return undefined;
  const halves = text.split("::");
  if (halves.length > 2) return undefined;
  const groups = (half: string) => (half === "" ? [] : half.split(":"));
  const head = groups(halves[0] ?? "");
  const tail = groups(halves[1] ?? "");
  const missing = 8 - head.length - tail.length;
  if (halves.length === 1 ? missing !== 0 : missing < 1) return undefined;
  const all = [...head, ...Array<string>(halves.length === 2 ? missing : 0).fill("0"), ...tail];
  if (all.some((group) => !/^[0-9a-f]{1,4}$/i.test(group))) return undefined;
  return all.map((group) => group.toLowerCase().padStart(4, "0")).join("");
}

/**
 * The reverse-lookup name of an IP address (`8.8.8.8` gives `8.8.8.8.in-addr.arpa`), or undefined
 * when the text is not an IP address.
 */
export function reverseName(input: string): string | undefined {
  const text = input.trim();
  const four = ipv4(text);
  if (four) return `${[...four].reverse().join(".")}.in-addr.arpa`;
  const six = ipv6(text.replace(/^\[|\]$/g, ""));
  if (six) return `${[...six].reverse().join(".")}.ip6.arpa`;
  return undefined;
}
