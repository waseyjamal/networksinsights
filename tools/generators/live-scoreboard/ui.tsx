import {
  Alert,
  Button,
  Input,
  Kbd,
  openDeviceStore,
  type Ring,
  SavedWorkBar,
  Select,
  Switch,
  useFullScreen,
  useNow,
  useRinger,
  useSavedWork,
  useScreenOn,
} from "@ui";
import { BigScreen, useSecondScreen } from "@ui/big-screen";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Board, sidesOf } from "./board";
import {
  addCounter,
  addPoints,
  BADMINTON,
  type Ball,
  bowl,
  clockEnded,
  clockRuns,
  closeInnings,
  cricketOver,
  emptyMatch,
  endsAt,
  hasBegun,
  inningsOver,
  LIMITS,
  type Match,
  matchWinner,
  newMatch,
  nextPart,
  type Rules,
  readMatch,
  resetClock,
  type Side,
  SPORT_IDS,
  SPORTS,
  type SportId,
  secondInnings,
  setServer,
  setWinner,
  shiftClock,
  shortEndsAt,
  spokenScore,
  startShort,
  toggleClock,
  VERSION,
  withTeam,
} from "./logic";

// The workspace of Live Scoreboard: the board, the buttons that change it, and the match's own names
// and rules. The match is kept in this browser (ADR 0086), can fill the screen, and can be shown in a
// second window for a projector while the buttons stay here (ADR 0104).

const STAGE = "live-scoreboard-stage";
const CLOCKS = { none: "No clock", up: "Counts up", down: "Counts down" } as const;

const isBusy = (event: KeyboardEvent) =>
  event.ctrlKey ||
  event.metaKey ||
  event.altKey ||
  event.repeat ||
  (event.target instanceof Element &&
    event.target.closest("input, select, textarea, [contenteditable]") !== null);

const fileName = (match: Match) => match.title.trim() || "scoreboard";

/** A whole number the visitor types; it counts as soon as it is one this rule can have. */
function Count({
  id,
  label,
  hint,
  value,
  min,
  max,
  onCount,
}: {
  id: string;
  label: string;
  hint?: string;
  value: number;
  min: number;
  max: number;
  onCount: (value: number) => void;
}) {
  const [typed, setTyped] = useState<string | null>(null);
  const good = (text: string) =>
    /^\d{1,4}$/.test(text) && Number(text) >= min && Number(text) <= max;
  return (
    <Input
      id={id}
      label={label}
      hint={hint}
      inputMode="numeric"
      maxLength={4}
      value={typed ?? String(value)}
      error={
        typed !== null && !good(typed) ? `Type a whole number from ${min} to ${max}.` : undefined
      }
      onChange={(event) => {
        const text = event.target.value.trim();
        setTyped(text);
        if (good(text)) onCount(Number(text));
      }}
      onBlur={() => setTyped(null)}
    />
  );
}

const CRICKET_KEYS: Record<string, Ball> = {
  w: { kind: "wicket" },
  d: { kind: "wide" },
  n: { kind: "noball" },
  e: { kind: "extra" },
};

