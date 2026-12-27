import { Button, DataTable, Input, Select, StatGrid, Switch, Tabs, Textarea } from "@ui";
import { useState } from "react";
import {
  type Earlier,
  gpaText,
  MAX_ROWS,
  overall,
  type Row,
  readScale,
  SCALES,
  type ScaleId,
  sumText,
  type TargetInput,
  target,
  term,
} from "./logic";

// The workspace of GPA Calculator: the scale, the courses of a term with earlier terms, and the
// average needed for a target. All of it follows every keystroke. Nothing is stored or sent.

interface Item extends Row {
  id: number;
}

const FIRST: Item[] = [
  { id: 1, name: "English", grade: "A", credits: "3", extra: 0 },
  { id: 2, name: "Chemistry", grade: "B+", credits: "4", extra: 0 },
  { id: 3, name: "History", grade: "B", credits: "3", extra: 0 },
];
const EXTRAS = [
  { value: 0, label: "Regular" },
  { value: 0.5, label: "Honors +0.5" },
  { value: 1, label: "AP or IB +1.0" },
] as const;

export default function ToolUi() {
  const [scaleId, setScaleId] = useState<ScaleId>("four");
  const [scaleText, setScaleText] = useState(SCALES.four.text);
  const [weighted, setWeighted] = useState(false);
  const [rows, setRows] = useState(FIRST);
  const [next, setNext] = useState(4);
  const [earlier, setEarlier] = useState<Earlier>({ gpa: "", credits: "" });
  const [aim, setAim] = useState<TargetInput>({
    gpa: "3.2",
    credits: "60",
    target: "3.5",
    left: "60",
  });
  const [carried, setCarried] = useState("");

  const scale = readScale(scaleText);
  const grades = scale.ok ? scale.grades : [];
  const now = term(rows, grades, weighted);
  const all = overall(now, earlier);
  const answer = target(aim, scale.ok ? scale.top : 4);
  const change = (id: number, part: Partial<Row>) =>
    setRows((list) => list.map((row) => (row.id === id ? { ...row, ...part } : row)));
  const aimBox = (field: keyof TargetInput, label: string) => (
    <Input
      id={`gpa-aim-${field}`}
      label={label}
      inputMode="decimal"
      autoComplete="off"
      value={aim[field]}
      error={!answer.ok && answer.field === field ? answer.error : undefined}
      onChange={(event) => setAim((list) => ({ ...list, [field]: event.target.value }))}
    />
  );
  const earlierBox = (field: keyof Earlier, label: string) => (
    <Input
      id={`gpa-earlier-${field}`}
      label={label}
      inputMode="decimal"
      autoComplete="off"
      value={earlier[field]}
      error={!all.ok && all.field === field ? all.error : undefined}
      onChange={(event) => setEarlier((list) => ({ ...list, [field]: event.target.value }))}
    />
  );

  const termPanel = (
    <div className="grid gap-4">
      <ul className="grid gap-4">
        {rows.map((row, index) => (
          <li
            key={row.id}
            className="grid grid-cols-2 items-start gap-2 sm:grid-cols-[2fr_1fr_1fr_auto]"
          >
            <div className="col-span-2 sm:col-span-1">
              <Input
                id={`gpa-name-${row.id}`}
                label={`Course ${index + 1}`}
                autoComplete="off"
                maxLength={60}
                value={row.name}
                onChange={(event) => change(row.id, { name: event.target.value })}
              />
            </div>
            <Select
              id={`gpa-grade-${row.id}`}
              label={`Grade ${index + 1}`}
              value={grades.some((grade) => grade.name === row.grade) ? row.grade : ""}
              onChange={(event) => change(row.id, { grade: event.target.value })}
            >
              <option value="">None yet</option>
              {grades.map((grade) => (
                <option key={grade.name} value={grade.name}>
                  {grade.name}
                </option>
              ))}
            </Select>
            <Input
              id={`gpa-credits-${row.id}`}
              label={`Credits ${index + 1}`}
              inputMode="decimal"
              autoComplete="off"
              value={row.credits}
              error={now.errors[index] ?? undefined}
              onChange={(event) => change(row.id, { credits: event.target.value })}
            />
            <Button
              className="justify-self-start sm:mt-7"
              variant="ghost"
              size="sm"
              disabled={rows.length === 1}
              aria-label={`Remove course ${index + 1}`}
              onClick={() => setRows((list) => list.filter((other) => other.id !== row.id))}
            >
              Remove
            </Button>
            {weighted && (
              <div className="col-span-2 sm:col-span-1">
                <Select
                  id={`gpa-extra-${row.id}`}
                  label={`Level ${index + 1}`}
                  value={row.extra}
                  onChange={(event) => change(row.id, { extra: Number(event.target.value) })}
                >
                  {EXTRAS.map((extra) => (
                    <option key={extra.value} value={extra.value}>
                      {extra.label}
                    </option>
                  ))}
                </Select>
              </div>
            )}
          </li>
        ))}
      </ul>
      <div className="ni-workspace__actions">
        <Button
          variant="secondary"
          disabled={rows.length >= MAX_ROWS}
          onClick={() => {
            setRows((list) => [...list, { id: next, name: "", grade: "", credits: "", extra: 0 }]);
            setNext(next + 1);
          }}
        >
          Add a course
        </Button>
      </div>
      <div className="grid items-start gap-3 sm:grid-cols-2">
        {earlierBox("gpa", "GPA before this term (optional)")}
        {earlierBox("credits", "Credits before this term")}
      </div>
      <div id="gpa-result" aria-live="polite">
        <StatGrid
          items={[
            {
              id: "term",
              label: "GPA this term",
              value: now.gpa === null ? "–" : gpaText(now.gpa),
            },
            { id: "overall", label: "Cumulative GPA", value: all.ok ? gpaText(all.gpa) : "–" },
            { id: "credits", label: "Credits in all", value: all.ok ? sumText(all.credits) : "–" },
            { id: "points", label: "Points this term", value: sumText(now.points) },
          ]}
        />
      </div>
      <div className="ni-workspace__actions">
        <Button
          variant="secondary"
          size="sm"
          disabled={!all.ok}
          onClick={() => {
            if (!all.ok) return;
            const gpa = String(Math.round(all.gpa * 10000) / 10000);
            const credits = sumText(all.credits);
            setAim((list) => ({ ...list, gpa, credits }));
            setCarried(`Carried over to Target: ${gpaText(all.gpa)} over ${credits} credits.`);
          }}
        >
          Use this in Target
        </Button>
      </div>
      <p id="gpa-carried" className="text-sm text-fg-muted" aria-live="polite">
        {carried}
      </p>
    </div>
  );

  const aimPanel = (
    <div className="grid gap-4">
      <div className="grid items-start gap-3 sm:grid-cols-2">
        {aimBox("gpa", "GPA now")}
        {aimBox("credits", "Credits so far")}
        {aimBox("target", "GPA you want")}
        {aimBox("left", "Credits still to come")}
      </div>
      <div id="gpa-needed" aria-live="polite" className="grid gap-1">
        {answer.ok && (
          <>
            <p className="text-3xl font-semibold tabular-nums">
              {answer.status === "secured"
                ? "Already secured"
                : answer.status === "beyond"
                  ? "Out of reach"
                  : `You need ${gpaText(answer.needed)}`}
            </p>
            <p>
              {answer.status === "beyond"
                ? `It would take an average of ${gpaText(answer.needed)}. With full points you finish at ${gpaText(answer.highest)}.`
                : `You can still finish anywhere from ${gpaText(answer.lowest)} to ${gpaText(answer.highest)}.`}
            </p>
          </>
        )}
      </div>
      {answer.ok && (
        <DataTable
          id="gpa-table"
          label="Final GPA for each average in the credits to come"
          columns={["Average from now on", "Final GPA"]}
          rows={answer.ends.map((row) => [gpaText(row.average), gpaText(row.gpa)])}
        />
      )}
    </div>
  );

  return (
    <>
      <div className="grid items-end gap-3 sm:grid-cols-2">
        <Select
          id="gpa-scale"
          label="Scale"
          value={scaleId}
          onChange={(event) => {
            const id = event.target.value as ScaleId;
            setScaleId(id);
            setScaleText(SCALES[id].text);
          }}
        >
          {(Object.keys(SCALES) as ScaleId[]).map((id) => (
            <option key={id} value={id}>
              {SCALES[id].label}
            </option>
          ))}
        </Select>
        <Switch
          label="Weighted: extra points for harder courses"
          checked={weighted}
          onChange={(event) => setWeighted(event.target.checked)}
        />
      </div>
      <details open={!scale.ok || undefined}>
        <summary className="cursor-pointer text-sm">Points for each grade</summary>
        <div className="mt-3">
          <Textarea
            id="gpa-points"
            label="Grade and points, one per line"
            hint="Schools differ. Change these to match your transcript."
            rows={8}
            spellCheck={false}
            value={scaleText}
            error={scale.ok ? undefined : scale.error}
            onChange={(event) => setScaleText(event.target.value)}
          />
        </div>
      </details>
      <Tabs
        id="gpa"
        label="What to work out"
        tabs={[
          { id: "term", label: "My GPA", panel: termPanel },
          { id: "aim", label: "Target", panel: aimPanel },
        ]}
      />
    </>
  );
}
