import { Alert, Badge, Button, Checkbox, Textarea } from "@ui";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  type Entry,
  EXAMPLE_ENTRIES,
  easeOut,
  entriesText,
  landingRotation,
  MAX_DRAWN,
  parseEntries,
  pickIndex,
  readFragment,
  type Slice,
  SPIN_MS,
  shareFragment,
  shuffled,
  sliceAt,
  sliceLabel,
  slicesOf,
  withoutEntry,
} from "./logic";

// The workspace of Wheel Spinner: the wheel with its pointer and Spin button, the winner, then the
// entries and the options. The winner is drawn from crypto.getRandomValues before the wheel moves;
// the animation only shows it. A visitor who asks for less motion gets the result at once. Nothing
// is stored: a shared wheel travels in the link's #fragment, which browsers never send to a server.

/** The category hues of the design system, used in turn for the slices (tokens.css). */
const HUES = [
  "--cat-pdf",
  "--cat-generators",
  "--cat-developer",
  "--cat-converters",
  "--cat-text",
  "--cat-video-audio",
  "--cat-image",
  "--cat-date-time",
  "--cat-color-design",
  "--cat-calculators",
  "--cat-network",
  "--cat-web-seo",
] as const;

const RADIUS = 100;

const next32 = () => crypto.getRandomValues(new Uint32Array(1))[0] ?? 0;

/** A point on the wheel's rim, clockwise from the top. */
function rim(degrees: number, radius = RADIUS): [number, number] {
  const radians = (degrees * Math.PI) / 180;
  return [radius * Math.sin(radians), -radius * Math.cos(radians)];
}

function slicePath(slice: Pick<Slice, "start" | "end">): string {
  if (slice.end - slice.start >= 359.999) {
    return `M 0 ${-RADIUS} A ${RADIUS} ${RADIUS} 0 1 1 0 ${RADIUS} A ${RADIUS} ${RADIUS} 0 1 1 0 ${-RADIUS} Z`;
  }
  const [x1, y1] = rim(slice.start);
  const [x2, y2] = rim(slice.end);
  const large = slice.end - slice.start > 180 ? 1 : 0;
  return `M 0 0 L ${x1} ${y1} A ${RADIUS} ${RADIUS} 0 ${large} 1 ${x2} ${y2} Z`;
}

function prefersLessMotion(): boolean {
  return window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
}

