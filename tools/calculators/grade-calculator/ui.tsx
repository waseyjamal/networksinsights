import { Button, DataTable, Input, StatGrid, Tabs, Textarea } from "@ui";
import { useState } from "react";
import {
  course,
  DEFAULT_SCALE,
  type FinalField,
  finalNeeded,
  letterOf,
  MAX_ROWS,
  percentText,
  type Row,
  readScale,
  round2,
  withFinal,
} from "./logic";

// The workspace of Grade Calculator: the course grade from weighted marks, and the score needed on
// a final exam. Both follow every keystroke. Nothing is stored or sent.

interface Item extends Row {
  id: number;
}

const FIRST: Item[] = [
  { id: 1, name: "Homework", mark: "18/20", weight: "20" },
  { id: 2, name: "Midterm", mark: "76", weight: "30" },
  { id: 3, name: "Final exam", mark: "", weight: "50" },
];
const SCORES = [50, 60, 70, 80, 90, 100];

export default function ToolUi() {
  const [rows, setRows] = useState(FIRST);
  const [next, setNext] = useState(4);
  const [scaleText, setScaleText] = useState(DEFAULT_SCALE);
  const [carried, setCarried] = useState("");
  const [exam, setExam] = useState<Record<FinalField, string>>({
    current: "82",
    weight: "30",
    target: "85",
  });

  const result = course(rows);
  const scale = readScale(scaleText);
  const bands = scale.ok ? scale.bands : [];
  const change = (id: number, part: Partial<Row>) =>
    setRows((now) => now.map((row) => (row.id === id ? { ...row, ...part } : row)));

  const final = finalNeeded(exam);
  const examError = (field: FinalField) =>
    !final.ok && final.field === field ? final.error : undefined;
  const examBox = (field: FinalField, label: string) => (
    <Input
      id={`grade-exam-${field}`}
      label={label}
      inputMode="decimal"
      autoComplete="off"
      value={exam[field]}
      error={examError(field)}
      onChange={(event) => setExam((now) => ({ ...now, [field]: event.target.value }))}
    />
  );

  const coursePanel = (
    <div className="grid gap-4">
      <ul className="grid gap-4">
        {rows.map((row, index) => (
          <li
            key={row.id}
            className="grid grid-cols-2 items-start gap-2 sm:grid-cols-[2fr_1fr_1fr_auto]"
          >
            <div className="col-span-2 sm:col-span-1">
              <Input
                id={`grade-name-${row.id}`}
                label={`Item ${index + 1}`}
                autoComplete="off"
                maxLength={60}
                value={row.name}
                onChange={(event) => change(row.id, { name: event.target.value })}
              />
            </div>
            <Input
              id={`grade-mark-${row.id}`}
              label={`Mark ${index + 1}`}
              autoComplete="off"
              value={row.mark}
              error={result.errors[index]?.mark}
              onChange={(event) => change(row.id, { mark: event.target.value })}
            />
            <Input
              id={`grade-weight-${row.id}`}
              label={`Weight ${index + 1}`}
              inputMode="decimal"
              autoComplete="off"
              value={row.weight}
              error={result.errors[index]?.weight}
              onChange={(event) => change(row.id, { weight: event.target.value })}
            />
            <Button
              className="col-span-2 justify-self-start sm:col-span-1 sm:mt-7"
              variant="ghost"
              size="sm"
              disabled={rows.length === 1}
              aria-label={`Remove item ${index + 1}`}
              onClick={() => setRows((now) => now.filter((other) => other.id !== row.id))}
            >
              Remove
            </Button>
          </li>
        ))}
      </ul>
      <div className="ni-workspace__actions">
        <Button
          variant="secondary"
          disabled={rows.length >= MAX_ROWS}
          onClick={() => {
            setRows((now) => [...now, { id: next, name: "", mark: "", weight: "" }]);
            setNext(next + 1);
          }}
        >
          Add an item
        </Button>
      </div>
      <div id="grade-course" aria-live="polite" className="grid gap-2">
        <StatGrid
          items={[
            {
              id: "average",
              label: "Grade so far",
              value: result.average === null ? "–" : percentText(result.average),
            },
            {
              id: "letter",
              label: "Letter",
              value: (result.average !== null && letterOf(result.average, bands)) || "–",
            },
            { id: "marked", label: "Weight marked", value: String(round2(result.marked)) },
            { id: "total", label: "Weight of all items", value: String(round2(result.total)) },
          ]}
        />
      </div>
      {result.average !== null && result.marked < result.total && (
        <div className="ni-workspace__actions">
          <Button
            variant="secondary"
            size="sm"
            onClick={() => {
              const current = String(round2(result.average ?? 0));
              const left = (100 * (result.total - result.marked)) / result.total;
              const weight = String(round2(left));
              setExam((now) => ({ ...now, current, weight }));
              setCarried(`Carried over: ${current}% so far, ${weight}% still to come.`);
            }}
          >
            Use this grade in Final exam
          </Button>
        </div>
      )}
      <p id="grade-carried" className="text-sm text-fg-muted" aria-live="polite">
        {carried}
      </p>
      <details>
        <summary className="cursor-pointer text-sm">Letter scale</summary>
        <div className="mt-3">
          <Textarea
            id="grade-scale"
            label="Letter and lowest percentage, one per line"
            hint="Schools differ. Replace these with your own."
            rows={6}
            spellCheck={false}
            value={scaleText}
            error={scale.ok ? undefined : scale.error}
            onChange={(event) => setScaleText(event.target.value)}
          />
        </div>
      </details>
    </div>
  );

  const examPanel = (
    <div className="grid gap-4">
      <div className="grid items-start gap-3 sm:grid-cols-3">
        {examBox("current", "Grade before the final (%)")}
        {examBox("weight", "Weight of the final (%)")}
        {examBox("target", "Grade you want (%)")}
      </div>
      <div id="grade-needed" aria-live="polite" className="grid gap-1">
        {final.ok && (
          <>
            <p className="text-3xl font-semibold tabular-nums">
              {final.status === "secured"
                ? "Already secured"
                : final.status === "beyond"
                  ? "Out of reach"
                  : `You need ${percentText(final.needed)}`}
            </p>
            <p>
              {final.status === "secured"
                ? `Even 0% on the final leaves you with ${percentText(final.lowest)}.`
                : final.status === "beyond"
                  ? `It would take ${percentText(final.needed)}. With 100% on the final you finish at ${percentText(final.highest)}.`
                  : `The final can take you anywhere from ${percentText(final.lowest)} to ${percentText(final.highest)}.`}
            </p>
          </>
        )}
      </div>
      {final.ok && (
        <DataTable
          id="grade-table"
          label="Course grade for each score on the final"
          columns={["Score on the final", "Course grade", "Letter"]}
          rows={SCORES.map((score) => {
            const grade = withFinal(final.current, final.weight, score);
            return [`${score}%`, percentText(grade), letterOf(grade, bands) || "–"];
          })}
        />
      )}
    </div>
  );

  return (
    <Tabs
      id="grade"
      label="What to work out"
      tabs={[
        { id: "course", label: "Course grade", panel: coursePanel },
        { id: "final", label: "Final exam", panel: examPanel },
      ]}
    />
  );
}
