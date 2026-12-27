// The one fetch of a public record by its number, for Citation Generator's ui.tsx through @ui (ADR 0093).
// The address is written by the tool's pure logic and holds only the number typed. Like dns-fetch.ts it
// sends no cookies and no referrer, and gives up after `timeoutMs`; it refuses any service that is not
// listed in CONNECT_SERVICES, which is what the page names.

// Never from the SDK's root, which would put Zod into every tool page.
import { CONNECT_SERVICES } from "@networksinsights/tool-sdk/services";

export interface LookUpOptions {
  /** Aborts a question the visitor replaced or left. */
  signal?: AbortSignal | undefined;
  timeoutMs: number;
  fetchFn?: typeof fetch;
}

/** The JSON at `url`, or null when the service has no such record. Throws on any other failure. */
export async function lookUp(
  url: string,
  { signal, timeoutMs, fetchFn = fetch }: LookUpOptions,
): Promise<unknown> {
  if (!Object.hasOwn(CONNECT_SERVICES, new URL(url).origin))
    throw new Error("This service is not listed.");
  const controller = new AbortController();
  const stop = () => controller.abort();
  const timer = setTimeout(stop, timeoutMs);
  signal?.addEventListener("abort", stop, { once: true });
  try {
    const response = await fetchFn(url, {
      headers: { accept: "application/json" },
      credentials: "omit",
      referrerPolicy: "no-referrer",
      signal: controller.signal,
    });
    if (response.status === 404) return null;
    if (!response.ok) throw new Error(`The service answered ${response.status}.`);
    return await response.json();
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", stop);
  }
}