export default function ToolUi() {
  const [text, setText] = useState(EXAMPLE_ENTRIES);
  const [rotation, setRotation] = useState(0);
  const [spinning, setSpinning] = useState(false);
  const [winner, setWinner] = useState<{ label: string; index: number } | null>(null);
  const [history, setHistory] = useState<{ id: number; label: string }[]>([]);
  const [removeWinners, setRemoveWinners] = useState(false);
  const [tick, setTick] = useState(false);
  const [linkMessage, setLinkMessage] = useState("");
  const wheel = useRef<SVGGElement>(null);
  const frame = useRef(0);
  const audio = useRef<AudioContext | null>(null);

  const { entries, notes } = useMemo(() => parseEntries(text), [text]);
  const drawn = entries.length <= MAX_DRAWN;
  const slices = useMemo(
    () =>
      slicesOf(
        drawn ? entries : Array.from({ length: 12 }, (_, i) => ({ label: String(i), weight: 1 })),
      ),
    [entries, drawn],
  );

  // A wheel shared by link opens with its entries.
  useEffect(() => {
    const shared = readFragment(window.location.hash);
    if (shared !== null && shared.trim() !== "") setText(shared);
  }, []);

  useEffect(() => () => cancelAnimationFrame(frame.current), []);

  const click = useCallback(() => {
    const context = audio.current;
    if (!context) return;
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    oscillator.frequency.value = 1400;
    gain.gain.setValueAtTime(0.12, context.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.0001, context.currentTime + 0.03);
    oscillator.connect(gain).connect(context.destination);
    oscillator.start();
    oscillator.stop(context.currentTime + 0.04);
  }, []);

  const finish = useCallback((end: number, index: number, list: Entry[]) => {
    const label = list[index]?.label ?? "";
    setRotation(end);
    setSpinning(false);
    setWinner({ label, index });
    setHistory((current) => [{ id: (current[0]?.id ?? 0) + 1, label }, ...current].slice(0, 20));
  }, []);

  const spin = () => {
    if (spinning || entries.length === 0) return;
    const list = entries;
    const index = pickIndex(list, next32);
    // On a wheel too big to draw, the spin lands on a decorative stripe; the list decides.
    const target = drawn ? slices[index] : slices[index % slices.length];
    if (!target) return;
    const start = rotation;
    const end = landingRotation(start, target, next32() / 2 ** 32);
    setWinner(null);
    setLinkMessage("");
    if (prefersLessMotion()) {
      finish(end, index, list);
      return;
    }
    if (tick && !audio.current) {
      const Context = window.AudioContext;
      audio.current = Context ? new Context() : null;
    }
    setSpinning(true);
    const began = performance.now();
    let lastSlice = sliceAt(slices, start)?.index;
    const step = (now: number) => {
      const t = Math.min((now - began) / SPIN_MS, 1);
      const at = start + (end - start) * easeOut(t);
      if (wheel.current) wheel.current.style.transform = `rotate(${at}deg)`;
      if (tick) {
        const under = sliceAt(slices, at)?.index;
        if (under !== lastSlice) click();
        lastSlice = under;
      }
      if (t < 1) frame.current = requestAnimationFrame(step);
      else finish(end, index, list);
    };
    frame.current = requestAnimationFrame(step);
  };

  const removeWinner = () => {
    if (!winner) return;
    setText(entriesText(withoutEntry(entries, winner.index)));
    setWinner(null);
  };

  // With "remove each winner" on, the winner leaves the wheel once it has been shown.
  useEffect(() => {
    if (!winner || !removeWinners) return;
    const timer = setTimeout(removeWinner, 1200);
    return () => clearTimeout(timer);
  });

  const copyLink = async () => {
    const fragment = shareFragment(entries);
    if (fragment === null) {
      setLinkMessage("This wheel is too long to fit in a link. Copy the entries instead.");
      return;
    }
    const url = `${window.location.origin}${window.location.pathname}${fragment}`;
    window.history.replaceState(null, "", fragment);
    try {
      await navigator.clipboard.writeText(url);
      setLinkMessage("Link copied. Anyone who opens it sees this wheel.");
    } catch {
      setLinkMessage("Your browser did not allow copying. Copy the address from the address bar.");
    }
  };

  return (
    <>
      <div className="grid justify-items-center gap-3">
        <div className="relative w-full max-w-[22rem]">
          <svg
            id="wheel-spinner-wheel"
            viewBox="-108 -116 216 224"
            className="block h-auto w-full"
            role="img"
            aria-label={
              entries.length === 0
                ? "An empty wheel"
                : `A wheel of ${entries.length} ${entries.length === 1 ? "entry" : "entries"}`
            }
            data-rotation={rotation.toFixed(3)}
            data-spinning={spinning ? "true" : "false"}
          >
            <g ref={wheel} style={{ transform: `rotate(${rotation}deg)`, transformOrigin: "0 0" }}>
              {entries.length === 0 ? (
                <circle r={RADIUS} fill="var(--color-surface-sunken)" />
              ) : (
                slices.map((slice) => {
                  const mid = (slice.start + slice.end) / 2;
                  const label = drawn
                    ? sliceLabel(slice.label, slice.end - slice.start, slices.length)
                    : "";
                  return (
                    <g key={`${slice.index}-${slice.label}`}>
                      <path
                        d={slicePath(slice)}
                        fill={`var(${HUES[slice.index % HUES.length]})`}
                        stroke="var(--color-bg)"
                        strokeWidth={slices.length > 60 ? 0.3 : 0.8}
                      />
                      {label !== "" && (
                        <text
                          transform={`rotate(${mid - 90})`}
                          x={RADIUS - 6}
                          y={0}
                          textAnchor="end"
                          dominantBaseline="central"
                          fill="var(--color-bg)"
                          fontSize={slices.length > 60 ? 4 : slices.length > 24 ? 6 : 8}
                          fontWeight={600}
                        >
                          {label}
                        </text>
                      )}
                    </g>
                  );
                })
              )}
            </g>
            <circle r={9} fill="var(--color-surface-raised)" stroke="var(--color-border-strong)" />
            <path d="M -7 -114 L 7 -114 L 0 -97 Z" fill="var(--color-fg)" />
          </svg>
        </div>
        <Button
          id="wheel-spinner-spin"
          variant="primary"
          disabled={spinning || entries.length === 0}
          onClick={spin}
        >
          {spinning ? "Spinning…" : "Spin the wheel"}
        </Button>
        <p
          id="wheel-spinner-winner"
          className="min-h-8 text-center text-xl font-semibold"
          aria-live="polite"
        >
          {winner ? `${winner.label}!` : ""}
        </p>
        {winner && !removeWinners && (
          <div className="ni-workspace__actions justify-center">
            <Button variant="secondary" size="sm" onClick={removeWinner}>
              Remove {winner.label} from the wheel
            </Button>
          </div>
        )}
      </div>

      <Textarea
        id="wheel-spinner-entries"
        label="Entries, one per line"
        hint="Add ×2 or *2 after an entry to make it twice as likely."
        rows={8}
        value={text}
        disabled={spinning}
        onChange={(event) => setText(event.target.value)}
      />
      <p className="text-sm text-fg-muted" id="wheel-spinner-count">
        {entries.length} {entries.length === 1 ? "entry" : "entries"}
        {!drawn &&
          ` — more than ${MAX_DRAWN}, so the wheel shows stripes and the winner is picked from the list`}
      </p>
      {notes.map((note) => (
        <Alert key={note} tone="info">
          {note}
        </Alert>
      ))}
      <div className="ni-workspace__actions">
        <Button
          variant="secondary"
          size="sm"
          disabled={spinning || entries.length < 2}
          onClick={() => setText(entriesText(shuffled(entries, next32)))}
        >
          Shuffle
        </Button>
        <Button
          variant="secondary"
          size="sm"
          disabled={spinning || entries.length < 2}
          onClick={() =>
            setText(entriesText([...entries].sort((a, b) => a.label.localeCompare(b.label))))
          }
        >
          Sort A to Z
        </Button>
        <Button variant="secondary" size="sm" disabled={entries.length === 0} onClick={copyLink}>
          Copy link to this wheel
        </Button>
        <Button
          variant="ghost"
          size="sm"
          disabled={spinning}
          onClick={() => {
            setText("");
            setWinner(null);
          }}
        >
          Clear
        </Button>
      </div>
      <p className="text-sm text-fg-muted" aria-live="polite">
        {linkMessage}
      </p>
      <fieldset className="grid gap-2">
        <legend className="mb-2 text-sm font-medium">Options</legend>
        <Checkbox
          id="wheel-spinner-remove"
          label="Remove each winner from the wheel"
          checked={removeWinners}
          onChange={(event) => setRemoveWinners(event.target.checked)}
        />
        <Checkbox
          id="wheel-spinner-tick"
          label="Tick sound while it spins"
          checked={tick}
          onChange={(event) => setTick(event.target.checked)}
        />
      </fieldset>
      {history.length > 0 && (
        <section aria-labelledby="wheel-spinner-history-title" className="grid gap-2">
          <h3 id="wheel-spinner-history-title" className="text-sm font-medium">
            Winners so far
          </h3>
          <ol id="wheel-spinner-history" className="flex flex-wrap gap-2">
            {history.map((entry) => (
              <li key={entry.id}>
                <Badge tone="neutral">{entry.label}</Badge>
              </li>
            ))}
          </ol>
        </section>
      )}
    </>
  );
}
