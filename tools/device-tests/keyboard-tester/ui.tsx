import { Alert, Button, DataTable, StatGrid, Switch } from "@ui";
import { type KeyboardEvent, useMemo, useRef, useState } from "react";
import {
  EMPTY,
  isNumpad,
  layout,
  locationName,
  type Press,
  press,
  progress,
  RESERVED_NOTE,
  release,
  releaseAll,
  SIZE,
  type TestState,
} from "./logic";

// The workspace of Keyboard Tester: a test area that listens to the keyboard while it has focus,
// a drawing of a full-size keyboard where each key lights up while held and stays marked once
// tested, the last key's details and a log. Keys stay on the page; nothing is sent or stored.
// Inside the test area the page keeps keys from scrolling or reloading, except Tab, which still
// moves focus out, so the keyboard is never trapped.

const KEYS = layout();
/** Grid cells per key unit: keys sit on quarter units. */
const CELLS = 4;

function toPress(event: KeyboardEvent<HTMLDivElement>): Press {
  return { code: event.code, key: event.key, location: event.location, repeat: event.repeat };
}

function showKey(key: string): string {
  if (key === " ") return "Space";
  return key;
}

export default function ToolUi() {
  const [state, setState] = useState<TestState>(EMPTY);
  const [active, setActive] = useState(false);
  const [withNumpad, setWithNumpad] = useState(true);
  const area = useRef<HTMLDivElement>(null);
  const count = useMemo(() => progress(state, withNumpad), [state, withNumpad]);
  const shown = withNumpad ? KEYS : KEYS.filter((key) => !isNumpad(key.code));
  const width = withNumpad ? SIZE.width : 18.25;
  const untested = shown.filter((key) => !state.tested.includes(key.code));

  const down = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "Tab") event.preventDefault();
    const pressed = toPress(event);
    setState((current) => press(current, pressed, Math.round(event.timeStamp)));
  };
  const up = (event: KeyboardEvent<HTMLDivElement>) => {
    event.preventDefault();
    const released = toPress(event);
    setState((current) => release(current, released, Math.round(event.timeStamp)));
  };

  return (
    <>
      <div className="flex flex-wrap items-center gap-4">
        <Button variant="primary" onClick={() => area.current?.focus()}>
          {state.tested.length === 0 ? "Start test" : "Continue test"}
        </Button>
        <Button
          variant="secondary"
          disabled={state === EMPTY}
          onClick={() => {
            setState(EMPTY);
            area.current?.focus();
          }}
        >
          Reset
        </Button>
        <Switch
          id="keyboard-tester-numpad"
          label="Show the numpad"
          checked={withNumpad}
          onChange={(event) => setWithNumpad(event.target.checked)}
        />
      </div>
      <div
        ref={area}
        id="keyboard-tester-area"
        role="application"
        // biome-ignore lint/a11y/noNoninteractiveTabindex: the test area must take focus to hear the keyboard
        tabIndex={0}
        aria-label="Keyboard test area. Press any key to test it; Tab leaves the test."
        aria-describedby="keyboard-tester-status"
        data-active={active}
        className="grid gap-3 rounded-lg border-2 border-border bg-surface-sunken p-3 outline-none focus-visible:border-brand data-[active=true]:border-brand"
        onKeyDown={down}
        onKeyUp={up}
        onFocus={() => setActive(true)}
        onBlur={() => {
          setActive(false);
          setState((current) => releaseAll(current));
        }}
      >
        <p className="text-sm font-semibold" id="keyboard-tester-status" aria-live="polite">
          {active
            ? "Listening: press each key. Tab leaves the test."
            : "Paused. Press Start test, or click here, then press keys."}
        </p>
        <p className="hidden text-sm text-fg-muted pointer-coarse:block">
          On a phone or tablet, connect a USB or Bluetooth keyboard first: the keyboard on the
          screen cannot be tested here.
        </p>
        {/* Firefox lets Tab stop on a scrolling box; -1 keeps Tab leaving the test in one press. */}
        <div className="overflow-x-auto" aria-hidden="true" tabIndex={-1}>
          <div
            className="grid min-w-[46rem] gap-0.5"
            id="keyboard-tester-keys"
            style={{
              gridTemplateColumns: `repeat(${width * CELLS}, minmax(0, 1fr))`,
              gridTemplateRows: `repeat(${SIZE.height * CELLS}, 0.6rem)`,
            }}
          >
            {shown.map((key) => {
              const held = state.held.includes(key.code);
              const tested = state.tested.includes(key.code);
              return (
                <span
                  key={key.code}
                  data-code={key.code}
                  data-state={held ? "held" : tested ? "tested" : "untested"}
                  className={`flex items-center justify-center overflow-hidden rounded border px-0.5 text-xs ${
                    held
                      ? "border-brand bg-brand text-brand-fg"
                      : tested
                        ? "border-success bg-success-soft text-success-text"
                        : "border-border bg-surface-raised text-fg"
                  }`}
                  style={{
                    gridColumn: `${key.x * CELLS + 1} / span ${key.w * CELLS}`,
                    gridRow: `${key.y * CELLS + 1} / span ${key.h * CELLS}`,
                  }}
                >
                  {key.label}
                </span>
              );
            })}
          </div>
        </div>
      </div>
      <StatGrid
        items={[
          { id: "tested", label: "Keys tested", value: `${count.tested} of ${count.total}` },
          { id: "held", label: "Held now", value: String(state.held.length) },
          { id: "most", label: "Most held at once", value: String(state.maxHeld) },
        ]}
      />
      {state.last && (
        <DataTable
          id="keyboard-tester-last"
          label="Last key pressed"
          columns={["Property", "Value"]}
          rows={[
            ["key", showKey(state.last.key)],
            ["code", state.last.code],
            ["Location", locationName(state.last.location)],
            ["Repeating", state.last.repeat ? "Yes" : "No"],
          ]}
        />
      )}
      {state.others.length > 0 && (
        <p className="text-sm" id="keyboard-tester-others">
          Other keys pressed: {state.others.join(", ")}
        </p>
      )}
      {state.tested.length > 0 && untested.length > 0 && (
        <details className="text-sm">
          <summary>Keys not tested yet ({untested.length})</summary>
          <p className="mt-2" id="keyboard-tester-untested">
            {untested.map((key) => key.code).join(", ")}
          </p>
        </details>
      )}
      {state.tested.length > 0 && untested.length === 0 && (
        <Alert tone="success" id="keyboard-tester-done">
          Every key on the drawing has been pressed.
        </Alert>
      )}
      {state.log.length > 0 && (
        <details className="text-sm">
          <summary>Event log (last {state.log.length})</summary>
          <ol className="mt-2 grid gap-0.5 font-mono" id="keyboard-tester-log">
            {state.log.map((entry) => (
              <li key={`${entry.at}-${entry.type}-${entry.code}`}>
                {entry.type} {entry.code} ({showKey(entry.key)}){entry.repeat ? ", repeat" : ""}
              </li>
            ))}
          </ol>
        </details>
      )}
      <p className="text-sm text-fg-muted">{RESERVED_NOTE}</p>
    </>
  );
}
