import { describe, expect, it, vi } from "vitest";
import { lookUp } from "./lookup-fetch";

const URL_ = "https://api.crossref.org/works/10.1%2Fa";
const answer = (status: number, body: unknown = {}) =>
  vi.fn(async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;

describe("lookUp", () => {
  it("sends the address with no cookies and no referrer, and gives the answer", async () => {
    const fetchFn = answer(200, { ok: 1 });
    expect(await lookUp(URL_, { timeoutMs: 1000, fetchFn })).toEqual({ ok: 1 });
    expect(fetchFn).toHaveBeenCalledWith(
      URL_,
      expect.objectContaining({ credentials: "omit", referrerPolicy: "no-referrer" }),
    );
  });

  it("gives null for no such record, and throws for any other failure", async () => {
    expect(await lookUp(URL_, { timeoutMs: 1000, fetchFn: answer(404) })).toBeNull();
    await expect(lookUp(URL_, { timeoutMs: 1000, fetchFn: answer(503) })).rejects.toThrow("503");
  });

  it("asks only a listed service", async () => {
    const fetchFn = answer(200);
    for (const url of ["https://evil.example/works/1", "http://api.crossref.org/works/1"])
      await expect(lookUp(url, { timeoutMs: 1000, fetchFn })).rejects.toThrow("not listed");
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it("stops when it takes too long or the visitor moves on", async () => {
    const fetchFn = ((_url: string, init: RequestInit) =>
      new Promise((_resolve, reject) => {
        init.signal?.addEventListener("abort", () =>
          reject(new DOMException("aborted", "AbortError")),
        );
      })) as unknown as typeof fetch;
    await expect(lookUp(URL_, { timeoutMs: 5, fetchFn })).rejects.toThrow("aborted");
    const controller = new AbortController();
    const asked = lookUp(URL_, { timeoutMs: 10_000, fetchFn, signal: controller.signal });
    controller.abort();
    await expect(asked).rejects.toThrow("aborted");
  });
});
