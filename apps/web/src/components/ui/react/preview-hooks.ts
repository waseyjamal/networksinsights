import { useEffect, useRef, useState } from "react";
import { createLatest, type Latest } from "../../../lib/runtime/latest";

// Hooks for a preview that a tool's worker makes while the visitor types (ADR 0092).

export interface PreviewState<Output> {
  /** The newest answer; it stays while the next one is made. Null when there is nothing to show. */
  result: Output | null;
  error: unknown;
}

/**
 * Runs a job after each change of `deps`, once the visitor rests for `delay` milliseconds, and gives
 * the newest answer. An `input` of null shows nothing. Jobs are never cancelled (see latest.ts).
 */
export function usePreview<Input, Output>(
  run: (input: Input) => Promise<Output>,
  input: Input | null,
  deps: readonly unknown[],
  delay = 250,
): PreviewState<Output> {
  const [state, setState] = useState<PreviewState<Output>>({ result: null, error: null });
  const latest = useRef<Latest<Input> | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the caller names what the input is made of
  useEffect(() => {
    latest.current ??= createLatest<Input, Output>(
      run,
      (result) => setState({ result, error: null }),
      (error) => setState({ result: null, error }),
    );
    const { current } = latest;
    if (input === null) {
      current.forget();
      setState({ result: null, error: null });
      return;
    }
    const timer = setTimeout(() => current.ask(input), delay);
    return () => clearTimeout(timer);
  }, [input === null, ...deps]);
  useEffect(() => () => latest.current?.forget(), []);
  return state;
}

/** An address for a picture in memory, given back when the picture changes or goes. */
export function useObjectUrl(picture: Blob | null | undefined): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!picture) {
      setUrl(null);
      return;
    }
    const made = URL.createObjectURL(picture);
    setUrl(made);
    return () => URL.revokeObjectURL(made);
  }, [picture]);
  return url;
}
