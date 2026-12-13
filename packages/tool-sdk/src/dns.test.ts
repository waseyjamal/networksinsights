import { describe, expect, it } from "vitest";
import {
  checkName,
  dohUrl,
  RECORD_TYPES,
  readAnswer,
  recordsOf,
  reverseName,
  txtText,
  typeName,
} from "./dns";
import { CONNECT_SERVICES } from "./services";

describe("dohUrl", () => {
  it("asks each service at its own endpoint, with the name escaped", () => {
    expect(dohUrl("cloudflare", "example.com", "TXT")).toBe(
      "https://cloudflare-dns.com/dns-query?name=example.com&type=TXT",
    );
    expect(dohUrl("google", "_dmarc.example.com", "TXT")).toBe(
      "https://dns.google/resolve?name=_dmarc.example.com&type=TXT",
    );
    expect(dohUrl("google", "a&type=b", "A")).toContain("name=a%26type%3Db&type=A");
  });

  it("asks only services the privacy sentence can name (ADR 0082)", () => {
    for (const resolver of ["cloudflare", "google"] as const) {
      const url = dohUrl(resolver, "example.com", "A");
      const origins = Object.keys(CONNECT_SERVICES).filter((origin) =>
        url.startsWith(`${origin}/`),
      );
      expect(origins, url).toHaveLength(1);
    }
  });
});

describe("txtText", () => {
  it("joins Cloudflare's quoted strings without spaces, and reads escapes", () => {
    expect(txtText('"v=spf1 include:_spf.google.com ~all"')).toBe(
      "v=spf1 include:_spf.google.com ~all",
    );
    expect(txtText('"v=DKIM1; p=MIIB" "IjAN"')).toBe("v=DKIM1; p=MIIBIjAN");
    expect(txtText('"say \\"hi\\"" "\\059 end"')).toBe('say "hi"; end');
  });

  it("leaves Google's joined text alone", () => {
    expect(txtText("v=DKIM1; k=rsa; p=")).toBe("v=DKIM1; k=rsa; p=");
  });
});

describe("readAnswer", () => {
  it("reads Cloudflare's and Google's answers to the same thing", () => {
    const cloudflare = readAnswer({
      Status: 0,
      AD: true,
      Answer: [
        { name: "www.example.com", type: 5, TTL: 60, data: "example.com." },
        { name: "example.com", type: 16, TTL: 300, data: '"v=spf1" " -all"' },
      ],
    });
    const google = readAnswer({
      Status: 0,
      AD: true,
      Answer: [
        { name: "www.example.com.", type: 5, TTL: 60, data: "example.com." },
        { name: "example.com.", type: 16, TTL: 300, data: "v=spf1 -all" },
      ],
    });
    expect(cloudflare).toEqual(google);
    expect(recordsOf(cloudflare, "TXT")).toEqual([
      { name: "example.com", type: 16, ttl: 300, data: "v=spf1 -all" },
    ]);
    expect(cloudflare.authenticated).toBe(true);
  });

  it("reads a name that does not exist, with no records", () => {
    expect(readAnswer({ Status: 3, Authority: [] })).toEqual({
      status: 3,
      authenticated: false,
      records: [],
    });
  });

  it("refuses what is not a DNS answer", () => {
    for (const bad of [null, "x", [], { Answer: [] }, { Status: 0, Answer: [{ name: 1 }] }]) {
      expect(() => readAnswer(bad)).toThrow();
    }
  });

  it("names record types, and numbers the unknown", () => {
    expect(typeName(RECORD_TYPES.CAA)).toBe("CAA");
    expect(typeName(99)).toBe("TYPE99");
  });
});

describe("checkName", () => {
  const ok = (input: string) => {
    const result = checkName(input);
    return result.ok ? result.name : `problem: ${result.problem}`;
  };

  it("takes the domain out of what people paste", () => {
    expect(ok("  Example.COM. ")).toBe("example.com");
    expect(ok("https://www.example.com:8443/path?q=1#top")).toBe("www.example.com");
    expect(ok("someone@mail.example.org")).toBe("mail.example.org");
    expect(ok("_dmarc.example.com")).toBe("_dmarc.example.com");
    expect(ok("s1._domainkey.example.com")).toBe("s1._domainkey.example.com");
  });

  it("turns an international name into its ASCII form", () => {
    expect(ok("bücher.example")).toBe("xn--bcher-kva.example");
    expect(ok("_dmarc.bücher.example")).toBe("_dmarc.xn--bcher-kva.example");
  });

  it("explains what is wrong with a name", () => {
    expect(ok("")).toMatch(/Type a domain name/);
    expect(ok("exa mple.com")).toMatch(/no spaces/);
    expect(ok("example..com")).toMatch(/no empty parts/);
    expect(ok("-bad.com")).toMatch(/letters, digits and hyphens/);
    expect(ok(`${"a".repeat(64)}.com`)).toMatch(/at most 63/);
    expect(ok(`${"a.".repeat(127)}com`)).toMatch(/at most 253/);
  });
});

describe("reverseName", () => {
  it("reverses IPv4 and IPv6 addresses for a PTR lookup", () => {
    expect(reverseName("8.8.8.8")).toBe("8.8.8.8.in-addr.arpa");
    expect(reverseName("192.0.2.10")).toBe("10.2.0.192.in-addr.arpa");
    expect(reverseName("2001:4860:4860::8888")).toBe(
      "8.8.8.8.0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.6.8.4.0.6.8.4.1.0.0.2.ip6.arpa",
    );
    expect(reverseName("[::1]")).toBe(`1${".0".repeat(31)}.ip6.arpa`);
  });

  it("says a name or a bad address is not an IP address", () => {
    for (const text of [
      "example.com",
      "256.1.1.1",
      "1.2.3",
      "1::2::3",
      "12345::",
      "1:2:3:4:5:6:7",
    ]) {
      expect(reverseName(text), text).toBeUndefined();
    }
  });
});
