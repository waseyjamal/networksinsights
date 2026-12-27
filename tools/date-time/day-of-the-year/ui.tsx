import { Button, DataTable, Input, StatGrid, saveFile, useNow } from "@ui";
import { useMemo, useState } from "react";
import {
  type DayFacts,
  daysInYear,
  facts,
  isoDate,
  julianCode,
  longDate,
  MONTHS,
  ordinalDate,
  parseDate,
  parseYear,
  readDay,
  weekText,
  yearCsv,
  yearPassed,
  yearTable,
} from "./logic";

// The workspace of Day of the Year: a date, which follows today until another one is chosen, its
// facts, the way back from a day number, and the table of a year. Today comes from the device's
// clock and is read every second, so the page changes at midnight. Nothing is stored or sent.

const today = (now: number) => {
  const clock = new Date(now);
  return { y: clock.getFullYear(), m: clock.getMonth() + 1, d: clock.getDate() };
};

function figures(f: DayFacts | null) {
  return [
    { id: "left", label: "Days left", value: f ? String(f.left) : "–" },
    { id: "passed", label: "Year passed", value: f ? yearPassed(f) : "–" },
    { id: "quarter", label: "Quarter", value: f ? `Q${f.quarter}` : "–" },
  ];
}

/** Written codes, in a plain list: the cells of the grid above would break them over two lines. */
function codes(f: DayFacts | null) {
  return [
    { id: "week", label: "ISO week", value: f ? weekText(f.week) : "–" },
    { id: "ordinal", label: "Ordinal date", value: f ? ordinalDate(f) : "–" },
    { id: "julian", label: "YYDDD code", value: f ? julianCode(f) : "–" },
  ];
}

export default function ToolUi() {
  const [now] = useNow(1000);
  // Null follows today; text is a date that the visitor chose.
  const [chosen, setChosen] = useState<string | null>(null);
  const [yearText, setYearText] = useState<string | null>(null);
  const [dayText, setDayText] = useState("100");

  const todayText = now === null ? "" : isoDate(today(now));
  const dateText = chosen ?? todayText;
  const shown = useMemo(() => {
    const date = parseDate(dateText);
    return date ? facts(date) : null;
  }, [dateText]);

  const typedYear = yearText ?? todayText.slice(0, 4);
  const year = parseYear(typedYear);
  const answer = year === null ? null : readDay(year, dayText);
  const table = useMemo(
    () =>
      year === null ? null : (
        <DataTable
          id="doy-table"
          label={`Day numbers of ${year}`}
          columns={["Day", ...MONTHS.map((month) => month.slice(0, 3))]}
          rows={yearTable(year)}
        />
      ),
    [year],
  );

  return (
    <>
      <div className="grid gap-3">
        <div className="flex flex-wrap items-end gap-2">
          <div className="min-w-48 flex-1">
            <Input
              id="doy-date"
              type="date"
              label="Date"
              min="0001-01-01"
              max="9999-12-31"
              value={dateText}
              onChange={(event) => setChosen(event.target.value)}
            />
          </div>
          <Button variant="secondary" disabled={chosen === null} onClick={() => setChosen(null)}>
            Today
          </Button>
        </div>
        <div aria-live="polite" className="grid gap-1">
          <p id="doy-day" className="text-4xl font-semibold tabular-nums">
            {shown ? `Day ${shown.day}` : now === null ? "Day –" : "Choose a date"}
          </p>
          <p id="doy-sentence">
            {shown
              ? `${shown.weekday}, ${longDate(shown.date)} is day ${shown.day} of ${shown.daysInYear}.`
              : now === null
                ? "Reading the date from your device."
                : "Pick a real date in years 1 to 9999."}
          </p>
        </div>
        <StatGrid items={figures(shown)} />
        <dl className="grid gap-1 text-sm">
          {codes(shown).map(({ id, label, value }) => (
            <div key={id} className="flex flex-wrap justify-between gap-2" data-stat={id}>
              <dt>{label}</dt>
              <dd className="font-mono font-semibold">{value}</dd>
            </div>
          ))}
        </dl>
      </div>

      <section aria-labelledby="doy-reverse-title" className="grid gap-3">
        <h3 id="doy-reverse-title" className="text-sm font-medium">
          From a day number to its date
        </h3>
        <div className="grid items-start gap-3 sm:grid-cols-2">
          <Input
            id="doy-year"
            label="Year"
            inputMode="numeric"
            autoComplete="off"
            value={typedYear}
            error={
              year === null && (yearText !== null || now !== null)
                ? "Enter a year from 1 to 9999."
                : undefined
            }
            onChange={(event) => setYearText(event.target.value)}
          />
          <Input
            id="doy-number"
            label="Day number"
            inputMode="numeric"
            autoComplete="off"
            value={dayText}
            error={answer && !answer.ok ? answer.error : undefined}
            onChange={(event) => setDayText(event.target.value)}
          />
        </div>
        <p id="doy-answer" className="text-lg font-semibold" aria-live="polite">
          {answer?.ok ? `${answer.facts.weekday}, ${longDate(answer.facts.date)}` : ""}
        </p>
      </section>

      {year !== null && (
        <>
          <details>
            <summary className="cursor-pointer text-sm">
              Every day number of {year} ({daysInYear(year)} days)
            </summary>
            {table}
          </details>
          <div className="ni-workspace__actions">
            <Button
              variant="secondary"
              size="sm"
              onClick={() =>
                saveFile(yearCsv(year), `day-numbers-${year}.csv`, {
                  type: "text/csv;charset=utf-8",
                  extension: "csv",
                })
              }
            >
              Save {year} as CSV
            </Button>
          </div>
        </>
      )}
    </>
  );
}
