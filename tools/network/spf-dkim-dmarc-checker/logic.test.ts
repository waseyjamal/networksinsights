import type { DnsAnswer, Lookup } from "@networksinsights/tool-sdk/dns";
import { describe, expect, it } from "vitest";
import {
  COMMON_SELECTORS,
  checkDkim,
  checkDmarc,
  checkSpf,
  counted,
  dkimFindings,
  LIMITS,
  mxText,
  parseSpf,
  parseTags,
  plan,
  readKey,
  rsaBits,
  runCheck,
  selectorsFrom,
  spfLines,
  TooManyQueries,
  worst,
} from "./logic";

// Public keys made for these tests with node:crypto generateKeyPairSync; no private key was kept.
const KEYS = {
  rsa2048:
    "MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAtxQ0GoCD22VRH7Q3hItEPMQ3axqGLQsZ3LWFPICC5oDhqNwGZYkgPyE5C8CDQLdiIrJXB8qiq3Or1DZrbsFckCCSSPV+tMWFZhP3s/lsLXTNVuu8pj+wOT5J56CkwOvlD0Ate3ayMT6FW/ZVramgHVwWCc/Mrf3a4kyzAn+yCh1WhU1VX2gqS/iEUZ9sGYxZubEcCmiJ668HwZ21A8vRLGp3x/RrdhvabW6A86/8XsdtyAchorrCa3Smt4IC9k0DDFZpJddqyY+ntyxGigkNIrHUcyF+fXXELAliLgdtYGR/EpBwXzSYEK8wTrxcGFdSAGxZjCMgJ7NP2VPCF/ViAQIDAQAB",
  rsa3072:
    "MIIBojANBgkqhkiG9w0BAQEFAAOCAY8AMIIBigKCAYEAmZLaaaox6d926//vse8oTP1Zp3ngLvfieX7p46WBIxJ2UKkiRjx+nknS+ns8V2KnJX8xAzFP/ZfKuYIK0EN01HQOlespeF1C/qMNYCAE6dNJibAK6ES2867zZBqDvTxswUTZENBX38YjxiC1HgfnDrTjvQVfCFDbxQKmxcI/JFEpUNc9U9xLbT2ZOQZ3NJfGM1jslZR3n9VKL4jp4+oJOcNQ+76xWQYpnD/0IWHAQa4gPdQR/zWzYM60hDDxFU3djA8WWosPodjBU1QBEWcu+uAPTeJyJZgh57Fy0czQNUNMUO7ZAouw8043XP4Z7OmcczM3h4PztTs2XysbUD1b3uCEJArke8rOdoNvOfcyfHaipidSG8tJeal1iW+iqJYQI18xFcmr8y3gCwJJzWdxB7HdBj5w5algSkZEK3igc3zpzuFhRRwdxIQCeOAWpxrDm4ECGEbxaV5vzkylTD6CazZliSmS9F7Ws2/B2X1OYKTRQA5RSKQG7qDuXHRP5iF/AgMBAAE=",
  rsa1024pkcs1:
    "MIGJAoGBAL4h2lxXhyMqFBKV4OaFWZZV1aOiCSSJJXP9j1zrx93TF6Ub+//5jf09QaP51BJjeB0l1Ky+UW5MjtJSeSb+BCDh9q4CejjXZ1JvX042bX7EU1h0t8cwcup0iHtYxy9h5ZNID3ehQQY7wIu5cbQm30+lYhcaGi2BD7JgDGaqKRg5AgMBAAE=",
  rsa512:
    "MFwwDQYJKoZIhvcNAQEBBQADSwAwSAJBAKN0fTFRzaTIq6y7JR+uSYQMujyLSx+EXI1KClZ+iuQ3Z9KY3ZVF0JWBjuXPxpJXZKtyFJFpwr8TKhNvgJA7DEkCAwEAAQ==",
};

/** A pretend DNS: TXT and MX records by name; anything else is an empty answer, or NXDOMAIN. */
function fakeDns(
  txt: Record<string, string[]>,
  options: { mx?: Record<string, string[]>; missing?: string[] } = {},
) {
  const asked: string[] = [];
  const lookup: Lookup = async (name, type) => {
    asked.push(`${type} ${name}`);
    if (options.missing?.includes(name)) return { status: 3, authenticated: false, records: [] };
    const values = (type === "MX" ? options.mx?.[name] : txt[name]) ?? [];
    const code = type === "MX" ? 15 : 16;
    const answer: DnsAnswer = {
      status: 0,
      authenticated: false,
      records: values.map((data) => ({ name, type: code, ttl: 300, data })),
    };
    return answer;
  };
  return { lookup, asked };
}

