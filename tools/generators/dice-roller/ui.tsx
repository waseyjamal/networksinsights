import { Alert, Badge, Button, DataTable, Input } from "@ui";
import { useDeferredValue, useMemo, useState } from "react";
import {
  COMMON_DICE,
  chanceAtLeast,
  type Die,
  MAX_DICE,
  maxOf,
  odds,
  parseNotation,
  percent,
  quickNotation,
  type Roll,
  roll,
} from "./logic";

// The workspace of Dice Roller: dice buttons and a notation box, the last roll with every die, the
// odds of the roll, and this visit's history. Faces come from crypto.getRandomValues; the odds are
// worked out from every possible roll. Nothing is stored: the history is gone when the tab closes.

const PRESETS = [
  { label: "Advantage", notation: "2d20kh1" },
  { label: "Disadvantage", notation: "2d20kl1" },
  { label: "Ability score", notation: "4d6kh3" },
  { label: "Percentile", notation: "d%" },
] as const;

/** Bars drawn for the odds chart; longer ranges show the figures only. */
const MAX_BARS = 81;

const next32 = () => crypto.getRandomValues(new Uint32Array(1))[0] ?? 0;

function DieFace({ die, sides }: { die: Die; sides: number }) {
  const tone = !die.kept ? "text-fg-subtle line-through" : die.value === sides ? "font-bold" : "";
  return (
    <li
      className={`grid min-w-10 place-items-center rounded-md border border-border-strong bg-surface-raised px-2 py-1 font-mono text-lg ${tone}`}
    >
      <span aria-hidden="true">{die.value}</span>
      <span className="sr-only">
        {die.value}
        {die.kept ? "" : ", dropped"}
        {die.extra ? ", extra roll" : ""}
      </span>
    </li>
  );
}

