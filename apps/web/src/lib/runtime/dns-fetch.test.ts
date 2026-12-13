import { describe, expect, it } from "vitest";
import { askDns } from "./dns-fetch";

describe("askDns", () => {
  const answer = {
    Status: 0,
    AD: false,
    Answer: [{ name: "example.com.", type: 1, TTL: 60, data: "192.0.2.1" }],
  };

  it("sends only the name and type, with no cookies or referrer, and reads the answer", async () => {
    let seen: { url: string; init: RequestInit | undefined } | undefined;
    const fetchFn = (async (url: string, init?: RequestInit) => {
      seen = { url, init };
      return new Response(JSON.stringify(answer));
    }) as typeof fetch;
    const result = await askDns("google", "example.com", "A", { timeoutMs: 1000, fetchFn });
    expect(result.records[0]?.data).toBe("192.0.2.1");
    expect(seen?.url).toBe("https://dns.google/resolve?name=example.com&type=A");
    expect(seen?.init).toMatchObject({
      headers: { accept: "application/dns-json" },
      credentials: "omit",
      referrerPolicy: "no-referrer",
    });
  });

  it("fails on an error status, and aborts after the timeout", async () => {
    const refused = (async () => new Response("no", { status: 503 })) as typeof fetch;
    await expect(
      askDns("cloudflare", "example.com", "A", { timeoutMs: 1000, fetchFn: refused }),
    ).rejects.toThrow(/answered 503/);
    const silent = ((_url: string, init?: RequestInit) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () =>
          reject(new DOMException("timed out", "AbortError")),
        );
      })) as typeof fetch;
    await expect(
      askDns("cloudflare", "example.com", "A", { timeoutMs: 20, fetchFn: silent }),
    ).rejects.toMatchObject({ name: "AbortError" });
  });
});
