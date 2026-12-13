// The one fetch of DNS over HTTPS, for a DNS tool's ui.tsx through @ui (ADR 0082). Kept apart from
// @networksinsights/tool-sdk/dns, which a tool's pure logic.ts imports. It sends only the name and the type, with no cookies and no
// referrer, to one of the two services in RESOLVERS, and gives up after `timeoutMs`.

import {
  type DnsAnswer,
  DOH_ACCEPT,
  dohUrl,
  type RecordType,
  type ResolverId,
  readAnswer,
} from "@networksinsights/tool-sdk/dns";

export interface AskOptions {
  /** Aborts every question of a lookup the visitor replaced or left. */
  signal?: AbortSignal | undefined;
  timeoutMs: number;
  fetchFn?: typeof fetch;
}

/** Asks `resolver` for `type` records of `name`. Throws an AbortError on timeout or abort. */
export async function askDns(
  resolver: ResolverId,
  name: string,
  type: RecordType,
  { signal, timeoutMs, fetchFn = fetch }: AskOptions,
): Promise<DnsAnswer> {
  const controller = new AbortController();
  const stop = () => controller.abort();
  const timer = setTimeout(stop, timeoutMs);
  signal?.addEventListener("abort", stop, { once: true });
  try {
    const response = await fetchFn(dohUrl(resolver, name, type), {
      headers: { accept: DOH_ACCEPT },
      credentials: "omit",
      referrerPolicy: "no-referrer",
      signal: controller.signal,
    });
    if (!response.ok) throw new Error(`The DNS service answered ${response.status}.`);
    return readAnswer(await response.json());
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", stop);
  }
}
