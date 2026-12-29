import { createHash } from "node:crypto";
import {
  DOWNLOAD_MESSAGES,
  modelDownload,
  STALL_SECONDS,
} from "@networksinsights/tool-sdk/model-download";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const FAILED = "The model could not be loaded.";
const file = (url: string, text: string) => {
  const bytes = new TextEncoder().encode(text);
  return {
    url,
    bytes: bytes.length,
    sha256: createHash("sha256").update(bytes).digest("hex"),
    text,
  };
};
const ONE = file("/models/one", "the first part");
const TWO = file("/models/two", "the second part");

/** What each address answers: text, a status, a lost connection, or a start and then silence. */
let site: Record<string, string | 404 | "lost" | { start: string }>;
let asked: string[];

beforeEach(() => {
  asked = [];
  site = { [ONE.url]: ONE.text, [TWO.url]: TWO.text };
  vi.stubGlobal("fetch", async (url: string, { signal }: { signal: AbortSignal }) => {
    asked.push(url);
    const answer = site[url];
    if (answer === "lost") throw new TypeError("Failed to fetch");
    if (answer === 404) return new Response("", { status: 404 });
    const text = typeof answer === "object" ? answer.start : answer;
    return new Response(
      new ReadableStream({
        start(controller) {
          controller.enqueue(new TextEncoder().encode(text));
          if (typeof answer === "object")
            signal.addEventListener("abort", () =>
              controller.error(new DOMException("", "AbortError")),
            );
          else controller.close();
        },
      }),
    );
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const read = (bytes: Uint8Array) => new TextDecoder().decode(bytes);

describe("modelDownload", () => {
  it("gives a checked file and reports its bytes", async () => {
    const heard: number[] = [];
    const bytes = await modelDownload(FAILED).get(ONE, (count) => heard.push(count));
    expect(read(bytes)).toBe(ONE.text);
    expect(heard).toEqual([ONE.bytes]);
  });

  it("gives up after a silence, and keeps the files that arrived for the next try", async () => {
    vi.useFakeTimers();
    const download = modelDownload(FAILED);
    await download.get(ONE, () => {});
    site[TWO.url] = { start: "the" };
    const second = expect(download.get(TWO, () => {})).rejects.toThrow(DOWNLOAD_MESSAGES.stalled);
    await vi.advanceTimersByTimeAsync((STALL_SECONDS - 1) * 1000);
    await vi.advanceTimersByTimeAsync(1000);
    await second;

    site[TWO.url] = TWO.text;
    asked = [];
    const heard: number[] = [];
    await download.get(ONE, (count) => heard.push(count));
    expect(read(await download.get(TWO, (count) => heard.push(count)))).toBe(TWO.text);
    expect(asked).toEqual([TWO.url]);
    expect(heard).toEqual([ONE.bytes, TWO.bytes]);
    download.clear();
    await download.get(ONE, () => {});
    expect(asked).toEqual([TWO.url, ONE.url]);
  });

  it("says so when the connection is lost", async () => {
    site[ONE.url] = "lost";
    await expect(modelDownload(FAILED).get(ONE, () => {})).rejects.toThrow(DOWNLOAD_MESSAGES.lost);
  });

  it("refuses a wrong, short, long or missing file, and then keeps nothing", async () => {
    for (const answer of ["the first pXrt", "the first", `${ONE.text}!`, 404] as const) {
      const download = modelDownload(FAILED);
      await download.get(TWO, () => {});
      site[ONE.url] = answer;
      await expect(download.get(ONE, () => {})).rejects.toThrow(FAILED);
      asked = [];
      await download.get(TWO, () => {});
      expect(asked).toEqual([TWO.url]);
    }
  });

  it("stops when the job is cancelled, with the cancel and not a message", async () => {
    site[ONE.url] = { start: "the" };
    const job = new AbortController();
    const running = expect(modelDownload(FAILED).get(ONE, () => {}, job.signal)).rejects.toThrow(
      /abort/i,
    );
    job.abort();
    await running;
  });

  it("keeps nothing of a download the visitor cancelled", async () => {
    const download = modelDownload(FAILED);
    const job = new AbortController();
    await download.get(ONE, () => {}, job.signal);
    site[TWO.url] = { start: "the" };
    const running = expect(download.get(TWO, () => {}, job.signal)).rejects.toThrow(/abort/i);
    job.abort();
    await running;
    asked = [];
    await download.get(ONE, () => {});
    expect(asked).toEqual([ONE.url]);
  });
});
