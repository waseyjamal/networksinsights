// The second window of a tool, for a projector (ADR 0104). Import from "@ui/big-screen".

import { useEffect, useRef, useState } from "react";
import { channelName, hostScreen, joinScreen } from "../../../lib/runtime/second-screen";

const HASH = "#screen";
/** How often the first window looks whether the second is still there. */
const ASK_MS = 1500;

export interface SecondScreen<T> {
  /** True in the second window. It shows `shown` and nothing else of the tool. */
  isScreen: boolean;
  /** What the first window sends; null until it does. */
  shown: T | null;
  /** How many second windows are open. */
  windows: number;
  /** The browser did not open the window. */
  blocked: boolean;
  open: () => void;
}

/**
 * `state` is what the second window shows; leave out of it what only the first may know, such as an
 * answer. `ready` is false until the page knows its own state. `onKey` hears the keys pressed in the
 * second window. Raise `version` when the shape of the state changes.
 */
export function useSecondScreen<T>({
  tool,
  version,
  state,
  ready,
  onKey,
}: {
  tool: string;
  version: number;
  state: T;
  ready: boolean;
  onKey?: ((key: string) => void) | undefined;
}): SecondScreen<T> {
  const [isScreen, setIsScreen] = useState(false);
  const [shown, setShown] = useState<T | null>(null);
  const [windows, setWindows] = useState(0);
  const [blocked, setBlocked] = useState(false);
  const host = useRef<ReturnType<typeof hostScreen<T>> | null>(null);
  const keys = useRef(onKey);
  keys.current = onKey;

  useEffect(() => {
    const name = channelName(tool, version);
    if (window.location.hash !== HASH) {
      const made = hostScreen<T>(name, {
        key: (key) => keys.current?.(key),
        windows: (count) => setWindows(count),
      });
      host.current = made;
      return () => {
        host.current = null;
        made.close();
      };
    }
    setIsScreen(true);
    const link = joinScreen<T>(name, crypto.randomUUID(), setShown);
    const press = (event: KeyboardEvent) => {
      if (event.repeat || event.ctrlKey || event.metaKey || event.altKey) return;
      if (event.key.length === 1 && event.key !== " ") link.key(event.key);
    };
    const leave = () => link.leave();
    document.addEventListener("keydown", press);
    window.addEventListener("pagehide", leave);
    return () => {
      document.removeEventListener("keydown", press);
      window.removeEventListener("pagehide", leave);
      leave();
    };
  }, [tool, version]);

  useEffect(() => {
    if (ready) host.current?.show(state);
  }, [state, ready]);

  useEffect(() => {
    if (windows === 0) return;
    const timer = setInterval(() => host.current?.ask(), ASK_MS);
    return () => clearInterval(timer);
  }, [windows]);

  return {
    isScreen,
    shown,
    windows,
    blocked,
    open: () => {
      const made = window.open(
        `${window.location.pathname}${HASH}`,
        `ni-screen-${tool}`,
        "popup,width=1024,height=640",
      );
      setBlocked(made === null);
    },
  };
}
