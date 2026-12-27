import { Button, Input, Select, StatGrid, saveFile, Tabs, Textarea } from "@ui";
import { useState } from "react";
import {
  type ColonStyle,
  clockText,
  decimalHours,
  inHours,
  inMinutes,
  inSeconds,
  minutesText,
  payFor,
  readRate,
  type Shift,
  sumLines,
  unitsText,
  WEEK,
  weekCsv,
  worked,
} from "./logic";

// The workspace of Time Calculator: a list of durations with its total, and a week of work hours.
// Both follow every keystroke. Nothing is stored or sent.

const EXAMPLE = "1:45\n2h 30m\n- 0:20";
const EMPTY: Shift = { start: "", end: "", rest: "" };
const FIRST: Shift[] = WEEK.map((_, day) =>
  day === 0 ? { start: "09:00", end: "17:30", rest: "45" } : EMPTY,
);

export default function ToolUi() {
  const [text, setText] = useState(EXAMPLE);
  const [colon, setColon] = useState<ColonStyle>("hm");
  const [week, setWeek] = useState(FIRST);
  const [rate, setRate] = useState("");
  const [message, setMessage] = useState("");

  const sum = sumLines(text, colon);
  const ms = sum.ok ? sum.ms : 0;
  const days = week.map(worked);
  const minutes = days.reduce((total, day) => total + day.minutes, 0);
  const pay = readRate(rate);
  const badRate = pay !== null && Number.isNaN(pay);
  const wrong = days.some((day) => day.error !== null);

  const change = (day: number, part: Partial<Shift>) =>
    setWeek((now) => now.map((shift, index) => (index === day ? { ...shift, ...part } : shift)));
  const copy = async (value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setMessage("Copied.");
    } catch {
      setMessage("Your browser did not allow copying. Select the result and copy it instead.");
    }
  };
  const said = (
    <p className="text-sm text-fg-muted" aria-live="polite">
      {message}
    </p>
  );

  const sumPanel = (
    <div className="grid gap-4">
      <Textarea
        id="time-lines"
        label="Durations, one per line"
        hint="1:30, 2:05:10, 1h 30m or 45 min. Start a line with - to take it away."
        rows={7}
        spellCheck={false}
        value={text}
        error={sum.ok ? undefined : sum.error}
        onChange={(event) => {
          setText(event.target.value);
          setMessage("");
        }}
      />
      <Select
        id="time-colon"
        label="A time with one colon, such as 1:30, means"
        value={colon}
        onChange={(event) => setColon(event.target.value === "ms" ? "ms" : "hm")}
      >
        <option value="hm">Hours and minutes</option>
        <option value="ms">Minutes and seconds</option>
      </Select>
      <div aria-live="polite" className="grid gap-1">
        <p id="time-total" className="text-3xl font-semibold tabular-nums">
          {sum.ok ? unitsText(ms) : "–"}
        </p>
        <dl className="grid gap-1 text-sm">
          {(
            [
              ["clock", "Hours, minutes and seconds", clockText(ms)],
              ["hours", "In hours", inHours(ms)],
              ["minutes", "In minutes", inMinutes(ms)],
              ["seconds", "In seconds", inSeconds(ms)],
            ] as const
          ).map(([id, label, value]) => (
            <div key={id} className="flex flex-wrap justify-between gap-2" data-stat={id}>
              <dt>{label}</dt>
              <dd className="font-semibold tabular-nums">{sum.ok ? value : "–"}</dd>
            </div>
          ))}
        </dl>
      </div>
      <div className="ni-workspace__actions">
        <Button
          variant="secondary"
          size="sm"
          disabled={!sum.ok}
          onClick={() => copy(clockText(ms))}
        >
          Copy total
        </Button>
        <Button variant="ghost" size="sm" onClick={() => setText("")}>
          Clear
        </Button>
      </div>
      {said}
    </div>
  );

  const workPanel = (
    <div className="grid gap-4">
      <ul className="grid gap-4">
        {WEEK.map((name, day) => {
          const shift = week[day] ?? EMPTY;
          const result = days[day];
          return (
            <li key={name}>
              <fieldset className="grid grid-cols-2 items-start gap-2 sm:grid-cols-4">
                <legend className="mb-1 text-sm font-semibold">{name}</legend>
                <Input
                  id={`time-start-${day}`}
                  type="time"
                  label="Start"
                  value={shift.start}
                  onChange={(event) => change(day, { start: event.target.value })}
                />
                <Input
                  id={`time-end-${day}`}
                  type="time"
                  label="End"
                  value={shift.end}
                  error={result?.error ?? undefined}
                  onChange={(event) => change(day, { end: event.target.value })}
                />
                <Input
                  id={`time-rest-${day}`}
                  label="Break (min)"
                  inputMode="numeric"
                  autoComplete="off"
                  value={shift.rest}
                  onChange={(event) => change(day, { rest: event.target.value })}
                />
                <p className="self-center text-sm" data-day={day}>
                  {minutesText(result?.minutes ?? 0)}
                  {result?.overnight ? ", ends the next day" : ""}
                </p>
              </fieldset>
            </li>
          );
        })}
      </ul>
      <Input
        id="time-rate"
        label="Pay per hour (optional)"
        inputMode="decimal"
        autoComplete="off"
        value={rate}
        error={badRate ? "Enter an amount such as 18.50." : undefined}
        onChange={(event) => setRate(event.target.value)}
      />
      <div id="time-week" aria-live="polite">
        <StatGrid
          items={[
            { id: "week", label: "Hours worked", value: minutesText(minutes) },
            { id: "decimal", label: "Decimal hours", value: decimalHours(minutes) },
            ...(pay !== null && !badRate
              ? [{ id: "pay", label: "Pay before deductions", value: payFor(minutes, pay) }]
              : []),
          ]}
        />
      </div>
      {wrong && <p className="text-sm">Days with a message above are not in the total yet.</p>}
      <div className="ni-workspace__actions">
        <Button
          variant="secondary"
          size="sm"
          disabled={wrong || minutes === 0}
          onClick={() =>
            saveFile(weekCsv(week), "work-hours.csv", {
              type: "text/csv;charset=utf-8",
              extension: "csv",
            })
          }
        >
          Save as CSV
        </Button>
        <Button
          variant="secondary"
          size="sm"
          onClick={() => {
            const first = week[0] ?? EMPTY;
            setWeek((now) => now.map((shift, day) => (day < 5 ? first : shift)));
          }}
        >
          Copy Monday to Friday
        </Button>
        <Button variant="ghost" size="sm" onClick={() => setWeek(WEEK.map(() => EMPTY))}>
          Clear the week
        </Button>
      </div>
    </div>
  );

  return (
    <Tabs
      id="time"
      label="What to work out"
      tabs={[
        { id: "sum", label: "Add times", panel: sumPanel },
        { id: "work", label: "Work hours", panel: workPanel },
      ]}
    />
  );
}
