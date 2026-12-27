import { Alert, DataTable, Input, Select, StatGrid } from "@ui";
import { useMemo, useState } from "react";
import {
  calories,
  type Field,
  type Input as Form,
  milestones,
  plan,
  type Sex,
  type System,
  weightText,
} from "./logic";
import { ACTIVITY, type ActivityId, LEAST_INTAKE, PACES, READ_ON, SOURCES } from "./sources";

// The workspace of Calorie Deficit Calculator: the body, the activity and a pace; then the energy
// used, a daily intake that never goes below the guideline's least, the week-by-week estimate and
// the sources. It follows every keystroke. Nothing is stored or sent.

const FIRST: Form = {
  system: "metric",
  sex: "female",
  age: "35",
  cm: "165",
  feet: "5",
  inches: "5",
  weight: "80",
  goal: "70",
  activity: "light",
  pace: 1,
};

export default function ToolUi() {
  const [form, setForm] = useState(FIRST);
  const result = useMemo(() => plan(form), [form]);
  const metric = form.system === "metric";
  const change = (part: Partial<Form>) => setForm((now) => ({ ...now, ...part }));
  const box = (field: Field, label: string) => (
    <Input
      id={`deficit-${field}`}
      label={label}
      inputMode="decimal"
      autoComplete="off"
      value={form[field]}
      error={!result.ok && result.field === field ? result.error : undefined}
      onChange={(event) => change({ [field]: event.target.value })}
    />
  );
  const last = result.ok ? result.weeks.at(-1) : null;

  return (
    <>
      <Alert tone="info" title="An estimate, not medical advice">
        For adults who are not pregnant or breastfeeding. If you have a health condition, take
        medicine, or have or had an eating disorder, talk to a doctor before eating less.
      </Alert>
      <div className="grid items-start gap-3 sm:grid-cols-2">
        <Select
          id="deficit-system"
          label="Units"
          value={form.system}
          onChange={(event) => {
            const system: System = event.target.value === "imperial" ? "imperial" : "metric";
            // The same body in the other unit, so that a switch does not change the person.
            const turn = (text: string) => {
              const value = Number(text);
              if (text.trim() === "" || !Number.isFinite(value) || system === form.system)
                return text;
              const by = system === "imperial" ? 1 / 0.45359237 : 0.45359237;
              return String(Math.round(value * by * 10) / 10);
            };
            change({ system, weight: turn(form.weight), goal: turn(form.goal) });
          }}
        >
          <option value="metric">Centimetres and kilograms</option>
          <option value="imperial">Feet, inches and pounds</option>
        </Select>
        <Select
          id="deficit-sex"
          label="Equation for"
          value={form.sex}
          onChange={(event) => {
            const sex: Sex = event.target.value === "male" ? "male" : "female";
            change({ sex });
          }}
        >
          <option value="female">Women</option>
          <option value="male">Men</option>
        </Select>
        {box("age", "Age")}
        {metric ? (
          box("cm", "Height (cm)")
        ) : (
          <div className="grid grid-cols-2 items-start gap-3">
            {box("feet", "Height (feet)")}
            {box("inches", "Inches")}
          </div>
        )}
        {box("weight", metric ? "Weight now (kg)" : "Weight now (lb)")}
        {box("goal", metric ? "Goal weight (kg)" : "Goal weight (lb)")}
        <Select
          id="deficit-activity"
          label="Activity"
          value={form.activity}
          onChange={(event) => change({ activity: event.target.value as ActivityId })}
        >
          {ACTIVITY.map((entry) => (
            <option key={entry.id} value={entry.id}>
              {entry.label}
            </option>
          ))}
        </Select>
        <Select
          id="deficit-pace"
          label="Pace at the start"
          value={form.pace}
          onChange={(event) => change({ pace: Number(event.target.value) })}
        >
          {PACES.map((pace) => (
            <option key={pace} value={pace}>
              {metric ? `${(pace * 0.45359237).toFixed(2)} kg` : `${pace} lb`} a week
            </option>
          ))}
        </Select>
      </div>
      {!result.ok && result.field === null && <Alert tone="warning">{result.error}</Alert>}
      <div id="deficit-result" aria-live="polite" className="grid gap-3">
        <StatGrid
          items={[
            {
              id: "intake",
              label: "Calories to eat a day",
              value: result.ok ? calories(result.intake) : "–",
            },
            {
              id: "burn",
              label: "Calories used a day",
              value: result.ok ? calories(result.burn) : "–",
            },
            {
              id: "resting",
              label: "Of that, at rest",
              value: result.ok ? calories(result.resting) : "–",
            },
            {
              id: "deficit",
              label: "Daily deficit",
              value: result.ok ? calories(result.deficit) : "–",
            },
          ]}
        />
        {result.ok && result.raised && (
          <p id="deficit-raised">
            This pace would mean eating less than {calories(LEAST_INTAKE[form.sex])} calories a day,
            the least this page shows, so the deficit is smaller and the weight falls more slowly.
          </p>
        )}
        {result.ok && last && (
          <p id="deficit-time">
            {result.reached !== null
              ? `Estimated time to ${weightText(last.kg, form.system)}: about ${result.reached} weeks. The simple 3,500-calorie rule would say ${result.simple}.`
              : `At this intake the estimate does not reach the goal: after ${last.week} weeks it is at ${weightText(last.kg, form.system)}. Try another pace or a nearer goal.`}
          </p>
        )}
      </div>
      {result.ok && (
        <DataTable
          id="deficit-table"
          label="Estimated weight and calories used, every four weeks"
          columns={["Week", "Weight", "Calories used a day"]}
          rows={milestones(result.weeks).map((week) => [
            String(week.week),
            weightText(week.kg, form.system),
            calories(week.burn),
          ])}
        />
      )}
      <details>
        <summary className="cursor-pointer text-sm">Sources, read on {READ_ON}</summary>
        <ul id="deficit-sources" className="mt-3 grid gap-3 text-sm">
          {SOURCES.map((source) => (
            <li key={source.url}>
              <a className="underline" href={source.url} rel="noopener noreferrer" target="_blank">
                {source.name}
              </a>
            </li>
          ))}
        </ul>
      </details>
    </>
  );
}
