import { Badge, Button, Input, Select, StatGrid, saveFile } from "@ui";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  addFlips,
  EMPTY_TALLY,
  flip,
  headsOdds,
  MATCHES,
  MAX_FLIPS,
  MAX_NAME,
  MAX_ROUNDS,
  matchWinner,
  percent,
  type Round,
  roundsCsv,
  type Side,
  sideNames,
  streakOdds,
  type Tally,
  unevenOdds,
  wholeNumber,
} from "./logic";

// The workspace of Coin Flip: the coin, free flips or a best-of match, the last round, the tally of
// the visit, the odds and the history. The sides come from crypto.getRandomValues before the coin
// moves; the animation only shows the last one. Nothing is stored: a reload starts afresh.

const TURN_MS = 700;
/** Flips written out one by one under the coin; longer rounds show the counts only. */
const MAX_LISTED = 100;

const next32 = () => crypto.getRandomValues(new Uint32Array(1))[0] ?? 0;
const reducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;
const number = new Intl.NumberFormat("en-US");

interface Play {
  tally: Tally;
  rounds: Round[];
  made: number;
}
const START: Play = { tally: EMPTY_TALLY, rounds: [], made: 0 };

export default function ToolUi() {
  const [heads, setHeads] = useState("Heads");
  const [tails, setTails] = useState("Tails");
  const [mode, setMode] = useState("free");
  const [count, setCount] = useState("1");
  const [play, setPlay] = useState<Play>(START);
  const [angle, setAngle] = useState(0);
  const [turning, setTurning] = useState(false);
  const [message, setMessage] = useState("");
  const [oddsFlips, setOddsFlips] = useState("10");
  const [oddsHeads, setOddsHeads] = useState("7");
  const [oddsStreak, setOddsStreak] = useState("5");
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  const names = sideNames(heads, tails);
  const bestOf = mode === "free" ? null : Number(mode);
  const winner = bestOf === null ? null : matchWinner(play.tally, bestOf);
  const coins = bestOf === null ? wholeNumber(count, 1, MAX_FLIPS) : 1;
  const last = play.rounds[0];
  const lastTally = useMemo(() => addFlips(EMPTY_TALLY, last?.flips ?? []), [last]);

  const flipNow = () => {
    if (coins === null || winner) return;
    const flips = flip(coins, next32);
    const land = () => {
      setTurning(false);
      setPlay((now) => ({
        tally: addFlips(now.tally, flips),
        rounds: [{ id: now.made + 1, flips }, ...now.rounds].slice(0, MAX_ROUNDS),
        made: now.made + 1,
      }));
    };
    const target = flips.at(-1) === "tails" ? 180 : 0;
    setMessage("");
    setAngle((now) => now + 1080 + ((target - (now % 360) + 360) % 360));
    if (reducedMotion()) land();
    else {
      setTurning(true);
      timer.current = setTimeout(land, TURN_MS);
    }
  };
  const startOver = () => {
    clearTimeout(timer.current);
    setTurning(false);
    setPlay(START);
    setMessage("");
  };

  const n = wholeNumber(oddsFlips, 1, MAX_FLIPS);
  const k = n === null ? null : wholeNumber(oddsHeads, 0, n);
  const streak = n === null ? null : wholeNumber(oddsStreak, 1, n);
  const chances = useMemo(() => (n === null || k === null ? null : headsOdds(n, k)), [n, k]);
  const streakChance = useMemo(
    () => (n === null || streak === null ? null : streakOdds(n, streak)),
    [n, streak],
  );
  const uneven = useMemo(
    () => (last ? unevenOdds(last.flips.length, lastTally.heads) : 0),
    [last, lastTally],
  );

  const result = !last
    ? "Press Flip"
    : last.flips.length === 1
      ? names[last.flips[0] ?? "heads"]
      : `${number.format(lastTally.heads)} ${names.heads}, ${number.format(lastTally.tails)} ${names.tails}`;
  const oldestFirst = [...play.rounds].reverse();

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(
        oldestFirst.flatMap((round) => round.flips.map((side) => names[side])).join("\n"),
      );
      setMessage("Copied, one result per line.");
    } catch {
      setMessage("Your browser did not allow copying. Save the CSV file instead.");
    }
  };

  const face = (side: Side) => (
    <span
      className={`absolute inset-0 grid place-items-center rounded-full border-6 border-double border-[var(--cat-generators)] bg-surface-raised p-3 text-center font-semibold break-words backface-hidden ${side === "tails" ? "rotate-y-180" : ""}`}
    >
      {names[side]}
    </span>
  );

  return (
    <>
      <div className="grid items-start gap-3 sm:grid-cols-2">
        <Select
          id="coin-flip-mode"
          label="Play"
          value={mode}
          onChange={(event) => {
            setMode(event.target.value);
            startOver();
          }}
        >
          <option value="free">Free flips</option>
          {MATCHES.map((size) => (
            <option key={size} value={size}>
              Best of {size}
            </option>
          ))}
        </Select>
        {bestOf === null && (
          <Input
            id="coin-flip-count"
            label="Coins to flip"
            type="number"
            inputMode="numeric"
            min={1}
            max={MAX_FLIPS}
            value={count}
            error={
              coins === null
                ? `Enter a whole number from 1 to ${number.format(MAX_FLIPS)}.`
                : undefined
            }
            onChange={(event) => setCount(event.target.value)}
          />
        )}
      </div>
      <details>
        <summary className="cursor-pointer text-sm">Name the two sides</summary>
        <div className="mt-3 grid items-start gap-3 sm:grid-cols-2">
          <Input
            id="coin-flip-heads"
            label="First side"
            maxLength={MAX_NAME}
            autoComplete="off"
            value={heads}
            onChange={(event) => setHeads(event.target.value)}
          />
          <Input
            id="coin-flip-tails"
            label="Second side"
            maxLength={MAX_NAME}
            autoComplete="off"
            value={tails}
            onChange={(event) => setTails(event.target.value)}
          />
        </div>
      </details>

      <div className="grid justify-items-center gap-4 text-center">
        <div aria-hidden="true" className="size-32 perspective-midrange">
          <div
            className="relative size-full transform-3d transition-transform duration-700 ease-out"
            style={{ transform: `rotateY(${angle}deg)` }}
          >
            {face("heads")}
            {face("tails")}
          </div>
        </div>
        <p
          id="coin-flip-result"
          className="text-3xl font-semibold break-words"
          aria-live="polite"
          data-round={turning ? "" : play.made}
        >
          {turning ? "…" : result}
        </p>
        {bestOf !== null && (
          <p id="coin-flip-match" className="text-lg" aria-live="polite">
            {winner
              ? `${names[winner]} wins the best of ${bestOf}, ${Math.max(play.tally.heads, play.tally.tails)} to ${Math.min(play.tally.heads, play.tally.tails)}.`
              : `${names.heads} ${play.tally.heads}, ${names.tails} ${play.tally.tails}. First to ${(bestOf + 1) / 2} wins.`}
          </p>
        )}
        <div className="ni-workspace__actions">
          {winner ? (
            <Button id="coin-flip-flip" variant="primary" onClick={startOver}>
              New match
            </Button>
          ) : (
            <Button
              id="coin-flip-flip"
              variant="primary"
              loading={turning}
              disabled={coins === null}
              onClick={flipNow}
            >
              {coins !== null && coins > 1 ? `Flip ${number.format(coins)} coins` : "Flip"}
            </Button>
          )}
        </div>
      </div>

      {last && last.flips.length > 1 && (
        <section aria-labelledby="coin-flip-round-title" className="grid gap-2">
          <h3 id="coin-flip-round-title" className="text-sm font-medium">
            This round
          </h3>
          <p id="coin-flip-uneven" className="text-sm">
            A split at least this uneven comes up {percent(uneven)} of the time. The longest streak
            was {lastTally.longest?.length} × {names[lastTally.longest?.side ?? "heads"]}.
          </p>
          {last.flips.length <= MAX_LISTED && (
            <ol className="flex flex-wrap gap-1" aria-label="Each flip in order">
              {last.flips.map((side, index) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: a flip has no identity but its place
                <li key={index}>
                  <Badge tone={side === "heads" ? "brand" : "neutral"}>{names[side]}</Badge>
                </li>
              ))}
            </ol>
          )}
        </section>
      )}

      {play.made > 0 && (
        <section aria-labelledby="coin-flip-tally-title" className="grid gap-3">
          <h3 id="coin-flip-tally-title" className="text-sm font-medium">
            {bestOf === null ? "All flips of this visit" : "This match"}
          </h3>
          <StatGrid
            items={[
              {
                id: "flips",
                label: "Flips",
                value: number.format(play.tally.heads + play.tally.tails),
              },
              { id: "heads", label: names.heads, value: number.format(play.tally.heads) },
              { id: "tails", label: names.tails, value: number.format(play.tally.tails) },
              {
                id: "share",
                label: `Share of ${names.heads}`,
                value: `${((100 * play.tally.heads) / (play.tally.heads + play.tally.tails)).toFixed(1)}%`,
              },
              {
                id: "streak",
                label: "Longest streak",
                value: number.format(play.tally.longest?.length ?? 0),
              },
            ]}
          />
          <details>
            <summary className="cursor-pointer text-sm">Rounds, latest first</summary>
            <ol id="coin-flip-history" className="mt-2 grid gap-1 text-sm">
              {play.rounds.map((round) => {
                const tally = addFlips(EMPTY_TALLY, round.flips);
                return (
                  <li key={round.id}>
                    {round.id}.{" "}
                    {round.flips.length === 1
                      ? names[round.flips[0] ?? "heads"]
                      : `${tally.heads} ${names.heads}, ${tally.tails} ${names.tails}`}
                  </li>
                );
              })}
            </ol>
          </details>
          <div className="ni-workspace__actions">
            <Button variant="secondary" size="sm" onClick={copy}>
              Copy results
            </Button>
            <Button
              variant="secondary"
              size="sm"
              onClick={() =>
                saveFile(roundsCsv(oldestFirst, names), "coin-flips.csv", {
                  type: "text/csv;charset=utf-8",
                  extension: "csv",
                })
              }
            >
              Save as CSV
            </Button>
            <Button variant="ghost" size="sm" onClick={startOver}>
              Start over
            </Button>
          </div>
          <p className="text-sm text-fg-muted" aria-live="polite">
            {message}
          </p>
        </section>
      )}

      <section aria-labelledby="coin-flip-odds-title" className="grid gap-3">
        <h3 id="coin-flip-odds-title" className="text-sm font-medium">
          Work out the odds
        </h3>
        <div className="grid items-start gap-3 sm:grid-cols-3">
          <Input
            id="coin-flip-odds-flips"
            label="Number of flips"
            type="number"
            inputMode="numeric"
            min={1}
            max={MAX_FLIPS}
            value={oddsFlips}
            error={n === null ? `Enter 1 to ${number.format(MAX_FLIPS)}.` : undefined}
            onChange={(event) => setOddsFlips(event.target.value)}
          />
          <Input
            id="coin-flip-odds-heads"
            label="Times one chosen side lands"
            type="number"
            inputMode="numeric"
            min={0}
            max={n ?? MAX_FLIPS}
            value={oddsHeads}
            error={n !== null && k === null ? `Enter 0 to ${number.format(n)}.` : undefined}
            onChange={(event) => setOddsHeads(event.target.value)}
          />
          <Input
            id="coin-flip-odds-streak"
            label="Streak of either side"
            type="number"
            inputMode="numeric"
            min={1}
            max={n ?? MAX_FLIPS}
            value={oddsStreak}
            error={n !== null && streak === null ? `Enter 1 to ${number.format(n)}.` : undefined}
            onChange={(event) => setOddsStreak(event.target.value)}
          />
        </div>
        <dl id="coin-flip-odds" className="grid gap-1 text-sm" aria-live="polite">
          {(
            [
              ["exactly", `Exactly ${k}`, chances?.exactly],
              ["at-least", `${k} or more`, chances?.atLeast],
              ["at-most", `${k} or fewer`, chances?.atMost],
              ["streak", `A streak of ${streak} or more`, streakChance],
            ] as const
          ).map(([id, label, chance]) =>
            typeof chance === "number" ? (
              <div key={id} className="flex flex-wrap justify-between gap-2" data-odds={id}>
                <dt>{label}</dt>
                <dd className="font-semibold tabular-nums">{percent(chance)}</dd>
              </div>
            ) : null,
          )}
        </dl>
      </section>
    </>
  );
}
