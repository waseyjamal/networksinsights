import {
  countdownText,
  gainOf,
  isSoundId,
  isVolumeId,
  lengthText,
  SOUNDS,
  VOLUMES,
} from "@networksinsights/tool-sdk/clock";
import {
  Alert,
  Button,
  Checkbox,
  ClockFace,
  Input,
  openDeviceStore,
  Progress,
  Select,
  Switch,
  useFullScreen,
  useNow,
  useRinger,
  useScreenOn,
  useTabTitle,
} from "@ui";
import { type FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  type Action,
  act,
  addTimer,
  advance,
  emptyState,
  leftOf,
  lengthOf,
  linkFragment,
  loadState,
  MAX_LABEL,
  nameOf,
  nextToEnd,
  PRESETS,
  readFragment,
  ringsOf,
  saveState,
  type Timer,
  type TimerState,
} from "./logic";

// The workspace of Online Timer: one-press lengths, then every timer as a clock face,
// so that a phone shows a new one at once (ADR 0103), a form for any other length, then the sound. The timers are kept in this browser under the tool's own key
// (ADR 0086), so a reload does not lose them; the page counts from the end time (ADR 0088).

const TEST_MS = 2000;

function TimerFace({
  timer,
  now,
  onAct,
}: {
  timer: Timer;
  now: number;
  onAct: (id: number, action: Action) => void;
}) {
  const id = `online-timer-${timer.id}`;
  const screen = useFullScreen(id);
  const left = leftOf(timer, now);
  const name = nameOf(timer);
  const rounds =
    timer.rounds > 0 ? `${timer.rounds} ${timer.rounds === 1 ? "round" : "rounds"} done. ` : "";
  const note =
    timer.state === "done"
      ? `Time is up. It ended ${lengthText(now - timer.endAt)} ago.`
      : timer.state === "paused"
        ? timer.left === timer.lengthMs
          ? "Ready to start."
          : "Paused."
        : `${rounds}${timer.repeat ? "Rings and starts again at" : "Ends at"} ${new Date(timer.endAt).toLocaleTimeString()}.`;
  return (
    <li className="grid gap-2" data-timer={timer.id} data-state={timer.state}>
      <ClockFace
        id={id}
        label={name}
        time={countdownText(left)}
        note={note}
        tone={timer.state === "done" ? "ringing" : "plain"}
      >
        {timer.state === "running" && (
          <Button variant="primary" onClick={() => onAct(timer.id, "pause")}>
            Pause
          </Button>
        )}
        {timer.state === "paused" && (
          <Button variant="primary" onClick={() => onAct(timer.id, "start")}>
            {timer.left === timer.lengthMs ? "Start" : "Resume"}
          </Button>
        )}
        <Button
          variant={timer.state === "done" ? "primary" : "secondary"}
          onClick={() => onAct(timer.id, "reset")}
        >
          {timer.state === "done" ? "Stop" : "Reset"}
        </Button>
        <Button variant="secondary" onClick={() => onAct(timer.id, "minute")}>
          +1 minute
        </Button>
        {screen.supported && (
          <Button variant="secondary" onClick={screen.toggle}>
            {screen.active ? "Leave full screen" : "Full screen"}
          </Button>
        )}
        <Button
          variant="ghost"
          aria-label={`Delete ${name}`}
          onClick={() => onAct(timer.id, "delete")}
        >
          Delete
        </Button>
      </ClockFace>
      <Progress
        label={`${name}: time passed`}
        value={100 - (left / Math.max(timer.lengthMs, left, 1)) * 100}
      />
    </li>
  );
}

