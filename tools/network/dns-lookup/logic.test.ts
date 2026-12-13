import type { DnsAnswer, RecordType, ResolverId } from "@networksinsights/tool-sdk/dns";
import { describe, expect, it } from "vitest";
import {
  type Ask,
  asText,
  COMMON_TYPES,
  compare,
  displayValue,
  failure,
  LIMITS,
  plan,
  runLookup,
  statusText,
  ttlText,
} from "./logic";

const record = (name: string, type: number, data: string, ttl = 300) => ({ name, type, ttl, data });
const answer = (records: DnsAnswer["records"], status = 0, authenticated = false): DnsAnswer => ({
  status,
  authenticated,
  records,
});

/** A pretend DNS: what each service answers, by "type name". */
function fakeDns(zones: Partial<Record<ResolverId, Record<string, DnsAnswer>>>) {
  const asked: string[] = [];
  const ask: Ask = async (resolver: ResolverId, name: string, type: RecordType) => {
    asked.push(`${resolver} ${type} ${name}`);
    return zones[resolver]?.[`${type} ${name}`] ?? answer([]);
  };
  return { ask, asked };
}

const okPlan = (input: Parameters<typeof plan>[0]) => {
  const planned = plan(input);
  if (!planned.ok) throw new Error(planned.problem);
  return planned;
};

describe("plan", () => {
  it("asks every common type, of one service or both", () => {
    expect(okPlan({ name: "Example.com", type: "ALL", resolver: "cloudflare" })).toEqual({
      ok: true,
      name: "example.com",
      types: [...COMMON_TYPES],
      resolvers: ["cloudflare"],
    });
    expect(okPlan({ name: "example.com", type: "MX", resolver: "both" }).resolvers).toEqual([
      "cloudflare",
      "google",
    ]);
  });

  it("turns an IP address into a reverse lookup, whatever type was chosen", () => {
    expect(okPlan({ name: " 8.8.4.4 ", type: "ALL", resolver: "google" })).toMatchObject({
      name: "4.4.8.8.in-addr.arpa",
      address: "8.8.4.4",
      types: ["PTR"],
    });
  });

  it("refuses a name it cannot send, saying why", () => {
    expect(plan({ name: "not a domain", type: "A", resolver: "cloudflare" })).toEqual({
      ok: false,
      problem: "A domain name has no spaces, such as example.com.",
    });
  });

  it("sends at most one question per type per service", () => {
    const most = okPlan({ name: "example.com", type: "ALL", resolver: "both" });
    expect(most.types.length * most.resolvers.length).toBe(LIMITS.maxQueries);
  });
});

describe("runLookup", () => {
  it("shows the CNAMEs that led to a single type's records", async () => {
    const { ask } = fakeDns({
      cloudflare: {
        "A www.example.com": answer(
          [record("www.example.com", 5, "example.com."), record("example.com", 1, "192.0.2.1")],
          0,
          true,
        ),
      },
    });
    const [result] = await runLookup(
      okPlan({ name: "www.example.com", type: "A", resolver: "cloudflare" }),
      ask,
    );
    expect(result?.types[0]?.rows.map((row) => `${row.type} ${row.value}`)).toEqual([
      "CNAME example.com",
      "A 192.0.2.1",
    ]);
    expect(result?.authenticated).toBe(true);
  });

  it("shows only each type's own records when it asks them all", async () => {
    const cname = record("www.example.com", 5, "example.com.");
    const { ask } = fakeDns({
      google: {
        "A www.example.com": answer([cname, record("example.com", 1, "192.0.2.1")]),
        "CNAME www.example.com": answer([cname]),
      },
    });
    const [result] = await runLookup(
      okPlan({ name: "www.example.com", type: "ALL", resolver: "google" }),
      ask,
    );
    const rows = result?.types.flatMap((found) => found.rows.map((row) => row.type));
    expect(rows).toEqual(["A", "CNAME"]);
    expect(result?.authenticated).toBe(false);
  });

  it("stops asking a service once it says the name does not exist", async () => {
    const { ask, asked } = fakeDns({
      cloudflare: { "A nope.example": answer([], 3) },
    });
    const [result] = await runLookup(
      okPlan({ name: "nope.example", type: "ALL", resolver: "cloudflare" }),
      ask,
    );
    expect(asked).toEqual(["cloudflare A nope.example"]);
    expect(result && failure(result)?.status).toBe(3);
    expect(result && statusText(result.types[0] ?? { type: "A", status: 0, rows: [] })).toBe(
      "NXDOMAIN: This name does not exist in DNS.",
    );
  });

  it("keeps one service's answers when the other cannot be reached", async () => {
    const ask: Ask = async (resolver) => {
      if (resolver === "google") throw new DOMException("timed out", "AbortError");
      return answer([record("example.com", 15, "10 mail.example.com.")]);
    };
    const results = await runLookup(
      okPlan({ name: "example.com", type: "MX", resolver: "both" }),
      ask,
    );
    expect(results[0]?.types[0]?.rows[0]?.value).toBe("10 mail.example.com");
    expect(results[1]?.error).toBe(
      "Google Public DNS did not answer within 8 seconds. Try again, or choose the other service.",
    );
    const offline: Ask = async () => {
      throw new TypeError("Failed to fetch");
    };
    const [down] = await runLookup(
      okPlan({ name: "example.com", type: "A", resolver: "cloudflare" }),
      offline,
    );
    expect(down?.error).toMatch(/^Cloudflare DNS could not be reached/);
  });
});