const texts = (findings: { text: string }[]) => findings.map((finding) => finding.text).join("\n");

describe("parseSpf", () => {
  it("reads qualifiers, mechanisms, values and modifiers", () => {
    expect(
      parseSpf(
        "v=spf1 ip4:192.0.2.0/24 -include:_spf.example.com mx/24 ~all redirect=x.example",
      ).map((term) => [term.kind, term.qualifier, term.name, term.value]),
    ).toEqual([
      ["mechanism", "+", "ip4", "192.0.2.0/24"],
      ["mechanism", "-", "include", "_spf.example.com"],
      ["mechanism", "+", "mx", "/24"],
      ["mechanism", "~", "all", ""],
      ["modifier", "+", "redirect", "x.example"],
    ]);
    expect(parseSpf("v=spf1 inclde:typo.example")[0]?.kind).toBe("unknown");
  });
});

describe("checkSpf", () => {
  it("follows includes and counts the lookups as receivers do", async () => {
    const { lookup } = fakeDns({
      "example.com": ["v=spf1 include:_spf.example.com mx a ~all", "google-site-verification=x"],
      "_spf.example.com": ["v=spf1 include:mail.vendor.example ip4:192.0.2.1 -all"],
      "mail.vendor.example": ["v=spf1 ip6:2001:db8::/32 -all"],
    });
    const report = await checkSpf("example.com", lookup);
    expect(report.records).toEqual(["v=spf1 include:_spf.example.com mx a ~all"]);
    expect(report.lookups).toBe(4);
    expect(report.all).toBe("~");
    expect(worst(report.findings)).toBe("pass");
    expect(texts(report.findings)).toContain("4 of the 10 DNS lookups SPF allows.");
    const tree = report.tree && spfLines(report.tree);
    expect(tree?.map((line) => `${line.depth} ${line.node.domain} ${line.node.lookups}`)).toEqual([
      "0 example.com 3",
      "1 _spf.example.com 1",
      "2 mail.vendor.example 0",
    ]);
  });

  it("fails past ten lookups, and stops following", async () => {
    const txt: Record<string, string[]> = {
      "example.com": [
        `v=spf1 ${Array.from({ length: 6 }, (_, i) => `include:i${i}.example`).join(" ")} -all`,
      ],
    };
    for (let i = 0; i < 6; i += 1) txt[`i${i}.example`] = ["v=spf1 a mx -all"];
    const { lookup, asked } = fakeDns(txt);
    const report = await checkSpf("example.com", lookup);
    expect(report.lookups).toBeGreaterThan(LIMITS.spfLookups);
    expect(worst(report.findings)).toBe("fail");
    expect(texts(report.findings)).toMatch(/More than 10 DNS lookups/);
    expect(asked.length).toBeLessThan(7);
  });

  it("says when there is no record, two records, or a domain that does not exist", async () => {
    expect(texts((await checkSpf("example.com", fakeDns({}).lookup)).findings)).toMatch(
      /^No SPF record\./,
    );
    const two = await checkSpf(
      "example.com",
      fakeDns({ "example.com": ["v=spf1 -all", "v=spf1 mx -all"] }).lookup,
    );
    expect(texts(two.findings)).toMatch(/2 SPF records\. A domain may have only one/);
    const gone = await checkSpf("nope.example", fakeDns({}, { missing: ["nope.example"] }).lookup);
    expect(texts(gone.findings)).toBe("This domain does not exist in DNS.");
  });

  it("flags +all, ?all, a missing all, ptr, unknown terms and includes with no record", async () => {
    const check = async (record: string, more: Record<string, string[]> = {}) =>
      texts(
        (await checkSpf("example.com", fakeDns({ "example.com": [record], ...more }).lookup))
          .findings,
      );
    expect(await check("v=spf1 +all")).toMatch(/every server in the world/);
    expect(await check("v=spf1 mx ?all")).toMatch(/neutral/);
    expect(await check("v=spf1 mx")).toMatch(/No all at the end/);
    expect(await check("v=spf1 ptr -all")).toMatch(/Uses ptr/);
    expect(await check("v=spf1 inclde:x.example -all")).toMatch(/Unknown term inclde:x.example/);
    expect(await check("v=spf1 include:gone.example -all")).toMatch(
      /An include finds no SPF record/,
    );
  });

  it("follows a redirect when there is no all, and takes its all", async () => {
    const { lookup } = fakeDns({
      "example.com": ["v=spf1 redirect=_spf.example.net"],
      "_spf.example.net": ["v=spf1 ip4:192.0.2.0/24 -all"],
    });
    const report = await checkSpf("example.com", lookup);
    expect(report.all).toBe("-");
    expect(report.lookups).toBe(1);
    expect(report.tree?.children[0]?.via).toBe("redirect");
  });

  it("does not loop on a record that includes itself", async () => {
    const { lookup, asked } = fakeDns({ "example.com": ["v=spf1 include:example.com -all"] });
    const report = await checkSpf("example.com", lookup);
    expect(asked).toEqual(["TXT example.com"]);
    expect(report.tree?.children[0]?.problem).toMatch(/a loop/);
  });
});