export default function ToolUi() {
  const store = useMemo(() => openDeviceStore("online-timer"), []);
  const [state, setState] = useState<TimerState>(emptyState);
  const latest = useRef(state);
  const [refused, setRefused] = useState(false);
  const [hours, setHours] = useState("0");
  const [minutes, setMinutes] = useState("5");
  const [seconds, setSeconds] = useState("0");
  const [label, setLabel] = useState("");
  const [repeat, setRepeat] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [testAt, setTestAt] = useState<number | null>(null);
  const { sound, set } = useRinger();

  const active = state.timers.some((timer) => timer.state !== "paused");
  const [now, readNow] = useNow(200, active || testAt !== null);

  /** Shows a new state without keeping it: it came from what is kept, or there is nothing left. */
  const show = useCallback(
    (next: TimerState) => {
      latest.current = next;
      setState(next);
      readNow();
    },
    [readNow],
  );
  const change = useCallback(
    (next: TimerState) => {
      if (next === latest.current) return;
      show(next);
      setRefused(!store.write(saveState(next)));
    },
    [show, store],
  );

  // Read what this browser kept, and a link's time, after hydration.
  useEffect(() => {
    show(loadState(store.read()));
    const link = readFragment(window.location.hash);
    if (link) {
      const total = link.lengthMs / 1000;
      setHours(String(Math.floor(total / 3600)));
      setMinutes(String(Math.floor(total / 60) % 60));
      setSeconds(String(total % 60));
      setLabel(link.label);
    }
    return store.watch((text) => show(loadState(text)));
  }, [show, store]);

  // Each tick: end what is over, then tell the ringer everything still to ring.
  useEffect(() => {
    if (now === null) return;
    change(advance(latest.current, now));
    if (testAt !== null && now > testAt + TEST_MS) setTestAt(null);
    const { sound: chosen, volume } = state;
    const planned = ringsOf(state, now);
    if (testAt !== null) planned.push({ key: `test@${testAt}`, at: testAt, ms: TEST_MS });
    set(planned.map((ring) => ({ ...ring, sound: chosen, gain: gainOf(volume) })));
  }, [now, state, testAt, change, set]);

  const ringing = state.timers.filter((timer) => timer.state === "done");
  const next = nextToEnd(state);
  const screen = useScreenOn(state.screenOn && active);
  useTabTitle(
    now === null
      ? null
      : ringing.length > 0
        ? "Time is up"
        : next
          ? countdownText(leftOf(next, now))
          : null,
  );

  const start = (lengthMs: number, name: string, again: boolean) => {
    const added = addTimer(latest.current, { lengthMs, label: name, repeat: again }, Date.now());
    if (typeof added === "string") {
      setError(added);
      return;
    }
    setError("");
    setMessage("");
    change(added);
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const length = lengthOf(hours, minutes, seconds);
    if (typeof length === "string") setError(length);
    else start(length, label, repeat);
  };

  const copyLink = async () => {
    const length = lengthOf(hours, minutes, seconds);
    if (typeof length === "string") {
      setError(length);
      return;
    }
    setError("");
    const fragment = linkFragment(length, label);
    window.history.replaceState(null, "", fragment);
    try {
      await navigator.clipboard.writeText(
        `${window.location.origin}${window.location.pathname}${fragment}`,
      );
      setMessage("Link copied. It opens this page with this time filled in, ready to start.");
    } catch {
      setMessage("Your browser did not allow copying. Copy the address from the address bar.");
    }
  };

  return (
    <>
      <fieldset className="grid gap-2">
        <legend className="mb-2 text-sm font-medium">Start a timer for</legend>
        <div className="flex flex-wrap gap-2">
          {PRESETS.map((preset) => (
            <Button
              key={preset}
              variant="secondary"
              size="sm"
              onClick={() => start(preset * 60_000, "", false)}
            >
              {preset === 60 ? "1 hour" : `${preset} min`}
            </Button>
          ))}
        </div>
      </fieldset>

      {state.timers.length > 0 && now !== null ? (
        <ul id="online-timer-list" className="grid gap-4">
          {state.timers.map((timer) => (
            <TimerFace
              key={timer.id}
              timer={timer}
              now={now}
              onAct={(id, action) => change(act(latest.current, id, action, Date.now()))}
            />
          ))}
        </ul>
      ) : (
        <p className="text-sm text-fg-muted">
          No timer yet. Press a length above, or set your own below.
        </p>
      )}

      <form className="grid gap-3" onSubmit={submit} noValidate>
        <div className="grid grid-cols-3 gap-3">
          <Input
            id="online-timer-hours"
            label="Hours"
            inputMode="numeric"
            autoComplete="off"
            value={hours}
            onChange={(event) => setHours(event.target.value)}
          />
          <Input
            id="online-timer-minutes"
            label="Minutes"
            inputMode="numeric"
            autoComplete="off"
            value={minutes}
            onChange={(event) => setMinutes(event.target.value)}
          />
          <Input
            id="online-timer-seconds"
            label="Seconds"
            inputMode="numeric"
            autoComplete="off"
            value={seconds}
            onChange={(event) => setSeconds(event.target.value)}
          />
        </div>
        <Input
          id="online-timer-name"
          label="Name (optional)"
          maxLength={MAX_LABEL}
          autoComplete="off"
          value={label}
          onChange={(event) => setLabel(event.target.value)}
        />
        <Checkbox
          label="Repeat: ring and start again by itself"
          checked={repeat}
          onChange={(event) => setRepeat(event.target.checked)}
        />
        <div className="ni-workspace__actions">
          <Button type="submit" variant="primary">
            Start timer
          </Button>
          <Button variant="secondary" onClick={copyLink}>
            Copy link to this time
          </Button>
        </div>
      </form>
      {error !== "" && (
        <Alert tone="danger" id="online-timer-error">
          {error}
        </Alert>
      )}
      <p className="text-sm text-fg-muted" aria-live="polite">
        {message}
      </p>

      <p className="sr-only" role="status" id="online-timer-announce">
        {ringing.map((timer) => `${nameOf(timer)}: time is up.`).join(" ")}
      </p>
      {sound !== "ok" && (
        <Alert tone="warning" id="online-timer-sound-problem" title="No sound yet">
          {sound === "blocked" ? (
            <>
              <p>
                The browser is not playing sound for this page. After a reload it waits for a click.
                If this stays after you press the button, this device has no sound output now.
              </p>
              <Button variant="secondary" size="sm">
                Turn sound on
              </Button>
            </>
          ) : (
            "This browser cannot make sound on a page. The timers still show when time is up."
          )}
        </Alert>
      )}
      {refused && (
        <Alert tone="warning">
          This browser refused to keep the timers, so a reload or closing the tab loses them.
        </Alert>
      )}

      <div className="grid gap-3 sm:grid-cols-2">
        <Select
          id="online-timer-sound"
          label="Sound"
          value={state.sound}
          onChange={(event) => {
            const value = event.target.value;
            if (isSoundId(value)) change({ ...latest.current, sound: value });
          }}
        >
          {SOUNDS.map((one) => (
            <option key={one.id} value={one.id}>
              {one.name}
            </option>
          ))}
        </Select>
        <Select
          id="online-timer-volume"
          label="Volume"
          value={state.volume}
          onChange={(event) => {
            const value = event.target.value;
            if (isVolumeId(value)) change({ ...latest.current, volume: value });
          }}
        >
          {VOLUMES.map((one) => (
            <option key={one.id} value={one.id}>
              {one.name}
            </option>
          ))}
        </Select>
      </div>
      <Switch
        id="online-timer-screen"
        label="Keep the screen on while a timer runs"
        checked={state.screenOn}
        onChange={(event) => change({ ...latest.current, screenOn: event.target.checked })}
      />
      <p id="online-timer-screen-state" className="text-sm text-fg-muted" data-screen={screen}>
        {screen === "on"
          ? "The screen stays on while this tab is in view."
          : screen === "refused"
            ? "The browser did not keep the screen on, for example because the battery is low."
            : screen === "unsupported"
              ? "This browser cannot keep the screen on. Set your device not to lock while you wait."
              : ""}
      </p>
      <div className="ni-workspace__actions">
        <Button
          variant="secondary"
          size="sm"
          onClick={() => {
            setTestAt(Date.now());
            readNow();
          }}
        >
          Test sound
        </Button>
        <Button
          variant="ghost"
          size="sm"
          disabled={state.timers.length === 0}
          onClick={() => {
            setRefused(!store.clear());
            show(emptyState());
          }}
        >
          Delete all timers
        </Button>
      </div>
    </>
  );
}
