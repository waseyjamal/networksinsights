// What the pages of Online Timer, Stopwatch and Alarm Clock share (ADR 0088). Import from "@ui".

import { useCallback, useEffect, useRef, useState } from "react";
import { createRinger, type Ring, type RingerState } from "../../../lib/runtime/ringer";

/**
 * The time now, read again every `everyMs` while `active`, and at once when the tab is seen again
 * (browsers slow the timers of a tab in the background). Null until the page has started, so the
 * static HTML never holds the time of the build.
 */
export function useNow(everyMs: number, active = true): [number | null, () => void] {
  const [now, setNow] = useState<number | null>(null);
  const read = useCallback(() => setNow(Date.now()), []);
  useEffect(() => {
    read();
    document.addEventListener("visibilitychange", read);
    const tick = active ? setInterval(read, everyMs) : undefined;
    return () => {
      document.removeEventListener("visibilitychange", read);
      clearInterval(tick);
    };
  }, [active, everyMs, read]);
  return [now, read];
}

/** How long a browser may take to start playing before the page says that it does not. */
const SOUND_START_MS = 1500;

/**
 * Plays rings at their moment, also while the tab is in the background. `set` takes every ring
 * wanted from now on; call it on each tick. The first click or key press on the page unlocks the
 * sound, as browsers ask. `sound` says whether the rings wanted can be heard: "blocked" when the
 * browser has not started playing for longer than it needs, "none" when it has no Web Audio.
 */
export function useRinger() {
  const [state, setState] = useState<RingerState>("locked");
  // Told after the click that unlocks the sound, never during it: drawing the page again halfway
  // through a click on a checkbox would put the old tick back and lose the click.
  const [ringer] = useState(() => createRinger((next) => setTimeout(() => setState(next))));
  useEffect(() => {
    const unlock = () => ringer.unlock();
    // Kept for as long as the page is open: a phone call or the system can suspend the sound again.
    document.addEventListener("click", unlock, { capture: true });
    document.addEventListener("keydown", unlock, { capture: true });
    return () => {
      document.removeEventListener("click", unlock, { capture: true });
      document.removeEventListener("keydown", unlock, { capture: true });
      ringer.close();
    };
  }, [ringer]);
  const [waiting, setWaiting] = useState(false);
  const [blocked, setBlocked] = useState(false);
  const set = useCallback(
    (rings: readonly Ring[]) => {
      ringer.set(rings);
      setWaiting(rings.length > 0 && ringer.state() === "locked");
    },
    [ringer],
  );
  useEffect(() => {
    if (!waiting) {
      setBlocked(false);
      return;
    }
    const timer = setTimeout(() => setBlocked(true), SOUND_START_MS);
    return () => clearTimeout(timer);
  }, [waiting]);
  const sound: "ok" | "blocked" | "none" =
    state === "unsupported" ? "none" : blocked ? "blocked" : "ok";
  return { sound, set };
}

export type ScreenState = "off" | "on" | "refused" | "unsupported";

/**
 * Keeps the screen on while `wanted`, on a page whose manifest is granted `screen-wake-lock`. The
 * browser drops the lock when the tab is hidden, so it is asked for again when the tab is back.
 */
export function useScreenOn(wanted: boolean): ScreenState {
  const [state, setState] = useState<ScreenState>("off");
  useEffect(() => {
    if (!wanted) return;
    if (!navigator.wakeLock) {
      setState("unsupported");
      return;
    }
    let lock: WakeLockSentinel | null = null;
    let ended = false;
    let asking = false;
    const ask = async () => {
      if (document.visibilityState !== "visible" || asking || (lock && !lock.released)) return;
      asking = true;
      try {
        const next = await navigator.wakeLock.request("screen");
        if (ended) {
          void next.release();
          return;
        }
        lock = next;
        setState("on");
        next.addEventListener("release", () => {
          if (!ended) setState("off");
        });
      } catch {
        // Refused: a low battery, or a page that is not allowed to.
        if (!ended) setState("refused");
      } finally {
        asking = false;
      }
    };
    void ask();
    document.addEventListener("visibilitychange", ask);
    return () => {
      ended = true;
      document.removeEventListener("visibilitychange", ask);
      void lock?.release();
      setState("off");
    };
  }, [wanted]);
  return state;
}

/**
 * Full screen for the element with this id. `supported` is false where a page cannot do it (Safari
 * on iPhone), so the tool leaves the button out.
 */
export function useFullScreen(id: string) {
  const [supported, setSupported] = useState(false);
  const [active, setActive] = useState(false);
  useEffect(() => {
    setSupported(document.fullscreenEnabled === true);
    const read = () => setActive(document.fullscreenElement?.id === id);
    document.addEventListener("fullscreenchange", read);
    return () => document.removeEventListener("fullscreenchange", read);
  }, [id]);
  const toggle = useCallback(() => {
    const change =
      document.fullscreenElement?.id === id
        ? document.exitFullscreen()
        : document.getElementById(id)?.requestFullscreen();
    change?.catch(() => {});
  }, [id]);
  return { supported, active, toggle };
}

/**
 * True when nothing that reads the tab's title could send it on. Umami sends the title with every
 * event, so a title that shows a visitor's time is allowed only where our filter, which puts the
 * page's own title back, is in place (ADR 0088). The scripts that set it have run once the page is
 * complete.
 */
function titleIsPrivate(): boolean {
  if (document.readyState !== "complete") return false;
  const filter = document
    .querySelector("script[data-before-send]")
    ?.getAttribute("data-before-send");
  const analytics = document.querySelector("script[data-website-id]");
  return !analytics || (!!filter && typeof Reflect.get(window, filter) === "function");
}

/** Shows `text` before the page's own title in the browser tab, or only the title when null. */
export function useTabTitle(text: string | null) {
  const own = useRef<string | null>(null);
  useEffect(() => {
    own.current ??= document.title;
    const title = own.current;
    const next = text !== null && titleIsPrivate() ? `${text} · ${title}` : title;
    if (document.title !== next) document.title = next;
  }, [text]);
  useEffect(
    () => () => {
      if (own.current !== null) document.title = own.current;
    },
    [],
  );
}
