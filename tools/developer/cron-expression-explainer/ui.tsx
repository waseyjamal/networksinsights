import { Alert, Button, DataTable, Input, Select } from "@ui";
import { useEffect, useMemo, useState } from "react";
import { MACROS, NEXT_COUNT, nextRuns, parse, type Run, SAMPLES } from "./logic";

// The workspace of Cron Expression Explainer: one box for the expression, the meaning of each
// field, a sentence in plain English and the next run times in the chosen zone. The zone list and
// the current time come from the browser after the page loads, so the static page holds no time.

export default function ToolUi() {
  const [text, setText] = useState("30 9 * * 1-5");
  const [zone, setZone] = useState("UTC");
  const [zones, setZones] = useState<string[]>(["UTC"]);
  const [localZone, setLocalZone] = useState("");
  const [now, setNow] = useState<number | null>(null);
  const parsed = useMemo(() => parse(text), [text]);

  useEffect(() => {
    const own = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const all =
      typeof Intl.supportedValuesOf === "function" ? Intl.supportedValuesOf("timeZone") : [];
    setLocalZone(own);
    setZones([...new Set(["UTC", own, ...all])]);
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  const runs: Run[] | null = useMemo(() => {
    if (now === null || !parsed.ok || parsed.reboot) return null;
    return nextRuns(parsed.schedule, zone, now);
  }, [parsed, zone, now]);

  return (
    <>
      <Input
        id="cron-expression-explainer-input"
        label="Cron expression"
        hint="Five fields: minute, hour, day of month, month, day of week. Or a shortcut such as @daily."
        value={text}
        autoCapitalize="none"
        spellCheck={false}
        autoComplete="off"
        className="font-mono"
        error={parsed.ok ? undefined : parsed.error}
        onChange={(event) => setText(event.target.value)}
      />
      <fieldset className="flex flex-wrap gap-2">
        <legend className="sr-only">Examples</legend>
        {SAMPLES.map((sample) => (
          <Button
            key={sample.text}
            size="sm"
            variant="secondary"
            aria-pressed={text === sample.text}
            onClick={() => setText(sample.text)}
          >
            <span className="font-mono">{sample.text}</span>
            <span className="sr-only">, {sample.use}</span>
          </Button>
        ))}
      </fieldset>
      {parsed.ok && parsed.reboot && (
        <Alert tone="info" id="cron-expression-explainer-reboot">
          @reboot runs once each time the cron service starts, usually when the computer boots. It
          has no clock time, so there are no run times to list.
        </Alert>
      )}
      {parsed.ok && !parsed.reboot && (
        <>
          <p className="text-lg font-semibold" id="cron-expression-explainer-summary">
            {parsed.schedule.summary}
          </p>
          {parsed.schedule.expanded && (
            <p className="text-sm text-fg-muted">
              {text.trim().toLowerCase()} stands for{" "}
              <code>{MACROS[text.trim().toLowerCase()] ?? parsed.schedule.expanded}</code>.
            </p>
          )}
          {parsed.schedule.eitherDay && (
            <Alert tone="info" id="cron-expression-explainer-either">
              Both day fields are set, so cron runs on a day that matches either one, not only on
              days that match both. That is how standard cron has always worked.
            </Alert>
          )}
          <DataTable
            id="cron-expression-explainer-fields"
            label="Fields"
            columns={["Field", "Value", "Means"]}
            rows={parsed.schedule.fields.map((field) => [field.label, field.text, field.means])}
          />
          <Select
            id="cron-expression-explainer-zone"
            label="Time zone of the machine that runs it"
            hint={
              localZone
                ? `Servers usually run in UTC. Yours is ${localZone}.`
                : "Servers usually run in UTC."
            }
            value={zone}
            onChange={(event) => setZone(event.target.value)}
          >
            {zones.map((entry) => (
              <option key={entry} value={entry}>
                {entry}
              </option>
            ))}
          </Select>
          {runs && runs.length > 0 && (
            <div className="grid gap-2">
              <h3 className="text-sm font-semibold" id="cron-expression-explainer-next-title">
                Next {runs.length} run times, {zone}
              </h3>
              <ol
                className="grid gap-1 font-mono text-sm"
                id="cron-expression-explainer-next"
                aria-labelledby="cron-expression-explainer-next-title"
              >
                {runs.map((run) => (
                  <li key={run.instant}>{run.text}</li>
                ))}
              </ol>
            </div>
          )}
          {runs && runs.length === 0 && (
            <Alert tone="warning" id="cron-expression-explainer-never">
              This expression never runs in the next five years: no date matches all its fields,
              such as 30 February.
            </Alert>
          )}
          {runs && runs.length > 0 && runs.length < NEXT_COUNT && (
            <p className="text-sm text-fg-muted">Only these runs fall in the next five years.</p>
          )}
        </>
      )}
    </>
  );
}
