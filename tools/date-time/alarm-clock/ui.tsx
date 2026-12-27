import {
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
  Card,
  Checkbox,
  ClockFace,
  Input,
  openDeviceStore,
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
  type AlarmState,
  act,
  addAlarm,
  alarmText,
  clockText,
  DAYS,
  daysText,
  dueAt,
  emptyState,
  isRinging,
  loadState,
  MAX_LABEL,
  nameOf,
  ringsOf,
  SNOOZES,
  saveState,
  settle,
} from "./logic";

// The workspace of Alarm Clock: the time now with Stop and Snooze when an alarm rings, a form for a
// new alarm, the alarms, then the sound and the screen. The alarms are kept in this browser under
// the tool's own key (ADR 0086); they ring only while this page is open, and the page says so.

const FACE = "alarm-clock-face";
const TEST_MS = 2000;

/** How this device writes the time, when the visitor has not chosen. */
const deviceHour12 = () =>
  new Intl.DateTimeFormat(undefined, { hour: "numeric" }).resolvedOptions().hour12 ?? false;

export default function ToolUi() {
  const store = useMemo(() => openDeviceStore("alarm-clock"), []);
  const [state, setState] = useState<AlarmState>(emptyState);
  const latest = useRef(state);
  const [refused, setRefused] = useState(false);
  const [time, setTime] = useState("07:00");
  const [days, setDays] = useState<number[]>([]);
  const [label, setLabel] = useState("");
  const [error, setError] = useState("");
  const [device12, setDevice12] = useState(false);
  const [testAt, setTestAt] = useState<number | null>(null);
  const [now, readNow] = useNow(250);
  const { sound, set } = useRinger();
  const full = useFullScreen(FACE);
  const hour12 = state.hour12 ?? device12;

  const show = useCallback(
    (next: AlarmState) => {
      latest.current = next;
      setState(next);
      readNow();
    },
    [readNow],
  );
  const change = useCallback(
    (next: AlarmState) => {
      if (next === latest.current) return;
      show(next);
      setRefused(!store.write(saveState(next)));
    },
    [show, store],
  );

  useEffect(() => {
    setDevice12(deviceHour12());
    show(loadState(store.read()));
    return store.watch((text) => show(loadState(text)));
  }, [show, store]);

  // Each tick: put away what nobody stopped, then tell the ringer everything still to ring.
  useEffect(() => {
    if (now === null) return;
    change(settle(latest.current, now));
    if (testAt !== null && now > testAt + TEST_MS) setTestAt(null);
    const { sound: chosen, volume } = state;
    const planned = ringsOf(state);
    if (testAt !== null) planned.push({ key: `test@${testAt}`, at: testAt, ms: TEST_MS });
    set(planned.map((ring) => ({ ...ring, sound: chosen, gain: gainOf(volume) })));
  }, [now, state, testAt, change, set]);

  const ringing = now === null ? [] : state.alarms.filter((alarm) => isRinging(alarm, now));
  const next = ringsOf(state).sort((a, b) => a.at - b.at)[0];
  const screen = useScreenOn(state.screenOn && next !== undefined);

  const date = now === null ? null : new Date(now);
  const clock = date
    ? { hours: date.getHours(), minutes: date.getMinutes(), seconds: date.getSeconds() }
    : null;
  // Only once an alarm is set: until then the tab keeps the page's own title, which is also what a
  // search engine that runs the page must see.
  useTabTitle(
    ringing.length > 0
      ? "Alarm"
      : clock && next
        ? clockText({ hours: clock.hours, minutes: clock.minutes }, hour12)
        : null,
  );

  const doAll = (action: Action) => {
    let after = latest.current;
    for (const alarm of ringing) after = act(after, alarm.id, action, Date.now());
    change(after);
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const added = addAlarm(latest.current, { time, days, label }, Date.now());
    if (typeof added === "string") {
      setError(added);
      return;
    }
    setError("");
    setLabel("");
    change(added);
  };

  const ringingNames = ringing.map(nameOf).join(", ");
  const until = next && now !== null ? next.at - now : null;

  return (
    <>
      <ClockFace
        id={FACE}
        label={
          ringing.length > 0
            ? ringingNames
            : date
              ? date.toLocaleDateString(undefined, {
                  weekday: "long",
                  day: "numeric",
                  month: "long",
                })
              : "The time now"
        }
        time={clock ? clockText(clock, hour12) : "--:--:--"}
        note={
          ringing.length > 0
            ? "The alarm is ringing."
            : until === null
              ? "No alarm is set."
              : until < 60_000
                ? "The next alarm rings in less than a minute."
                : `The next alarm rings in ${lengthText(until)}.`
        }
        tone={ringing.length > 0 ? "ringing" : "plain"}
      >
        {ringing.length > 0 && (
          <>
            <Button variant="primary" size="lg" onClick={() => doAll("stop")}>
              Stop
            </Button>
            <Button variant="secondary" size="lg" onClick={() => doAll("snooze")}>
              Snooze {state.snoozeMinutes} min
            </Button>
          </>
        )}
        {full.supported && (
          <Button variant="secondary" onClick={full.toggle}>
            {full.active ? "Leave full screen" : "Full screen"}
          </Button>
        )}
      </ClockFace>
      <p className="sr-only" role="status" id="alarm-clock-announce">
        {ringing.length > 0 ? `${ringingNames}: ringing now.` : ""}
      </p>
      {sound !== "ok" && (
        <Alert tone="warning" id="alarm-clock-sound-problem" title="No sound yet">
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
            "This browser cannot make sound on a page. The alarms still show on the screen."
          )}
        </Alert>
      )}
      <Alert tone="info">
        Alarms ring only while this page is open and the device is awake. Keep the tab open, and
        test the sound before you rely on it.
      </Alert>

      <form className="grid gap-3" onSubmit={submit} noValidate>
        <div className="grid gap-3 sm:grid-cols-2">
          <Input
            id="alarm-clock-time"
            label="Alarm time"
            type="time"
            value={time}
            onChange={(event) => setTime(event.target.value)}
          />
          <Input
            id="alarm-clock-name"
            label="Name (optional)"
            maxLength={MAX_LABEL}
            autoComplete="off"
            value={label}
            onChange={(event) => setLabel(event.target.value)}
          />
        </div>
        <fieldset className="grid gap-2">
          <legend className="mb-2 text-sm font-medium">
            Repeat on (none ticked: the alarm rings once)
          </legend>
          <div className="flex flex-wrap gap-4">
            {DAYS.map(({ day, short, name }) => (
              <Checkbox
                key={day}
                label={short}
                aria-label={name}
                checked={days.includes(day)}
                onChange={(event) =>
                  setDays(
                    event.target.checked ? [...days, day] : days.filter((other) => other !== day),
                  )
                }
              />
            ))}
          </div>
          <div className="flex flex-wrap gap-2">
            <Button variant="ghost" size="sm" onClick={() => setDays([1, 2, 3, 4, 5])}>
              Weekdays
            </Button>
            <Button variant="ghost" size="sm" onClick={() => setDays([0, 1, 2, 3, 4, 5, 6])}>
              Every day
            </Button>
            <Button variant="ghost" size="sm" onClick={() => setDays([])}>
              Once
            </Button>
          </div>
        </fieldset>
        <div className="ni-workspace__actions">
          <Button type="submit" variant="primary">
            Set alarm
          </Button>
        </div>
      </form>
      {error !== "" && (
        <Alert tone="danger" id="alarm-clock-error">
          {error}
        </Alert>
      )}
      {refused && (
        <Alert tone="warning">
          This browser refused to keep the alarms, so a reload or closing the tab loses them.
        </Alert>
      )}

      {state.alarms.length > 0 && now !== null && (
        <ul id="alarm-clock-list" className="grid gap-3">
          {state.alarms.map((alarm) => {
            const due = dueAt(alarm);
            const name = `${alarmText(alarm.time, hour12)} ${nameOf(alarm)}`;
            const status = isRinging(alarm, now)
              ? "Ringing now."
              : due === null
                ? "Off."
                : `${alarm.snoozed === null ? "Rings" : "Snoozed: rings"} in ${
                    due - now < 60_000 ? "less than a minute" : lengthText(due - now)
                  }.`;
            return (
              <li key={alarm.id} data-alarm={alarm.id} data-on={alarm.on}>
                <Card>
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <p className="font-mono text-2xl tabular-nums">
                        {alarmText(alarm.time, hour12)}
                      </p>
                      <p className="text-sm">
                        {nameOf(alarm)} · {daysText(alarm.days)}
                      </p>
                      <p className="text-sm text-fg-muted">
                        {status}
                        {alarm.missed !== null &&
                          ` Nobody stopped it on ${new Date(alarm.missed).toLocaleString()}, or the page was not open.`}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-3">
                      <Switch
                        label="On"
                        aria-label={`${name}, on`}
                        checked={alarm.on}
                        onChange={(event) =>
                          change(
                            act(
                              latest.current,
                              alarm.id,
                              event.target.checked ? "on" : "off",
                              Date.now(),
                            ),
                          )
                        }
                      />
                      <Button
                        variant="ghost"
                        size="sm"
                        aria-label={`Delete ${name}`}
                        onClick={() => change(act(latest.current, alarm.id, "delete", Date.now()))}
                      >
                        Delete
                      </Button>
                    </div>
                  </div>
                </Card>
              </li>
            );
          })}
        </ul>
      )}

      <div className="grid gap-3 sm:grid-cols-2">
        <Select
          id="alarm-clock-sound"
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
          id="alarm-clock-volume"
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
        <Select
          id="alarm-clock-snooze"
          label="Snooze for"
          value={String(state.snoozeMinutes)}
          onChange={(event) =>
            change({ ...latest.current, snoozeMinutes: Number(event.target.value) })
          }
        >
          {SNOOZES.map((minutes) => (
            <option key={minutes} value={minutes}>
              {minutes} minutes
            </option>
          ))}
        </Select>
        <Select
          id="alarm-clock-format"
          label="Clock"
          value={hour12 ? "12" : "24"}
          onChange={(event) => change({ ...latest.current, hour12: event.target.value === "12" })}
        >
          <option value="12">12-hour (AM and PM)</option>
          <option value="24">24-hour</option>
        </Select>
      </div>
      <Switch
        id="alarm-clock-screen"
        label="Keep the screen on while an alarm is set"
        checked={state.screenOn}
        onChange={(event) => change({ ...latest.current, screenOn: event.target.checked })}
      />
      <p id="alarm-clock-screen-state" className="text-sm text-fg-muted" data-screen={screen}>
        {screen === "on"
          ? "The screen stays on while this tab is in view. Plug the device in for a long wait."
          : screen === "refused"
            ? "The browser did not keep the screen on, for example because the battery is low."
            : screen === "unsupported"
              ? "This browser cannot keep the screen on. Set your device not to sleep."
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
          disabled={state.alarms.length === 0}
          onClick={() => {
            setRefused(!store.clear());
            show(emptyState());
          }}
        >
          Delete all alarms
        </Button>
      </div>
    </>
  );
}
