import { Button, DataTable, Input, Select, StatGrid, saveFile } from "@ui";
import { useMemo, useState } from "react";
import {
  type Field,
  type Input as Form,
  type Leaving,
  plan,
  rupees,
  type Sector,
  type Split,
  shortRupees,
  tableCsv,
} from "./logic";
import { READ_ON, SOURCES } from "./sources";

// The workspace of NPS Calculator: the account, the way out and the assumptions; then the corpus,
// the lump sum, the pension, the rule that applied and its source. It follows every keystroke.
// Nothing is stored or sent.

const FIRST: Form = {
  sector: "other",
  leaving: "normal",
  age: "30",
  exit: "60",
  corpus: "0",
  monthly: "5,000",
  rise: "0",
  rate: "9",
  share: "40",
  annuityRate: "6",
  inflation: "5",
};

/** Which rule divided the corpus, in one or two sentences. */
function ruleText(split: Split, form: Form): string {
  if (split.rule === "all") {
    return "At this size the rules let you take the whole corpus as a lump sum, so the annuity is your choice.";
  }
  const least = `At least ${rupees(split.least)} of this corpus must buy an annuity.`;
  if (split.rule === "least") return least;
  const usual = form.sector === "government" ? "60%" : "80%";
  return `Between ₹8 lakh and ₹12 lakh you can choose: up to ${usual} as a lump sum with the rest in an annuity, or up to ₹6 lakh as a lump sum with the rest in an annuity or paid out over at least six years.`;
}

export default function ToolUi() {
  const [form, setForm] = useState(FIRST);
  const result = useMemo(() => plan(form), [form]);
  const change = (part: Partial<Form>) => setForm((now) => ({ ...now, ...part }));
  const error = (field: Field) => (!result.ok && result.field === field ? result.error : undefined);
  const box = (field: Exclude<Field, "leaving">, label: string, hint?: string) => (
    <Input
      id={`nps-${field}`}
      label={label}
      hint={hint}
      inputMode="decimal"
      autoComplete="off"
      value={form[field]}
      error={error(field)}
      onChange={(event) => change({ [field]: event.target.value })}
    />
  );
  const money = (value: number | null) => (value === null ? "–" : rupees(value));

  return (
    <>
      <div className="grid items-start gap-3 sm:grid-cols-2">
        <Select
          id="nps-sector"
          label="Subscriber"
          value={form.sector}
          onChange={(event) => {
            const sector: Sector = event.target.value === "government" ? "government" : "other";
            // Joining at 60 or later is a way out that only other subscribers have.
            const leaving = form.leaving === "late" ? "normal" : form.leaving;
            change({ sector, leaving });
          }}
        >
          <option value="other">All citizens or company</option>
          <option value="government">Government sector</option>
        </Select>
        <Select
          id="nps-leaving"
          label="How you leave"
          value={form.leaving}
          error={error("leaving")}
          onChange={(event) => change({ leaving: event.target.value as Leaving })}
        >
          <option value="normal">
            {form.sector === "government"
              ? "On retirement"
              : "At 60, on retirement or after 15 years"}
          </option>
          <option value="early">
            {form.sector === "government" ? "By resigning or removal" : "Earlier than that"}
          </option>
          {form.sector === "other" && <option value="late">Joined at 60 or later</option>}
        </Select>
        {box("age", "Your age now")}
        {box("exit", "Age when you leave")}
        {box("corpus", "In the account now (₹)")}
        {box("monthly", "Paid in every month (₹)", "Your part and your employer's together.")}
        {box("rise", "Yearly rise in payments (%)")}
        {box("rate", "Expected yearly return (%)")}
        {box("share", "Share for the annuity (%)")}
        {box("annuityRate", "Annuity pays a year (%)", "Ask an annuity provider for its rate.")}
        {box("inflation", "Yearly inflation (%)")}
      </div>
      <div id="nps-result" aria-live="polite" className="grid gap-3">
        <StatGrid
          items={[
            {
              id: "corpus",
              label: "Corpus when you leave",
              value: money(result.ok ? result.corpus : null),
            },
            { id: "lump", label: "Lump sum", value: money(result.ok ? result.split.lump : null) },
            {
              id: "pension",
              label: "Monthly pension",
              value: money(result.ok ? result.pension : null),
            },
          ]}
        />
        <StatGrid
          items={[
            {
              id: "annuity",
              label: "Buys the annuity",
              value: money(result.ok ? result.split.annuity : null),
            },
            { id: "paid", label: "Paid in from now", value: money(result.ok ? result.paid : null) },
            { id: "growth", label: "Growth", value: money(result.ok ? result.growth : null) },
          ]}
        />
        {result.ok && (
          <>
            {result.split.raised && (
              <p id="nps-raised">
                The share for the annuity is raised to the least that the rules allow.
              </p>
            )}
            <p id="nps-rule">{ruleText(result.split, form)}</p>
            <p id="nps-today">
              In today's money that is about {shortRupees(result.corpus * result.today)} of corpus
              and {rupees(result.pension * result.today)} of pension a month. Tax is not included.
            </p>
          </>
        )}
      </div>
      {result.ok && (
        <>
          <DataTable
            id="nps-table"
            label="Estimated corpus at each age"
            columns={["Age", "Paid in from now", "Corpus"]}
            rows={result.table.map((row) => [
              String(row.age),
              rupees(row.paid),
              rupees(row.corpus),
            ])}
          />
          <div className="ni-workspace__actions">
            <Button
              variant="secondary"
              size="sm"
              onClick={() =>
                saveFile(tableCsv(result.table), "nps-corpus.csv", {
                  type: "text/csv;charset=utf-8",
                  extension: "csv",
                })
              }
            >
              Save the table as CSV
            </Button>
          </div>
        </>
      )}
      <details>
        <summary className="cursor-pointer text-sm">
          Source of the exit rules, read on {READ_ON}
        </summary>
        <ul id="nps-sources" className="mt-3 grid gap-3 text-sm">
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