describe("checkDmarc", () => {
  const dmarc = (record: string) =>
    checkDmarc("example.com", fakeDns({ "_dmarc.example.com": [record] }).lookup);

  it("reads the policy, the reports and alignment", async () => {
    const report = await dmarc(
      "v=DMARC1; p=reject; sp=quarantine; rua=mailto:dmarc@example.com; adkim=s",
    );
    expect(report.tags).toMatchObject({ p: "reject", sp: "quarantine" });
    expect(worst(report.findings)).toBe("pass");
    expect(texts(report.findings)).toContain("Aggregate reports go to dmarc@example.com.");
    expect(texts(report.findings)).toContain("DKIM alignment is strict");
  });

  it("warns on p=none, a partial pct and no reports", async () => {
    expect(worst((await dmarc("v=DMARC1; p=none")).findings)).toBe("warn");
    expect(
      texts((await dmarc("v=DMARC1; p=quarantine; pct=25; rua=mailto:a@b.c")).findings),
    ).toMatch(/applies to 25%/);
    expect(texts((await dmarc("v=DMARC1; p=reject")).findings)).toMatch(/No rua= address/);
  });

  it("fails with no record, two records, or no valid policy", async () => {
    expect(texts((await checkDmarc("example.com", fakeDns({}).lookup)).findings)).toMatch(
      /^No DMARC record at _dmarc.example.com/,
    );
    const two = await checkDmarc(
      "example.com",
      fakeDns({ "_dmarc.example.com": ["v=DMARC1; p=none", "v=DMARC1; p=reject"] }).lookup,
    );
    expect(texts(two.findings)).toMatch(/2 DMARC records/);
    expect(texts((await dmarc("v=DMARC1; p=block")).findings)).toMatch(/Unknown policy p=block/);
    expect(texts((await dmarc("v=DMARC1; rua=mailto:a@b.c")).findings)).toMatch(/No p= tag/);
    expect(texts((await dmarc("v=DMARC1; p=reject; pct=150")).findings)).toMatch(/pct=150 is not/);
  });

  it("reads tags, keeping the first of a repeated one", () => {
    expect(parseTags("v=DMARC1; p=none ;p=reject; rua = mailto:x@y.z;")).toEqual({
      v: "DMARC1",
      p: "none",
      rua: "mailto:x@y.z",
    });
  });
});

