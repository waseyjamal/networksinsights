import { Alert, Button, Select, StatGrid } from "@ui";
import { useEffect, useRef, useState } from "react";
import {
  addStamp,
  applyDeadzone,
  axisName,
  axisText,
  buttonName,
  countPresses,
  DEFAULT_DEADZONE,
  DRIFT_TEST_MS,
  type DriftReport,
  driftReport,
  driftText,
  layoutText,
  MAX_DEADZONE,
  MESSAGES,
  magnitude,
  parseId,
  percentText,
  rateText,
  STICKS,
  type StickId,
  updateRate,
} from "./logic";

// The workspace of Gamepad Tester. The browser shows a controller to the page only after a button
// on it is pressed, so the page polls navigator.getGamepads() on every frame and draws what it
// reads: nothing is sent and nothing is kept. The page may read controllers at all only because its
// own Permissions-Policy allows `gamepad` (ADR 0085); every other page denies it.

type Status = "waiting" | "connected" | "unsupported" | "blocked";

interface Pad {
  index: number;
  id: string;
  mapping: string;
  buttons: Array<{ pressed: boolean; value: number }>;
  axes: number[];
  canRumble: boolean;
}

interface Tally {
  counts: number[];
  before: boolean[];
  stamps: number[];
  tested: boolean[];
  /** The pad's signature when it was last read: a change means new data, for the update rate. */
  last: string;
}

type RumbleActuator = {
  playEffect: (type: string, params: Record<string, number>) => Promise<string>;
};

const DEADZONES = Array.from({ length: Math.round(MAX_DEADZONE * 20) + 1 }, (_, step) => step / 20);

/** What the page needs from a Gamepad, copied so React state never holds the live object. */
function readPad(pad: Gamepad): Pad {
  const actuator = (pad as Gamepad & { vibrationActuator?: Partial<RumbleActuator> | null })
    .vibrationActuator;
  return {
    index: pad.index,
    id: pad.id,
    mapping: pad.mapping,
    buttons: pad.buttons.map((button) => ({ pressed: button.pressed, value: button.value })),
    axes: [...pad.axes],
    canRumble: typeof actuator?.playEffect === "function",
  };
}

/** A short text that changes whenever anything the page shows changes. */
const signature = (pads: readonly Pad[]) =>
  pads
    .map(
      (pad) =>
        `${pad.index}:${pad.id}:${pad.buttons.map((b) => `${b.pressed ? 1 : 0}${b.value.toFixed(3)}`).join(",")}:${pad.axes.map((a) => a.toFixed(3)).join(",")}`,
    )
    .join("|");

/** The colour classes of a button: held, pressed before, or not yet pressed. */
const tone = (held: boolean, tested: boolean) =>
  held
    ? "fill-brand stroke-brand"
    : tested
      ? "fill-success-soft stroke-success"
      : "fill-surface-raised stroke-border-strong";

const label = (held: boolean) => (held ? "fill-brand-fg" : "fill-fg");

