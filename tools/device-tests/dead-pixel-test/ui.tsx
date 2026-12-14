import { Button } from "@ui";
import { type KeyboardEvent, useCallback, useEffect, useRef, useState } from "react";
import { COLOURS, screenLabel, step } from "./logic";

// The workspace of Dead Pixel Test: the six test colours, and a view that fills the screen with
// one of them. It asks the browser for full screen and, where that is refused or missing (as on
// an iPhone), still covers the whole window. A click, a tap or the right arrow goes to the next
// colour, the left arrow back, and Escape leaves; after the last colour the test ends. Nothing
// flashes or changes on its own, and the hint text fades so it hides no pixel.

const HINT_MS = 3000;

export default function ToolUi() {
  const [index, setIndex] = useState(0);
  const [running, setRunning] = useState(false);
  const [hint, setHint] = useState(false);
  const [fullScreen, setFullScreen] = useState<boolean | null>(null);
  const view = useRef<HTMLDivElement>(null);
  const opener = useRef<HTMLButtonElement | null>(null);

  const runningRef = useRef(running);
  runningRef.current = running;

  const close = useCallback(() => {
    setRunning(false);
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
  }, []);

  // Focus goes back to the button that opened the view once the view is gone, and again after
  // the browser leaves full screen, which can move focus on its own.
  const wasRunning = useRef(false);
  useEffect(() => {
    if (running) {
      wasRunning.current = true;
      return;
    }
    if (!wasRunning.current) return;
    wasRunning.current = false;
    opener.current?.focus();
  }, [running]);
  useEffect(() => {
    const restore = () => {
      if (!document.fullscreenElement && !runningRef.current) opener.current?.focus();
    };
    document.addEventListener("fullscreenchange", restore);
    return () => document.removeEventListener("fullscreenchange", restore);
  }, []);

  const open = (start: number, from: HTMLButtonElement) => {
    opener.current = from;
    setIndex(start);
    setRunning(true);
  };

  useEffect(() => {
    if (!running) return;
    const element = view.current;
    element?.focus();
    if (!element || typeof element.requestFullscreen !== "function") {
      setFullScreen(false);
      return;
    }
    element.requestFullscreen().then(
      () => setFullScreen(true),
      () => setFullScreen(false),
    );
    // Escape in full screen is the browser's own: it leaves full screen, so the test ends too.
    const left = () => {
      if (!document.fullscreenElement) close();
    };
    document.addEventListener("fullscreenchange", left);
    return () => document.removeEventListener("fullscreenchange", left);
  }, [running, close]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: the hint shows again for each new colour
  useEffect(() => {
    if (!running) return;
    setHint(true);
    const timer = window.setTimeout(() => setHint(false), HINT_MS);
    return () => window.clearTimeout(timer);
  }, [running, index]);

  const move = (dir: 1 | -1) => {
    const next = step(index, dir);
    if (next === null) close();
    else setIndex(next);
  };

  const keys = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "ArrowRight" || event.key === " " || event.key === "Enter") {
      event.preventDefault();
      move(1);
    } else if (event.key === "ArrowLeft") {
      event.preventDefault();
      move(-1);
    } else if (event.key === "Escape") {
      event.preventDefault();
      close();
    }
  };

  const colour = running ? COLOURS[index] : null;

  return (
    <>
      <div className="ni-workspace__actions">
        <Button variant="primary" onClick={(event) => open(0, event.currentTarget)}>
          Start test
        </Button>
      </div>
      <ul className="grid gap-3 sm:grid-cols-2" id="dead-pixel-test-colours">
        {COLOURS.map((entry, at) => (
          <li className="flex items-start gap-3" key={entry.hex}>
            <button
              type="button"
              className="h-10 w-14 shrink-0 rounded-md border border-border-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
              style={{ backgroundColor: entry.hex }}
              aria-label={`Test with ${entry.name.toLowerCase()} (${entry.hex})`}
              onClick={(event) => open(at, event.currentTarget)}
            />
            <span className="text-sm">
              <span className="font-semibold">{entry.name}</span> {entry.hex}. {entry.look}
            </span>
          </li>
        ))}
      </ul>
      {fullScreen === false && (
        <p className="text-sm text-fg-muted" id="dead-pixel-test-window">
          Your browser did not allow full screen, so the test fills the browser window. Hide the
          address bar or zoom out to see the rest of the screen.
        </p>
      )}
      {colour && (
        <div
          ref={view}
          id="dead-pixel-test-view"
          role="dialog"
          aria-modal="true"
          aria-label={screenLabel(index)}
          tabIndex={-1}
          data-colour={colour.name}
          className={`fixed inset-0 z-50 outline-none ${hint ? "cursor-default" : "cursor-none"}`}
          style={{ backgroundColor: colour.hex }}
          onClick={() => move(1)}
          onKeyDown={keys}
        >
          <p
            aria-hidden="true"
            className={`absolute bottom-6 left-1/2 -translate-x-1/2 rounded-md bg-inverse px-3 py-2 text-sm text-inverse-fg transition-opacity duration-500 ${
              hint ? "opacity-90" : "opacity-0"
            }`}
          >
            {colour.name}: click or → for the next colour, ← back, Esc to leave
          </p>
        </div>
      )}
    </>
  );
}