describe("DKIM keys", () => {
  it("reads the size of an RSA key, in either DER form", () => {
    expect(rsaBits(KEYS.rsa2048)).toBe(2048);
    expect(rsaBits(KEYS.rsa3072)).toBe(3072);
    expect(rsaBits(KEYS.rsa1024pkcs1)).toBe(1024);
    expect(rsaBits(KEYS.rsa512)).toBe(512);
    expect(rsaBits("not base64!")).toBeUndefined();
    expect(rsaBits("AAAA")).toBeUndefined();
  });

  it("judges the key, and says when it is revoked or in testing", () => {
    const key = (record: string) => readKey("s1", "s1._domainkey.example.com", record);
    expect(key(`v=DKIM1; k=rsa; p=${KEYS.rsa2048}`)).toMatchObject({
      key: "RSA 2048-bit",
      bits: 2048,
    });
    expect(worst(key(`v=DKIM1; p=${KEYS.rsa1024pkcs1}`).findings)).toBe("warn");
    expect(worst(key(`p=${KEYS.rsa512}`).findings)).toBe("fail");
    expect(key("v=DKIM1; k=rsa; p=")).toMatchObject({ key: "Revoked", revoked: true });
    expect(key(`v=DKIM1; k=ed25519; p=${"A".repeat(43)}=`).key).toBe("Ed25519");
    expect(key(`v=DKIM1; t=y; p=${KEYS.rsa2048}`).testing).toBe(true);
    expect(worst(key("v=DKIM1; p=bm90IGEga2V5").findings)).toBe("fail");
  });

  it("finds keys at the selectors, and says plainly when the common ones have none", async () => {
    const { lookup } = fakeDns({
      "google._domainkey.example.com": [`v=DKIM1; k=rsa; p=${KEYS.rsa2048}`],
    });
    const found = await checkDkim("example.com", COMMON_SELECTORS, false, lookup);
    expect(found.keys.map((key) => key.selector)).toEqual(["google"]);
    expect(found.missing).toHaveLength(COMMON_SELECTORS.length - 1);
    expect(found.findings).toEqual([]);
    const none = await checkDkim("example.com", COMMON_SELECTORS, false, fakeDns({}).lookup);
    expect(none.findings[0]).toMatchObject({ level: "info" });
    expect(none.findings[0]?.text).toMatch(/does not mean DKIM is off/);
    const typed = await checkDkim("example.com", ["mail"], true, fakeDns({}).lookup);
    expect(typed.findings[0]).toMatchObject({ level: "fail" });
  });

  it("checks typed selectors", () => {
    expect(selectorsFrom("")).toEqual({ selectors: [...COMMON_SELECTORS] });
    expect(selectorsFrom(" Google, s1 s1;k2 ")).toEqual({ selectors: ["google", "s1", "k2"] });
    expect(selectorsFrom("a b c d e f").problem).toBe("Type at most 5 selectors.");
    expect(selectorsFrom("s1._domainkey!").problem).toMatch(/is not a selector/);
  });
});

describe("the whole check", () => {
  const zone = {
    "example.com": ["v=spf1 include:_spf.example.com -all"],
    "_spf.example.com": ["v=spf1 ip4:192.0.2.0/24 -all"],
    "_dmarc.example.com": ["v=DMARC1; p=reject; rua=mailto:d@example.com"],
    "s1._domainkey.example.com": [`p=${KEYS.rsa2048}`],
  };

  it("asks for MX, DMARC, the selectors and SPF, and stays within its questions", async () => {
    const planned = plan({ domain: "Example.com", selectors: "s1", resolver: "cloudflare" });
    if (!planned.ok) throw new Error(planned.problem);
    const { lookup, asked } = fakeDns(zone, { mx: { "example.com": ["10 mx.example.com."] } });
    const report = await runCheck(planned, lookup);
    expect(asked).toEqual([
      "MX example.com",
      "TXT _dmarc.example.com",
      "TXT s1._domainkey.example.com",
      "TXT example.com",
      "TXT _spf.example.com",
    ]);
    expect(report.queries).toBe(5);
    expect(mxText(report.mx)).toBe("10 mx.example.com");
    expect(
      [report.spf.findings, report.dmarc.findings, dkimFindings(report.dkim)].map(worst),
    ).toEqual(["pass", "pass", "pass"]);
  });

  it("asks at most its limit of questions, even when every common selector is tried", async () => {
    const planned = plan({ domain: "example.com", selectors: "", resolver: "google" });
    if (!planned.ok) throw new Error(planned.problem);
    const report = await runCheck(planned, fakeDns(zone).lookup);
    expect(report.queries).toBeLessThanOrEqual(LIMITS.maxQueries);
    expect(report.dkim.typed).toBe(false);
  });

  it("refuses the question after the limit", async () => {
    const { lookup } = counted(fakeDns({}).lookup);
    for (let i = 0; i < LIMITS.maxQueries; i += 1) await lookup("example.com", "TXT");
    await expect(lookup("example.com", "TXT")).rejects.toBeInstanceOf(TooManyQueries);
  });

  it("words the mail servers, a null MX and a missing domain", () => {
    expect(mxText({ hosts: ["0 "], nullMx: true, status: 0 })).toMatch(/receives no mail/);
    expect(mxText({ hosts: [], nullMx: false, status: 0 })).toMatch(/^No MX records/);
    expect(mxText({ hosts: [], nullMx: false, status: 3 })).toBe(
      "This name does not exist in DNS.",
    );
  });

  it("refuses a bad domain or selector before asking anything", () => {
    expect(plan({ domain: "", selectors: "", resolver: "cloudflare" })).toMatchObject({
      ok: false,
    });
    expect(
      plan({ domain: "example.com", selectors: "bad!", resolver: "cloudflare" }),
    ).toMatchObject({ ok: false });
  });
});