export default function ToolUi() {
  const [status, setStatus] = useState<Status>("waiting");
  const [pads, setPads] = useState<Pad[]>([]);
  const [chosen, setChosen] = useState(0);
  const [deadzone, setDeadzone] = useState(DEFAULT_DEADZONE);
  const [rates, setRates] = useState<Record<number, number | null>>({});
  const [tallies, setTallies] = useState<Record<number, { counts: number[]; tested: boolean[] }>>(
    {},
  );
  const [drift, setDrift] = useState<Record<StickId, DriftReport | null> | null>(null);
  const [measuring, setMeasuring] = useState(false);
  const [rumble, setRumble] = useState("");
  const tally = useRef<Record<number, Tally>>({});
  const driftSamples = useRef<Record<StickId, Array<[number, number]>> | null>(null);
  const driftTimer = useRef(0);
  const chosenRef = useRef(0);
  chosenRef.current = chosen;

  useEffect(() => {
    if (typeof navigator.getGamepads !== "function") {
      setStatus("unsupported");
      return;
    }
    let frame = 0;
    let last = "";
    let lastRates = 0;
    const tick = () => {
      let found: Pad[];
      try {
        found = Array.from(navigator.getGamepads())
          .filter((pad): pad is Gamepad => pad !== null && pad.connected !== false)
          .map(readPad);
      } catch (caught) {
        setStatus(
          caught instanceof DOMException && caught.name === "SecurityError"
            ? "blocked"
            : "unsupported",
        );
        return;
      }
      const now = performance.now();
      for (const pad of found) {
        const held = pad.buttons.map((button) => button.pressed);
        const own = tally.current[pad.index] ?? {
          counts: [],
          before: [],
          stamps: [],
          tested: [],
          last: "",
        };
        const moved = signature([pad]);
        tally.current[pad.index] = {
          counts: countPresses(own.counts, own.before, held),
          before: held,
          stamps: moved !== own.last ? addStamp(own.stamps, now) : own.stamps,
          tested: held.map((down, index) => down || own.tested[index] === true),
          last: moved,
        };
      }
      const samples = driftSamples.current;
      const target = found.find((pad) => pad.index === chosenRef.current) ?? found[0];
      if (samples && target) {
        for (const stick of STICKS) {
          samples[stick.id].push([target.axes[stick.x] ?? 0, target.axes[stick.y] ?? 0]);
        }
      }
      const shown = signature(found);
      if (shown !== last) {
        last = shown;
        setPads(found);
        setStatus(found.length > 0 ? "connected" : "waiting");
        setTallies(
          Object.fromEntries(
            found.map((pad) => {
              const own = tally.current[pad.index];
              return [pad.index, { counts: own?.counts ?? [], tested: own?.tested ?? [] }];
            }),
          ),
        );
      }
      if (now - lastRates > 500) {
        lastRates = now;
        setRates(
          Object.fromEntries(
            found.map((pad) => [pad.index, updateRate(tally.current[pad.index]?.stamps ?? [])]),
          ),
        );
      }
      frame = window.requestAnimationFrame(tick);
    };
    frame = window.requestAnimationFrame(tick);
    return () => {
      window.cancelAnimationFrame(frame);
      window.clearTimeout(driftTimer.current);
    };
  }, []);

  const pad = pads.find((one) => one.index === chosen) ?? pads[0];
  const standard = pad?.mapping === "standard";
  const own = pad ? tallies[pad.index] : undefined;
  const held = (index: number) => pad?.buttons[index]?.pressed === true;
  const tested = (index: number) => own?.tested[index] === true;
  const value = (index: number) => pad?.buttons[index]?.value ?? 0;

  const measureDrift = () => {
    setDrift(null);
    setMeasuring(true);
    driftSamples.current = { left: [], right: [] };
    driftTimer.current = window.setTimeout(() => {
      const samples = driftSamples.current;
      driftSamples.current = null;
      setMeasuring(false);
      if (samples) {
        setDrift({ left: driftReport(samples.left), right: driftReport(samples.right) });
      }
    }, DRIFT_TEST_MS);
  };

  const testRumble = async () => {
    setRumble("");
    const live = pad ? navigator.getGamepads()[pad.index] : null;
    const actuator = (live as (Gamepad & { vibrationActuator?: RumbleActuator | null }) | null)
      ?.vibrationActuator;
    if (!actuator) {
      setRumble(MESSAGES.rumbleFailed);
      return;
    }
    try {
      const result = await actuator.playEffect("dual-rumble", {
        startDelay: 0,
        duration: 1000,
        weakMagnitude: 1,
        strongMagnitude: 1,
      });
      setRumble(
        result === "complete"
          ? "The rumble ran for one second. If you felt nothing, the controller's motors may not work."
          : "The rumble was stopped early.",
      );
    } catch {
      setRumble(MESSAGES.rumbleFailed);
    }
  };

  // The one setting is there in every state, so it can be chosen before the first press.
  const cannotRead = status === "unsupported" || status === "blocked";
  const deadzoneSelect = (
    <Select
      id="gamepad-tester-deadzone"
      label="Dead zone to draw"
      hint="The dashed circle. Inside it, a game treats the stick as centred."
      value={String(deadzone)}
      disabled={cannotRead}
      onChange={(event) => setDeadzone(Number(event.target.value))}
    >
      {DEADZONES.map((zone) => (
        <option key={zone} value={zone}>
          {percentText(zone)}
        </option>
      ))}
    </Select>
  );

  if (cannotRead) {
    return (
      <div id="gamepad-tester-workspace" data-state={status} className="grid gap-4">
        <Alert tone="warning" title="Controllers cannot be read here" id="gamepad-tester-problem">
          {status === "blocked" ? MESSAGES.blocked : MESSAGES.notSupported}
        </Alert>
        <div className="grid gap-4 sm:grid-cols-2">{deadzoneSelect}</div>
      </div>
    );
  }

  if (!pad) {
    return (
      <div id="gamepad-tester-workspace" data-state="waiting" className="grid gap-4">
        <Alert tone="info" title="Press any button on your controller">
          Connect it by USB or Bluetooth, then press a button: browsers show a controller to a page
          only after that. Nothing is sent anywhere.
        </Alert>
        <div className="grid gap-4 sm:grid-cols-2">{deadzoneSelect}</div>
      </div>
    );
  }

  const name = parseId(pad.id);
  const pressedNow = pad.buttons
    .map((button, index) => (button.pressed ? buttonName(index, standard) : ""))
    .filter(Boolean);
  // Words go in a list, figures in the stat grid, whose large type suits short numbers.
  const about = [
    { id: "name", label: "Controller", value: name.name },
    ...(name.vendor
      ? [{ id: "usb", label: "USB vendor and product", value: `${name.vendor}:${name.product}` }]
      : []),
    { id: "layout", label: "Layout", value: layoutText(pad.mapping) },
    {
      id: "rumble",
      label: "Rumble",
      value: pad.canRumble ? "Available" : "Not offered by this browser",
    },
  ];
  const figures = [
    { id: "buttons", label: "Buttons", value: String(pad.buttons.length) },
    { id: "axes", label: "Axes", value: String(pad.axes.length) },
    {
      id: "rate",
      label: "Updates per second, while a stick moves",
      value: rateText(rates[pad.index] ?? null),
    },
  ];

  const stick = (id: StickId, cx: number, cy: number) => {
    const spec = STICKS.find((one) => one.id === id);
    if (!spec) return null;
    const x = pad.axes[spec.x] ?? 0;
    const y = pad.axes[spec.y] ?? 0;
    const reach = 30;
    return (
      <g data-stick={id}>
        <circle
          cx={cx}
          cy={cy}
          r={reach}
          className="fill-surface-sunken stroke-border-strong"
          strokeWidth={2}
        />
        <circle
          cx={cx}
          cy={cy}
          r={reach * deadzone}
          className="fill-none stroke-fg-muted"
          strokeDasharray="3 3"
          strokeWidth={1}
        />
        <circle
          cx={cx + Math.max(-1.2, Math.min(1.2, x)) * reach}
          cy={cy + Math.max(-1.2, Math.min(1.2, y)) * reach}
          r={9}
          className={tone(held(spec.press), tested(spec.press))}
          strokeWidth={2}
        />
      </g>
    );
  };

  const trigger = (index: number, x: number) => (
    <g data-button={index}>
      <rect
        x={x}
        y={12}
        width={70}
        height={26}
        rx={6}
        className="fill-surface-raised stroke-border-strong"
        strokeWidth={2}
      />
      <rect
        x={x}
        y={12 + 26 * (1 - value(index))}
        width={70}
        height={26 * value(index)}
        rx={6}
        className={held(index) ? "fill-brand" : "fill-success-soft"}
      />
      <text x={x + 35} y={29} textAnchor="middle" fontSize={11} className="fill-fg">
        {index === 6 ? "LT" : "RT"} {percentText(value(index))}
      </text>
    </g>
  );

  const roundButton = (index: number, cx: number, cy: number, text: string, r = 13, size = 11) => (
    <g data-button={index}>
      <circle cx={cx} cy={cy} r={r} className={tone(held(index), tested(index))} strokeWidth={2} />
      <text
        x={cx}
        y={cy + size / 3}
        textAnchor="middle"
        fontSize={size}
        className={label(held(index))}
      >
        {text}
      </text>
    </g>
  );

  const boxButton = (
    index: number,
    x: number,
    y: number,
    w: number,
    h: number,
    text: string,
    size = 11,
  ) => (
    <g data-button={index}>
      <rect
        x={x}
        y={y}
        width={w}
        height={h}
        rx={5}
        className={tone(held(index), tested(index))}
        strokeWidth={2}
      />
      <text
        x={x + w / 2}
        y={y + h / 2 + size / 3}
        textAnchor="middle"
        fontSize={size}
        className={label(held(index))}
      >
        {text}
      </text>
    </g>
  );

  return (
    <div id="gamepad-tester-workspace" data-state="connected" className="grid gap-4">
      <div className="grid gap-4 sm:grid-cols-2">
        {pads.length > 1 && (
          <Select
            id="gamepad-tester-controller"
            label="Controller"
            value={String(pad.index)}
            onChange={(event) => setChosen(Number(event.target.value))}
          >
            {pads.map((one) => (
              <option key={one.index} value={one.index}>
                {`${one.index + 1}. ${parseId(one.id).name}`}
              </option>
            ))}
          </Select>
        )}
        {deadzoneSelect}
      </div>

      {standard ? (
        <svg
          id="gamepad-tester-drawing"
          viewBox="0 0 480 270"
          role="img"
          aria-label="Your controller: buttons light up while held and turn green once tested; each stick's dot shows where it points"
          className="w-full max-w-xl justify-self-center"
        >
          <rect
            x={40}
            y={68}
            width={400}
            height={170}
            rx={80}
            className="fill-surface-sunken stroke-border"
            strokeWidth={2}
          />
          {trigger(6, 60)}
          {trigger(7, 350)}
          {boxButton(4, 55, 46, 90, 18, "LB")}
          {boxButton(5, 335, 46, 90, 18, "RB")}
          {stick("left", 135, 125)}
          {stick("right", 290, 190)}
          {boxButton(12, 178, 158, 24, 24, "▲")}
          {boxButton(13, 178, 206, 24, 24, "▼")}
          {boxButton(14, 154, 182, 24, 24, "◀")}
          {boxButton(15, 202, 182, 24, 24, "▶")}
          {boxButton(8, 196, 96, 36, 16, "View", 8)}
          {boxButton(9, 248, 96, 36, 16, "Menu", 8)}
          {roundButton(16, 240, 135, "Home", 14, 7)}
          {roundButton(3, 350, 98, "Y")}
          {roundButton(0, 350, 150, "A")}
          {roundButton(2, 324, 124, "X")}
          {roundButton(1, 376, 124, "B")}
        </svg>
      ) : (
        <Alert tone="info" title="Shown as a list">
          The browser does not map this controller to the standard layout, so its buttons and axes
          are listed by number below.
        </Alert>
      )}

      <p className="text-sm font-semibold" id="gamepad-tester-pressed">
        {pressedNow.length > 0 ? `Pressed now: ${pressedNow.join(", ")}` : "No button pressed"}
      </p>

      <div id="gamepad-tester-facts" className="grid gap-3">
        <dl className="grid gap-x-4 gap-y-1 text-sm sm:grid-cols-[auto_1fr]">
          {about.map((item) => (
            <div key={item.id} data-stat={item.id} className="contents">
              <dt className="text-fg-muted">{item.label}</dt>
              <dd>{item.value}</dd>
            </div>
          ))}
        </dl>
        <StatGrid items={figures} />
      </div>

      {standard && (
        <div className="grid gap-4 sm:grid-cols-2" id="gamepad-tester-sticks">
          {STICKS.map((spec) => {
            const x = pad.axes[spec.x] ?? 0;
            const y = pad.axes[spec.y] ?? 0;
            const after = applyDeadzone(x, y, deadzone);
            return (
              <div key={spec.id} data-stick-facts={spec.id}>
                <p className="mb-1 text-sm font-medium">{spec.label}</p>
                <StatGrid
                  items={[
                    { id: "x", label: "X", value: axisText(x) },
                    { id: "y", label: "Y", value: axisText(y) },
                    { id: "distance", label: "From centre", value: percentText(magnitude(x, y)) },
                    {
                      id: "after",
                      label: "After the dead zone",
                      value: percentText(magnitude(after.x, after.y)),
                    },
                  ]}
                />
              </div>
            );
          })}
        </div>
      )}

      <div className="ni-workspace__actions">
        {standard && (
          <Button id="gamepad-tester-drift" disabled={measuring} onClick={measureDrift}>
            {measuring ? "Measuring…" : "Measure stick drift"}
          </Button>
        )}
        {pad.canRumble && (
          <Button id="gamepad-tester-rumble" onClick={() => void testRumble()}>
            Test rumble
          </Button>
        )}
      </div>

      {measuring && (
        <p className="text-sm" role="status" id="gamepad-tester-measuring">
          Let go of both sticks and keep the controller still for three seconds.
        </p>
      )}

      {drift && (
        <ul className="grid gap-1 text-sm" id="gamepad-tester-drift-result" aria-live="polite">
          {STICKS.map((spec) => {
            const report = drift[spec.id];
            return (
              <li
                key={spec.id}
                data-drift={spec.id}
                data-drifting={report?.drifting ? "yes" : "no"}
              >
                <strong>{spec.label}:</strong> {report ? driftText(report) : "No readings."}
              </li>
            );
          })}
        </ul>
      )}

      {rumble && (
        <p className="text-sm" role="status" id="gamepad-tester-rumble-result">
          {rumble}
        </p>
      )}

      <details className="text-sm" open={!standard}>
        <summary className="cursor-pointer font-medium">Every button and axis</summary>
        <ol className="mt-2 grid gap-0.5 font-mono sm:grid-cols-2" id="gamepad-tester-list">
          {pad.buttons.map((button, index) => (
            <li key={`b${buttonName(index, standard)}`} data-list-button={index}>
              {buttonName(index, standard)}: {button.pressed ? "down" : "up"}
              {button.value > 0 && button.value < 1 ? `, ${percentText(button.value)}` : ""}
              {`, pressed ${own?.counts[index] ?? 0} ${(own?.counts[index] ?? 0) === 1 ? "time" : "times"}`}
            </li>
          ))}
          {pad.axes.map((axis, index) => (
            <li key={`a${axisName(index, standard)}`} data-list-axis={index}>
              {axisName(index, standard)}: {axisText(axis)}
            </li>
          ))}
        </ol>
      </details>
    </div>
  );
}