describe("words and numbers", () => {
  it("drops the final dots of names in a value, and nothing else", () => {
    expect(displayValue(record("x", 6, "ns1.example.com. admin.example.com. 2026 900 900"))).toBe(
      "ns1.example.com admin.example.com 2026 900 900",
    );
    expect(displayValue(record("x", 16, "ends with a dot."))).toBe("ends with a dot.");
    expect(displayValue(record("x", 257, '0 issue "pki.goog"'))).toBe('0 issue "pki.goog"');
  });

  it("says an empty answer has no records of that type, and explains failures", () => {
    expect(statusText({ type: "AAAA", status: 0, rows: [] })).toBe("No AAAA records.");
    expect(statusText({ type: "A", status: 2, rows: [] })).toMatch(/^SERVFAIL: /);
    expect(statusText({ type: "A", status: 9, rows: [] })).toBe("Answer code 9.");
  });

  it("writes times to live in seconds, with the round unit beside them", () => {
    expect(ttlText(300)).toBe("300 s (5 min)");
    expect(ttlText(3600)).toBe("3600 s (1 h)");
    expect(ttlText(86400)).toBe("86400 s (1 day)");
    expect(ttlText(172800)).toBe("172800 s (2 days)");
    expect(ttlText(97)).toBe("97 s");
  });
});

describe("compare", () => {
  it("matches records without their TTLs or the case of names, and counts the differences", () => {
    const { rows, differences } = compare([
      {
        resolver: "cloudflare",
        authenticated: false,
        types: [
          {
            type: "MX",
            status: 0,
            rows: [
              { type: "MX", name: "example.com", value: "10 Mail.example.com", ttl: 300 },
              { type: "MX", name: "example.com", value: "20 old.example.com", ttl: 300 },
            ],
          },
        ],
      },
      {
        resolver: "google",
        authenticated: false,
        types: [
          {
            type: "MX",
            status: 0,
            rows: [{ type: "MX", name: "example.com", value: "10 mail.example.com", ttl: 97 }],
          },
        ],
      },
    ]);
    expect(rows).toEqual([
      { type: "MX", value: "10 Mail.example.com", ttl: { cloudflare: 300, google: 97 } },
      { type: "MX", value: "20 old.example.com", ttl: { cloudflare: 300 } },
    ]);
    expect(differences).toBe(1);
  });
});

describe("asText", () => {
  it("copies one record a line, tab-separated, with the service", () => {
    expect(
      asText([
        {
          resolver: "google",
          authenticated: false,
          types: [
            {
              type: "A",
              status: 0,
              rows: [{ type: "A", name: "example.com", value: "192.0.2.1", ttl: 60 }],
            },
          ],
        },
      ]),
    ).toBe("Service\tType\tName\tTTL\tValue\nGoogle Public DNS\tA\texample.com\t60\t192.0.2.1");
  });
});