export default function ToolUi() {
  const store = useMemo(() => openDeviceStore("live-scoreboard"), []);
  const {
    work: match,
    change,
    ready,
    bar,
  } = useSavedWork<Match>({
    store,
    tool: "live-scoreboard",
    version: VERSION,
    empty: emptyMatch,
    read: readMatch,
    fileName,
  });
  const [filled, setFilled] = useState(false);
  const [bare, setBare] = useState(false);
  const [sound, setSound] = useState(true);
  const [beep, setBeep] = useState(0);
  const latest = useRef(match);
  latest.current = match;
  const { kind, adds, counters, part, short } = SPORTS[match.sport];

  const press = useCallback(
    (key: string) => {
      const now = Date.now();
      const current = latest.current;
      const sport = SPORTS[current.sport];
      const letter = key.toLowerCase();
      if (letter === "z") bar.onUndo();
      else if (letter === "b") setBeep(now);
      else if (sport.kind === "cricket") {
        const runs = /^[0-6]$/.test(letter) ? Number(letter) : null;
        const ball = runs === null ? CRICKET_KEYS[letter] : ({ kind: "runs", runs } as const);
        if (ball) change(bowl(current, ball));
      } else if (letter === "t") change(toggleClock(current, now));
      else if (letter === "r" && sport.short?.seconds[0])
        change(startShort(current, sport.short.seconds[0], now));
      else {
        const left = ["q", "w", "e"].indexOf(letter);
        const right = ["i", "o", "p"].indexOf(letter);
        const points = sport.adds[Math.max(left, right)];
        const side = sidesOf(current)[left >= 0 ? 0 : 1];
        if (points) change(addPoints(current, side, points));
      }
    },
    [change, bar],
  );

  const screen = useSecondScreen<Match>({
    tool: "live-scoreboard",
    version: VERSION,
    state: match,
    ready,
    onKey: press,
  });
  const seen = screen.isScreen ? screen.shown : match;
  const [clock] = useNow(50, seen !== null && seen.startedAt !== null);
  const now = clock ?? 0;
  const full = useFullScreen(STAGE);
  const awake = useScreenOn(filled || screen.isScreen);
  const ringer = useRinger();

  const pressed = useRef(press);
  pressed.current = press;
  useEffect(() => {
    if (screen.isScreen) return;
    const listen = (event: KeyboardEvent) => {
      if (!isBusy(event) && event.key.length === 1) pressed.current(event.key);
    };
    document.addEventListener("keydown", listen);
    return () => document.removeEventListener("keydown", listen);
  }, [screen.isScreen]);

  const { set } = ringer;
  const [end, shortEnd] = [endsAt(match), shortEndsAt(match)];
  // biome-ignore lint/correctness/useExhaustiveDependencies: set again on every tick, as the ringer asks
  useEffect(() => {
    if (screen.isScreen) return;
    const rings: Ring[] = [];
    const ring = (key: string, at: number, ms: number, id: Ring["sound"]) =>
      at + ms > Date.now() && rings.push({ key: `${key}-${at}`, at, ms, sound: id, gain: 1 });
    if (sound && end !== null) ring("end", end, 2000, "bell");
    if (sound && shortEnd !== null) ring("short", shortEnd, 800, "beeps");
    if (beep > 0) ring("beep", beep, 800, "beeps");
    set(rings);
  }, [set, end, shortEnd, sound, beep, now, screen.isScreen]);
  // The ringer rests once the last sound is over, also while no clock runs.
  useEffect(() => {
    if (beep === 0) return;
    const timer = setTimeout(() => setBeep(0), 1000);
    return () => clearTimeout(timer);
  }, [beep]);

  const rule = (key: string, next: Partial<Rules>) =>
    change({ ...match, rules: { ...match.rules, ...next } }, key);
  const runs = clockRuns(match, now);
  const hasClock = kind === "points" && match.rules.clock !== "none";
  const over = kind === "sets" ? matchWinner(match) !== null : cricketOver(match);
  const nameOf = (side: Side) =>
    match.teams[side].name || (side === 0 ? "first team" : "second team");

  const undo = (
    <Button size="sm" disabled={!bar.canUndo} onClick={bar.onUndo}>
      Undo
    </Button>
  );

  const ball = (words: string, one: Ball, label?: string) => (
    <Button
      key={words}
      className="min-w-12"
      disabled={!ready || inningsOver(match)}
      aria-label={label}
      onClick={() => change(bowl(match, one))}
    >
      {words}
    </Button>
  );

  /** The buttons that are pressed during the match, in the page and on the full screen. */
  const play = (
    <>
      {kind === "cricket" ? (
        <div className="flex flex-wrap justify-center gap-2">
          {[0, 1, 2, 3, 4, 5, 6].map((count) =>
            ball(String(count), { kind: "runs", runs: count }, `${count} runs`),
          )}
          {ball("Wicket", { kind: "wicket" })}
          {ball("Wide", { kind: "wide" })}
          {ball("No-ball", { kind: "noball" })}
          {ball("+1 run, no ball", { kind: "extra" })}
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-3">
          {sidesOf(match).map((side, place) => (
            <div key={side} className="flex flex-wrap items-center justify-center gap-2">
              {adds.map((points) => (
                <Button
                  key={points}
                  size="lg"
                  variant="primary"
                  className="min-w-14 flex-1"
                  id={`live-scoreboard-add-${place}-${points}${filled ? "-big" : ""}`}
                  aria-label={`+${points} for ${nameOf(side)}`}
                  disabled={!ready || setWinner(match) !== null}
                  onClick={() => change(addPoints(match, side, points))}
                >
                  {`+${points}`}
                </Button>
              ))}
              <Button
                aria-label={`−1 for ${nameOf(side)}`}
                disabled={!ready || match.teams[side].score === 0}
                onClick={() => change(addPoints(match, side, -1))}
              >
                −1
              </Button>
            </div>
          ))}
        </div>
      )}
      <div className="flex flex-wrap items-center justify-center gap-2">
        {hasClock && (
          <Button
            id={`live-scoreboard-clock-toggle${filled ? "-big" : ""}`}
            variant="primary"
            disabled={!ready || clockEnded(match, now)}
            onClick={() => change(toggleClock(match, Date.now()))}
          >
            {runs ? "Stop the clock" : "Start the clock"}
          </Button>
        )}
        {hasClock &&
          short?.seconds.map((seconds) => (
            <Button
              key={seconds}
              disabled={!ready}
              onClick={() => change(startShort(match, seconds, Date.now()))}
            >
              {`${short.name} ${seconds}`}
            </Button>
          ))}
        {kind === "sets" && setWinner(match) !== null && !over && (
          <Button variant="primary" onClick={() => change(nextPart(match))}>
            {`Next ${part.toLowerCase()}`}
          </Button>
        )}
        {kind === "cricket" && match.part === 1 && inningsOver(match) && (
          <Button variant="primary" onClick={() => change(secondInnings(match))}>
            Start the 2nd innings
          </Button>
        )}
        <Button size="sm" disabled={!ready} onClick={() => setBeep(Date.now())}>
          Beep
        </Button>
        {undo}
      </div>
    </>
  );

  if (screen.isScreen) {
    return (
      <BigScreen id={STAGE} label="Scoreboard" filled fullScreen={false}>
        {seen ? (
          <Board match={seen} now={now} big />
        ) : (
          <p className="p-6 text-center">
            Waiting for the first window. Keep the scoreboard open there.
          </p>
        )}
        {full.supported && !full.active && (
          <Button size="sm" className="absolute right-2 bottom-2" onClick={full.toggle}>
            Full screen
          </Button>
        )}
      </BigScreen>
    );
  }

  return (
    <>
      <div className="grid items-start gap-4 sm:grid-cols-2">
        <Select
          id="live-scoreboard-sport"
          label="Sport"
          disabled={!ready}
          value={match.sport}
          onChange={(event) => change(newMatch(event.target.value as SportId, match))}
        >
          {SPORT_IDS.map((id) => (
            <option key={id} value={id}>
              {SPORTS[id].name}
            </option>
          ))}
        </Select>
        <Input
          id="live-scoreboard-title-text"
          label="Title, if you want one"
          maxLength={LIMITS.title}
          autoComplete="off"
          disabled={!ready}
          value={match.title}
          onChange={(event) => change({ ...match, title: event.target.value }, "title")}
        />
        {([0, 1] as const).map((side) => (
          <div key={side} className="grid grid-cols-[minmax(0,1fr)_4rem] items-end gap-2">
            <Input
              id={`live-scoreboard-name-${side}`}
              label={side === 0 ? "First team or player" : "Second team or player"}
              maxLength={LIMITS.name}
              autoComplete="off"
              disabled={!ready}
              value={match.teams[side].name}
              onChange={(event) =>
                change(withTeam(match, side, { name: event.target.value }), `name-${side}`)
              }
            />
            <Input
              id={`live-scoreboard-color-${side}`}
              label="Colour"
              type="color"
              className="p-1"
              disabled={!ready}
              value={match.teams[side].color}
              onChange={(event) =>
                change(withTeam(match, side, { color: event.target.value }), `color-${side}`)
              }
            />
          </div>
        ))}
      </div>

      <BigScreen
        id={STAGE}
        label="Scoreboard"
        filled={filled}
        onLeave={() => setFilled(false)}
        className={filled ? "relative" : "relative mx-auto max-w-2xl"}
      >
        <div className={filled ? "flex h-full flex-col" : undefined}>
          <div className={filled ? "min-h-0 flex-1 [container-type:size]" : undefined}>
            <Board match={match} now={now} big={filled} />
          </div>
          {filled && (
            <div className="grid gap-2 border-border border-t bg-surface p-2">
              {!bare && play}
              <div className="flex flex-wrap justify-center gap-2">
                <Button size="sm" onClick={() => setBare(!bare)}>
                  {bare ? "Show the buttons" : "Hide the buttons"}
                </Button>
                <Button size="sm" id="live-scoreboard-leave" onClick={() => setFilled(false)}>
                  Close the big screen
                </Button>
              </div>
            </div>
          )}
        </div>
      </BigScreen>
      <p className="sr-only" role="status">
        {ready && hasBegun(match) ? spokenScore(match) : ""}
      </p>

      {!filled && <div className="grid gap-4">{play}</div>}

      <div className="ni-workspace__actions">
        <Button id={`${STAGE}-toggle`} disabled={!ready} onClick={() => setFilled(true)}>
          Big screen
        </Button>
        <Button disabled={!ready} onClick={screen.open}>
          Second window for a projector
        </Button>
        <Button disabled={!ready} onClick={() => change({ ...match, swapped: !match.swapped })}>
          Change ends
        </Button>
        <Button
          disabled={!ready || !hasBegun(match)}
          onClick={() => change(newMatch(match.sport, match, match.rules))}
        >
          New match
        </Button>
      </div>
      {screen.blocked && (
        <Alert tone="warning">
          Your browser did not open the second window. Allow pop-up windows for this site, then
          press the button again.
        </Alert>
      )}
      {screen.windows > 0 && (
        <p className="text-sm text-fg-muted" id="live-scoreboard-windows">
          The second window is open. Move it to the projector and press Full screen there. The
          buttons stay here.
        </p>
      )}
      {filled && awake === "refused" && (
        <p className="text-sm text-fg-muted">This device may turn its screen off by itself.</p>
      )}
      {ringer.sound !== "ok" && (hasClock || beep > 0) && (
        <p className="text-sm text-fg-muted" role="status">
          This browser is not playing sound, so the end of the time is only shown.
        </p>
      )}

      <details id="live-scoreboard-more">
        <summary className="cursor-pointer font-medium">Rules and corrections</summary>
        <div className="mt-4 grid gap-4">
          <div className="grid items-start gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {kind === "points" && (
              <>
                <Select
                  id="live-scoreboard-clock-kind"
                  label="Match clock"
                  value={match.rules.clock}
                  onChange={(event) => {
                    const next = event.target.value as Rules["clock"];
                    change(resetClock({ ...match, rules: { ...match.rules, clock: next } }));
                  }}
                >
                  {Object.entries(CLOCKS).map(([value, name]) => (
                    <option key={value} value={value}>
                      {name}
                    </option>
                  ))}
                </Select>
                <Count
                  id="live-scoreboard-minutes"
                  label={`Minutes in a ${part.toLowerCase()}`}
                  value={match.rules.minutes}
                  min={1}
                  max={LIMITS.minutes}
                  onCount={(minutes) => rule("minutes", { minutes })}
                />
                <Count
                  id="live-scoreboard-parts"
                  label={`How many ${part === "Half" ? "halves" : `${part.toLowerCase()}s`}`}
                  value={match.rules.parts}
                  min={1}
                  max={LIMITS.parts}
                  onCount={(parts) => rule("parts", { parts })}
                />
              </>
            )}
            {match.sport === "badminton" && (
              <Select
                id="live-scoreboard-badminton"
                label="Points in a game"
                hint="15 is the world federation's standard from 4 January 2027."
                value={match.rules.points === 21 ? "21" : "15"}
                onChange={(event) =>
                  rule("points", BADMINTON[event.target.value as keyof typeof BADMINTON])
                }
              >
                <option value="15">15, at most 21</option>
                <option value="21">21, at most 30</option>
              </Select>
            )}
            {kind === "sets" && (
              <Select
                id="live-scoreboard-best"
                label="Match"
                value={match.rules.bestOf}
                onChange={(event) => rule("best", { bestOf: Number(event.target.value) })}
              >
                {[1, 3, 5, 7].map((count) => (
                  <option key={count} value={count}>
                    {count === 1 ? `One ${part.toLowerCase()}` : `Best of ${count}`}
                  </option>
                ))}
              </Select>
            )}
            {kind === "sets" && match.sport !== "badminton" && (
              <>
                <Count
                  id="live-scoreboard-points"
                  label={`Points in a ${part.toLowerCase()}`}
                  value={match.rules.points}
                  min={1}
                  max={LIMITS.points}
                  onCount={(points) => rule("points", { points })}
                />
                <Count
                  id="live-scoreboard-last"
                  label={`Points in the last ${part.toLowerCase()}`}
                  value={match.rules.lastPoints}
                  min={1}
                  max={LIMITS.points}
                  onCount={(lastPoints) => rule("last", { lastPoints })}
                />
              </>
            )}
            {kind === "cricket" && (
              <>
                <Count
                  id="live-scoreboard-overs"
                  label="Overs in an innings"
                  hint="0 for no limit."
                  value={match.rules.overs}
                  min={0}
                  max={LIMITS.overs}
                  onCount={(overs) => rule("overs", { overs })}
                />
                <Count
                  id="live-scoreboard-players"
                  label="Players in a team"
                  value={match.rules.players}
                  min={2}
                  max={LIMITS.players}
                  onCount={(players) => rule("players", { players })}
                />
              </>
            )}
            {(kind === "sets" || (kind === "cricket" && !hasBegun(match))) && (
              <Select
                id="live-scoreboard-serving"
                label={kind === "sets" ? "Who serves" : "Who bats first"}
                value={match.serving}
                onChange={(event) => change(setServer(match, event.target.value === "1" ? 1 : 0))}
              >
                {([0, 1] as const).map((side) => (
                  <option key={side} value={side}>
                    {match.teams[side].name || (side === 0 ? "First team" : "Second team")}
                  </option>
                ))}
              </Select>
            )}
          </div>
          <div className="flex flex-wrap gap-2">
            {hasClock && (
              <>
                {(
                  [
                    ["− 1 minute", -60_000],
                    ["− 1 second", -1000],
                    ["+ 1 second", 1000],
                    ["+ 1 minute", 60_000],
                  ] as const
                ).map(([words, ms]) => (
                  <Button
                    key={words}
                    size="sm"
                    onClick={() => change(shiftClock(match, ms, Date.now()), `shift-${ms}`)}
                  >
                    {words}
                  </Button>
                ))}
                <Button size="sm" onClick={() => change(resetClock(match))}>
                  Clock to its start
                </Button>
              </>
            )}
            {kind === "points" && (
              <Button
                size="sm"
                id="live-scoreboard-next"
                disabled={match.part >= LIMITS.parts}
                onClick={() => change(nextPart(match))}
              >
                {`Next ${part.toLowerCase()}`}
              </Button>
            )}
            {kind === "cricket" && !inningsOver(match) && (
              <Button size="sm" onClick={() => change(closeInnings(match))}>
                End this innings
              </Button>
            )}
          </div>
          {hasClock && (
            <Switch
              id="live-scoreboard-sound"
              label="Sound when the time is up"
              checked={sound}
              onChange={(event) => setSound(event.target.checked)}
            />
          )}
        </div>
      </details>

      {counters.length > 0 && (
        <div className="grid grid-cols-2 gap-3">
          {sidesOf(match).map((side) => (
            <div key={side} className="grid content-start gap-2">
              <p className="break-words font-medium text-sm" dir="auto">
                {nameOf(side)}
              </p>
              {counters.map((name, index) => (
                <div key={name} className="flex flex-wrap items-center gap-2 text-sm">
                  <Button
                    size="sm"
                    aria-label={`− ${name}, ${nameOf(side)}`}
                    disabled={!ready || match.teams[side].counters[index] === 0}
                    onClick={() => change(addCounter(match, side, index, -1))}
                  >
                    −
                  </Button>
                  <Button
                    size="sm"
                    aria-label={`+ ${name}, ${nameOf(side)}`}
                    disabled={!ready}
                    onClick={() => change(addCounter(match, side, index, 1))}
                  >
                    +
                  </Button>
                  <span>{`${name} ${match.teams[side].counters[index] ?? 0}`}</span>
                </div>
              ))}
            </div>
          ))}
        </div>
      )}

      <p className="text-sm text-fg-muted" id="live-scoreboard-keys">
        {kind === "cricket" ? (
          <>
            Keys: <Kbd>0</Kbd> to <Kbd>6</Kbd> runs, <Kbd>W</Kbd> wicket, <Kbd>D</Kbd> wide,{" "}
            <Kbd>N</Kbd> no-ball, <Kbd>E</Kbd> one more run, <Kbd>B</Kbd> beep, <Kbd>Z</Kbd> undo.
          </>
        ) : (
          <>
            Keys: <Kbd>Q</Kbd> {adds.length > 1 && <Kbd>W</Kbd>} {adds.length > 2 && <Kbd>E</Kbd>}{" "}
            for the team on the left, <Kbd>I</Kbd> {adds.length > 1 && <Kbd>O</Kbd>}{" "}
            {adds.length > 2 && <Kbd>P</Kbd>} for the one on the right,{" "}
            {hasClock && (
              <>
                <Kbd>T</Kbd> clock,{" "}
              </>
            )}
            {hasClock && short && (
              <>
                <Kbd>R</Kbd> {short.name.toLowerCase()},{" "}
              </>
            )}
            <Kbd>B</Kbd> beep, <Kbd>Z</Kbd> undo.
          </>
        )}
      </p>

      <SavedWorkBar id="live-scoreboard-work" what="scoreboard" state={bar} />
    </>
  );
}
