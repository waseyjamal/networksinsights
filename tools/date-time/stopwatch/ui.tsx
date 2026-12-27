import {
  Alert,
  Button,
  ClockFace,
  DataTable,
  Kbd,
  openDeviceStore,
  StatGrid,
  saveFile,
  useFullScreen,
  useNow,
  useTabTitle,
} from "@ui";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  averageLap,
  elapsed,
  freshWatch,
  lap,
  lapRows,
  lapsText,
  loadWatch,
  MAX_LAPS,
  saveWatch,
  startStop,
  type Watch,
  watchText,
} from "./logic";

// The workspace of Stopwatch: the digits with Start, Lap and Reset, then the laps. The time and
// the laps are kept in this browser under the tool's own key (ADR 0086), so the stopwatch goes on
// through a reload; Reset deletes them.

const FACE = "stopwatch-face";
const MARKS = { fastest: "Fastest", slowest: "Slowest", "": "" } as const;

/** True when the key belongs to something else: a control that has its own use for it. */
const isBusy = (event: KeyboardEvent) =>
  event.ctrlKey ||
  event.metaKey ||
  event.altKey ||
  event.repeat ||
  (event.target instanceof Element &&
    event.target.closest("input, select, textarea, dialog, [contenteditable]") !== null);

export default function ToolUi() {
  const store = useMemo(() => openDeviceStore("stopwatch"), []);
  const [watch, setWatch] = useState<Watch>(freshWatch);
  const latest = useRef(watch);
  const [refused, setRefused] = useState(false);
  const [message, setMessage] = useState("");
  const running = watch.startedAt !== null;
  const [now, readNow] = useNow(31, running);
  const screen = useFullScreen(FACE);

  const show = useCallback(
    (next: Watch) => {
      latest.current = next;
      setWatch(next);
      readNow();
    },
    [readNow],
  );
  const change = useCallback(
    (next: Watch) => {
      show(next);
      setMessage("");
      setRefused(!store.write(saveWatch(next)));
    },
    [show, store],
  );

  useEffect(() => {
    show(loadWatch(store.read()));
    return store.watch((text) => show(loadWatch(text)));
  }, [show, store]);

  const toggle = useCallback(() => change(startStop(latest.current, Date.now())), [change]);
  const addLap = useCallback(() => {
    const next = lap(latest.current, Date.now());
    if (next !== latest.current) change(next);
  }, [change]);
  const reset = useCallback(() => {
    if (latest.current.startedAt !== null) return;
    show(freshWatch());
    setMessage("");
    setRefused(!store.clear());
  }, [show, store]);

  useEffect(() => {
    const press = (event: KeyboardEvent) => {
      if (isBusy(event)) return;
      const key = event.key.toLowerCase();
      if (key === " ") {
        // On a button or a link the space bar already presses that one.
        if (event.target instanceof Element && event.target.closest("button, a, summary")) return;
        event.preventDefault();
        toggle();
      } else if (key === "l") addLap();
      else if (key === "r") reset();
    };
    document.addEventListener("keydown", press);
    return () => document.removeEventListener("keydown", press);
  }, [toggle, addLap, reset]);

  const time = now === null ? 0 : elapsed(watch, now);
  const empty = !running && time === 0;
  useTabTitle(empty ? null : (watchText(time).split(".")[0] ?? null));

  const rows = useMemo(() => lapRows(watch.laps), [watch.laps]);
  // Its own element, so the table is not built again for every hundredth of a second.
  const table = useMemo(
    () => (
      <DataTable
        id="stopwatch-laps"
        label="Laps, latest first"
        columns={["Lap", "Lap time", "Total time", "Note"]}
        align={["start", "end", "end", "start"]}
        rows={[...rows]
          .reverse()
          .map((row) => [
            String(row.number),
            watchText(row.ms),
            watchText(row.total),
            MARKS[row.mark],
          ])}
      />
    ),
    [rows],
  );
  const average = averageLap(watch.laps);
  const full = watch.laps.length >= MAX_LAPS;

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(lapsText(watch, Date.now(), "\t"));
      setMessage("Copied. Paste it into a spreadsheet and each value gets its own cell.");
    } catch {
      setMessage("Your browser did not allow copying. Save the CSV file instead.");
    }
  };

  return (
    <>
      <ClockFace
        id={FACE}
        label={running ? "Running" : empty ? "Ready" : "Stopped"}
        time={watchText(time)}
        note={
          watch.laps.length > 0
            ? `Lap ${watch.laps.length + 1}: ${watchText(time - (watch.laps.at(-1) ?? 0))}`
            : ""
        }
      >
        <Button id="stopwatch-toggle" variant="primary" onClick={toggle}>
          {running ? "Stop" : empty ? "Start" : "Resume"}
        </Button>
        <Button variant="secondary" disabled={!running || full} onClick={addLap}>
          Lap
        </Button>
        <Button variant="secondary" disabled={running || empty} onClick={reset}>
          Reset
        </Button>
        {screen.supported && (
          <Button variant="secondary" onClick={screen.toggle}>
            {screen.active ? "Leave full screen" : "Full screen"}
          </Button>
        )}
      </ClockFace>
      <p className="text-sm text-fg-muted">
        Keys: <Kbd>Space</Kbd> starts and stops, <Kbd>L</Kbd> ends a lap, <Kbd>R</Kbd> resets a
        stopped watch.
      </p>
      {full && (
        <Alert tone="info">
          That is {MAX_LAPS} laps, the most this page keeps. The time goes on.
        </Alert>
      )}
      {refused && (
        <Alert tone="warning">
          This browser refused to keep the time, so a reload or closing the tab loses it.
        </Alert>
      )}
      {average !== null && (
        <>
          {rows.length > 1 && (
            <StatGrid
              items={[
                { id: "laps", label: "Laps", value: String(rows.length) },
                { id: "average", label: "Average lap", value: watchText(average) },
                {
                  id: "fastest",
                  label: "Fastest lap",
                  value: watchText(Math.min(...rows.map((row) => row.ms))),
                },
                {
                  id: "slowest",
                  label: "Slowest lap",
                  value: watchText(Math.max(...rows.map((row) => row.ms))),
                },
              ]}
            />
          )}
          {table}
        </>
      )}
      <div className="ni-workspace__actions">
        <Button
          variant="secondary"
          size="sm"
          disabled={empty || (running && watch.laps.length === 0)}
          onClick={copy}
        >
          Copy laps
        </Button>
        <Button
          variant="secondary"
          size="sm"
          disabled={empty || (running && watch.laps.length === 0)}
          onClick={() =>
            saveFile(lapsText(watch, Date.now(), ","), "stopwatch-laps.csv", {
              type: "text/csv;charset=utf-8",
              extension: "csv",
            })
          }
        >
          Save as CSV
        </Button>
      </div>
      <p className="text-sm text-fg-muted" aria-live="polite">
        {message}
      </p>
    </>
  );
}
