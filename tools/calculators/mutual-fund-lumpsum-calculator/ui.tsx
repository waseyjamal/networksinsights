import { Alert, Button, DataTable, Input, StatGrid, saveFile, Tabs } from "@ui";
import { useState } from "react";
import {
  earned,
  type GoalInput,
  type GrowInput,
  grow,
  growthCsv,
  inLakhs,
  percent,
  type ReturnInput,
  reach,
  rupees,
} from "./logic";

// The workspace of Mutual Fund Lumpsum Calculator: growth of one investment, the investment a goal
// needs and the yearly return earned. Each follows every keystroke. Nothing is stored or sent.

const words = (value: number) => {
  const text = inLakhs(value);
  return text ? `${rupees(value)} (${text})` : rupees(value);
};

export default function ToolUi() {
  const [growth, setGrowth] = useState<GrowInput>({
    amount: "1,00,000",
    rate: "12",
    years: "10",
    inflation: "6",
    cost: "",
  });
  const [goal, setGoal] = useState<GoalInput>({
    goal: "10,00,000",
    rate: "10",
    years: "15",
    inflation: "",
  });
  const [past, setPast] = useState<ReturnInput>({
    start: "1,00,000",
    end: "1,80,000",
    years: "5",
    months: "0",
  });

  const grown = grow(growth);
  const aim = reach(goal);
  const back = earned(past);

  const growBox = (field: keyof GrowInput, label: string, hint?: string) => (
    <Input
      id={`lumpsum-grow-${field}`}
      label={label}
      hint={hint}
      inputMode="decimal"
      autoComplete="off"
      value={growth[field]}
      error={!grown.ok && grown.field === field ? grown.error : undefined}
      onChange={(event) => setGrowth((now) => ({ ...now, [field]: event.target.value }))}
    />
  );
  const goalBox = (field: keyof GoalInput, label: string, hint?: string) => (
    <Input
      id={`lumpsum-goal-${field}`}
      label={label}
      hint={hint}
      inputMode="decimal"
      autoComplete="off"
      value={goal[field]}
      error={!aim.ok && aim.field === field ? aim.error : undefined}
      onChange={(event) => setGoal((now) => ({ ...now, [field]: event.target.value }))}
    />
  );
  const pastBox = (field: keyof ReturnInput, label: string) => (
    <Input
      id={`lumpsum-past-${field}`}
      label={label}
      inputMode="decimal"
      autoComplete="off"
      value={past[field]}
      error={!back.ok && back.field === field ? back.error : undefined}
      onChange={(event) => setPast((now) => ({ ...now, [field]: event.target.value }))}
    />
  );

  const growPanel = (
    <div className="grid gap-4">
      <div className="grid items-start gap-3 sm:grid-cols-3">
        {growBox("amount", "Amount invested once (₹)")}
        {growBox("rate", "Expected yearly return (%)")}
        {growBox("years", "Years")}
      </div>
      <div className="grid items-start gap-3 sm:grid-cols-2">
        {growBox(
          "inflation",
          "Yearly inflation (%)",
          "Optional. Shows the value in today's money.",
        )}
        {growBox(
          "cost",
          "Yearly fund cost (%)",
          "Optional. Only if your return is stated before costs.",
        )}
      </div>
      <div id="lumpsum-growth" aria-live="polite" className="grid gap-3">
        <StatGrid
          items={[
            { id: "value", label: "Estimated value", value: grown.ok ? rupees(grown.value) : "–" },
            { id: "gain", label: "Estimated gain", value: grown.ok ? rupees(grown.gain) : "–" },
            ...(grown.ok && grown.real !== null
              ? [{ id: "real", label: "In today's money", value: rupees(grown.real) }]
              : []),
            ...(grown.ok && grown.costTaken !== null
              ? [{ id: "cost", label: "Taken by the cost", value: rupees(grown.costTaken) }]
              : []),
          ]}
        />
        {grown.ok && (
          <p id="lumpsum-sentence">
            {words(grown.amount)} could become {words(grown.value)} in {grown.years}{" "}
            {grown.years === 1 ? "year" : "years"}. This is an estimate: fund returns are never
            guaranteed.
          </p>
        )}
      </div>
      {grown.ok && (
        <>
          <DataTable
            id="lumpsum-scenarios"
            label="Value if the yearly return is different"
            columns={["If the yearly return is", "Estimated value"]}
            rows={grown.scenarios.map((row) => [percent(row.rate), rupees(row.value)])}
          />
          <DataTable
            id="lumpsum-table"
            label="Estimated value at the end of each year"
            columns={["Year", "Value", "Gain", ...(grown.real === null ? [] : ["Today's money"])]}
            rows={grown.table.map((row) => [
              String(row.year),
              rupees(row.value),
              rupees(row.gain),
              ...(row.real === null ? [] : [rupees(row.real)]),
            ])}
          />
          <div className="ni-workspace__actions">
            <Button
              variant="secondary"
              size="sm"
              onClick={() =>
                saveFile(growthCsv(grown.table), "lumpsum-growth.csv", {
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
    </div>
  );

  const goalPanel = (
    <div className="grid gap-4">
      <div className="grid items-start gap-3 sm:grid-cols-2">
        {goalBox("goal", "Amount you want (₹)")}
        {goalBox("years", "Years until you need it")}
        {goalBox("rate", "Expected yearly return (%)")}
        {goalBox("inflation", "Yearly inflation (%)", "Optional. Raises a goal in today's prices.")}
      </div>
      <div id="lumpsum-goal" aria-live="polite">
        <StatGrid
          items={[
            { id: "needed", label: "Invest today", value: aim.ok ? rupees(aim.needed) : "–" },
            { id: "future", label: "To reach", value: aim.ok ? rupees(aim.future) : "–" },
            { id: "growth", label: "Growth it needs", value: aim.ok ? rupees(aim.growth) : "–" },
          ]}
        />
      </div>
      {aim.ok && (
        <DataTable
          id="lumpsum-waits"
          label="Amount to invest today for different periods"
          columns={["Years", "Invest today"]}
          rows={aim.waits.map((row) => [String(row.years), rupees(row.needed)])}
        />
      )}
    </div>
  );

  const pastPanel = (
    <div className="grid gap-4">
      <div className="grid items-start gap-3 sm:grid-cols-2">
        {pastBox("start", "Amount you invested (₹)")}
        {pastBox("end", "Value now, or when sold (₹)")}
        {pastBox("years", "Years held")}
        {pastBox("months", "And months")}
      </div>
      <div id="lumpsum-return" aria-live="polite" className="grid gap-3">
        <StatGrid
          items={[
            {
              id: "cagr",
              label: "Yearly return (CAGR)",
              value: back.ok ? percent(back.cagr) : "–",
            },
            { id: "total", label: "Whole return", value: back.ok ? percent(back.total) : "–" },
            { id: "profit", label: "Gain or loss", value: back.ok ? rupees(back.gain) : "–" },
          ]}
        />
        {back.ok && back.short && (
          <Alert tone="info">
            Held for less than a year: the yearly figure assumes the same pace for a full year, so
            the whole return is the fairer number.
          </Alert>
        )}
      </div>
    </div>
  );

  return (
    <Tabs
      id="lumpsum"
      label="What to work out"
      tabs={[
        { id: "grow", label: "Growth", panel: growPanel },
        { id: "goal", label: "Goal", panel: goalPanel },
        { id: "return", label: "Past return", panel: pastPanel },
      ]}
    />
  );
}