export default function ToolUi() {
  const [count, setCount] = useState("1");
  const [notation, setNotation] = useState("2d6");
  const [last, setLast] = useState<Roll | null>(null);
  const [history, setHistory] = useState<{ id: number; roll: Roll }[]>([]);
  const [rolls, setRolls] = useState(0);
  const [target, setTarget] = useState("");

  const parsed = useMemo(() => parseNotation(notation), [notation]);
  const deferred = useDeferredValue(parsed);
  const chances = useMemo(() => (deferred.ok ? odds(deferred) : null), [deferred]);
  const countNumber = Number(count);
  const countError =
    Number.isInteger(countNumber) && countNumber >= 1 && countNumber <= MAX_DICE
      ? undefined
      : `Enter a whole number from 1 to ${MAX_DICE}.`;

  const rollNow = (text: string) => {
    const roll_ = parseNotation(text);
    if (!roll_.ok) return;
    const result = roll(roll_, next32);
    setLast(result);
    setRolls((n) => n + 1);
    setHistory((current) => [{ id: rolls + 1, roll: result }, ...current].slice(0, 30));
  };

  const distribution = chances?.ok ? chances.distribution : null;
  const targetNumber = Number(target);
  const targetValue =
    target.trim() === "" || !Number.isFinite(targetNumber) ? null : Math.round(targetNumber);
  const peak = distribution ? Math.max(...distribution.probabilities) : 0;

  return (
    <>
      <div className="grid gap-3">
        <div className="flex flex-wrap items-end gap-2">
          <div className="w-24">
            <Input
              id="dice-roller-count"
              label="How many"
              type="number"
              inputMode="numeric"
              min={1}
              max={MAX_DICE}
              value={count}
              error={countError}
              onChange={(event) => setCount(event.target.value)}
            />
          </div>
          {COMMON_DICE.map((sides) => (
            <Button
              key={sides}
              variant="secondary"
              size="sm"
              disabled={countError !== undefined}
              onClick={() => {
                const text = quickNotation(countNumber, sides);
                setNotation(text);
                rollNow(text);
              }}
            >
              d{sides}
            </Button>
          ))}
        </div>
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            rollNow(notation);
          }}
        >
          <div className="min-w-48 flex-1">
            <Input
              id="dice-roller-notation"
              label="Roll"
              hint="Dice notation: 3d6+2, 4d6kh3 (keep highest 3), 2d20kl1, 1d6! (explode), d%."
              spellCheck={false}
              autoComplete="off"
              value={notation}
              error={parsed.ok ? undefined : parsed.error}
              onChange={(event) => setNotation(event.target.value)}
            />
          </div>
          <Button id="dice-roller-roll" type="submit" variant="primary" disabled={!parsed.ok}>
            Roll
          </Button>
        </form>
        <div className="ni-workspace__actions">
          {PRESETS.map((preset) => (
            <Button
              key={preset.notation}
              variant="ghost"
              size="sm"
              onClick={() => {
                setNotation(preset.notation);
                rollNow(preset.notation);
              }}
            >
              {preset.label} ({preset.notation})
            </Button>
          ))}
        </div>
      </div>

      <section aria-labelledby="dice-roller-result-title" className="grid gap-2">
        <h3 id="dice-roller-result-title" className="text-sm font-medium">
          {last ? `Result of ${last.text}` : "Result"}
        </h3>
        <p
          id="dice-roller-total"
          className="text-4xl font-semibold tabular-nums"
          aria-live="polite"
          data-total={last?.total ?? ""}
        >
          {last ? last.total : "Press Roll"}
        </p>
        {last?.terms.map((term, index) =>
          term.term.kind === "dice" ? (
            <ul
              // biome-ignore lint/suspicious/noArrayIndexKey: a term has no identity but its place in the roll
              key={`${index}-${term.term.sides}`}
              className="flex flex-wrap gap-2"
              aria-label={`${term.term.sign < 0 ? "Minus " : ""}${term.term.count}d${term.term.sides}, subtotal ${Math.abs(term.subtotal)}`}
              data-term={index}
            >
              {term.dice.map((die, at) => (
                <DieFace
                  // biome-ignore lint/suspicious/noArrayIndexKey: a die has no identity but its place
                  key={at}
                  die={die}
                  sides={term.term.kind === "dice" ? term.term.sides : 0}
                />
              ))}
            </ul>
          ) : null,
        )}
      </section>

      <section aria-labelledby="dice-roller-odds-title" className="grid gap-3">
        <h3 id="dice-roller-odds-title" className="text-sm font-medium">
          {parsed.ok ? `Odds of ${parsed.text}` : "Odds"}
        </h3>
        {chances && !chances.ok && <Alert tone="info">{chances.reason}</Alert>}
        {distribution && chances?.ok && (
          <>
            <p id="dice-roller-stats" className="text-sm">
              Lowest {distribution.min}, highest {maxOf(distribution)}, average{" "}
              {chances.mean.toFixed(2)}.
              {last && last.text === (parsed.ok ? parsed.text : "") && (
                <>
                  {" "}
                  Your {last.total} or more comes up{" "}
                  {percent(chanceAtLeast(distribution, last.total))} of the time.
                </>
              )}
            </p>
            <div className="flex flex-wrap items-end gap-3">
              <div className="w-40">
                <Input
                  id="dice-roller-target"
                  label="Chance of at least"
                  type="number"
                  inputMode="numeric"
                  value={target}
                  onChange={(event) => setTarget(event.target.value)}
                />
              </div>
              <p id="dice-roller-chance" className="pb-2 text-lg font-semibold" aria-live="polite">
                {targetValue === null ? "" : percent(chanceAtLeast(distribution, targetValue))}
              </p>
            </div>
            {distribution.probabilities.length <= MAX_BARS && (
              <div aria-hidden="true" className="flex h-32 items-end gap-px">
                {distribution.probabilities.map((p, i) => (
                  <div
                    // biome-ignore lint/suspicious/noArrayIndexKey: the key is the total each bar stands for
                    key={distribution.min + i}
                    className="flex-1 rounded-t-sm bg-[var(--cat-generators)]"
                    style={{ height: `${Math.max(1, (p / peak) * 100)}%` }}
                    title={`${distribution.min + i}: ${percent(p)}`}
                  />
                ))}
              </div>
            )}
            <details>
              <summary className="cursor-pointer text-sm">Every total and its chance</summary>
              <DataTable
                id="dice-roller-table"
                label={`Chance of each total of ${parsed.ok ? parsed.text : ""}`}
                columns={["Total", "Exactly", "At least"]}
                rows={distribution.probabilities.map((p, i) => [
                  String(distribution.min + i),
                  percent(p),
                  percent(chanceAtLeast(distribution, distribution.min + i)),
                ])}
              />
            </details>
          </>
        )}
      </section>

      {history.length > 0 && (
        <section aria-labelledby="dice-roller-history-title" className="grid gap-2">
          <div className="flex items-center justify-between gap-2">
            <h3 id="dice-roller-history-title" className="text-sm font-medium">
              This visit's rolls
            </h3>
            <Button variant="ghost" size="sm" onClick={() => setHistory([])}>
              Clear history
            </Button>
          </div>
          <ol id="dice-roller-history" className="grid gap-1 text-sm">
            {history.map((entry) => (
              <li key={entry.id} className="flex items-center gap-2">
                <Badge tone="neutral">{entry.roll.text}</Badge>
                <span className="font-semibold tabular-nums">{entry.roll.total}</span>
              </li>
            ))}
          </ol>
        </section>
      )}
    </>
  );
}
