// How a worker fetches the files of an AI model (ADR 0103): each one read with progress and checked by
// its size and SHA-256 (model-files.ts) before use. A download in which nothing arrives for a while is
// stopped with a clear message instead of waiting without end, and a second try starts with the files
// that had already arrived. For `worker.ts` only; it is the one place a model is fetched from.

import { type ModelFile, matches, toHex } from "./model-files";
import { type AbortSignalLike, ToolError } from "./worker";

// The SDK is compiled against the ES library only; the few web APIs used here are described here.
interface Answer {
  ok: boolean;
  body: {
    getReader(): { read(): Promise<{ done: boolean; value?: Uint8Array | undefined }> };
  } | null;
}
declare const fetch: (url: string, init: { signal: AbortSignalLike }) => Promise<Answer>;
declare const AbortController: new () => { signal: AbortSignalLike; abort(): void };
declare const crypto: {
  subtle: { digest(name: string, bytes: Uint8Array): Promise<ArrayBuffer> };
};
declare const setInterval: (callback: () => void, ms: number) => unknown;
declare const clearInterval: (timer: unknown) => void;

/** A download is given up when nothing arrives for this many seconds. */
export const STALL_SECONDS = 30;

const KEPT =
  "Check your connection, then press the button again. Files that had already arrived are kept until you leave this page.";
export const DOWNLOAD_MESSAGES = {
  stalled: `The download of the model stopped: nothing arrived for ${STALL_SECONDS} seconds. ${KEPT}`,
  lost: `The download of the model stopped: the connection was lost. ${KEPT}`,
} as const;

export interface ModelDownload {
  /** One file, whole and checked. `onBytes` hears of every piece, and at once of a file kept before. */
  get(
    file: ModelFile,
    onBytes: (count: number) => void,
    signal?: AbortSignalLike,
  ): Promise<Uint8Array>;
  /** Forgets the files. Call it when the model has started, so they are not held twice. */
  clear(): void;
}

/** `failed` is the tool's own message for a file that is missing or does not match its checksum. */
export function modelDownload(failed: string): ModelDownload {
  const kept = new Map<string, Uint8Array>();

  /** A visitor who cancelled keeps nothing, as every tool says. */
  const stopIfCancelled = (signal: AbortSignalLike | undefined) => {
    if (signal?.aborted) kept.clear();
    signal?.throwIfAborted();
  };

  const get: ModelDownload["get"] = async (file, onBytes, signal) => {
    stopIfCancelled(signal);
    const held = kept.get(file.sha256);
    if (held) {
      onBytes(held.length);
      return held;
    }
    const stop = new AbortController();
    signal?.addEventListener("abort", () => stop.abort());
    // Seconds are counted by ticks, not read from the clock: a phone that froze this tab for a minute
    // stops the ticks too, and a download is not given up for that.
    let quiet = 0;
    const timer = setInterval(() => {
      quiet++;
      if (quiet >= STALL_SECONDS) stop.abort();
    }, 1000);
    try {
      const answer = await fetch(file.url, { signal: stop.signal });
      if (!answer.ok || !answer.body) throw new ToolError(failed);
      const reader = answer.body.getReader();
      const bytes = new Uint8Array(file.bytes);
      let at = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value) continue;
        quiet = 0;
        if (at + value.length > bytes.length) throw new ToolError(failed);
        bytes.set(value, at);
        at += value.length;
        onBytes(value.length);
      }
      if (!matches(file, at, toHex(await crypto.subtle.digest("SHA-256", bytes))))
        throw new ToolError(failed);
      kept.set(file.sha256, bytes);
      return bytes;
    } catch (caught) {
      stop.abort();
      if (caught instanceof ToolError) {
        // A file that is not what it should be: nothing of this download is trusted (ADR 0068).
        kept.clear();
        throw caught;
      }
      stopIfCancelled(signal);
      throw new ToolError(
        quiet >= STALL_SECONDS ? DOWNLOAD_MESSAGES.stalled : DOWNLOAD_MESSAGES.lost,
      );
    } finally {
      clearInterval(timer);
    }
  };

  return { get, clear: () => kept.clear() };
}
