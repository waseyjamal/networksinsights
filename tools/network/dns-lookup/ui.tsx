import { Alert, askDns, Button, DataTable, Input, Select } from "@ui";
import { type FormEvent, useEffect, useRef, useState } from "react";
import {
  asText,
  compare,
  failure,
  LIMITS,
  LOOKUP_TYPES,
  type LookupType,
  plan,
  RESOLVER_CHOICES,
  RESOLVER_LABELS,
  type ResolverChoice,
  type ResolverResult,
  runLookup,
  statusText,
  TYPE_LABELS,
  ttlText,
} from "./logic";

// The workspace of DNS Lookup. Nothing is sent until the visitor presses Look up; then only the
// name and the record types go to the DNS service they chose, Cloudflare DNS or Google Public DNS
// (ADR 0082), and nowhere else. Nothing is stored. A new lookup cancels the one before it.

type Phase = "idle" | "looking" | "done" | "error";

export default function ToolUi() {
  const [name, setName] = useState("");
  const [type, setType] = useState<LookupType>("ALL");
  const [resolver, setResolver] = useState<ResolverChoice>("cloudflare");
  const [phase, setPhase] = useState<Phase>("idle");
  const [problem, setProblem] = useState("");
  const [asked, setAsked] = useState("");
  const [results, setResults] = useState<ResolverResult[]>([]);
  const [copied, setCopied] = useState("");
  const current = useRef<AbortController | undefined>(undefined);

  useEffect(() => () => current.current?.abort(), []);

  const lookUp = async (event: FormEvent) => {
    event.preventDefault();
    const planned = plan({ name, type, resolver });
    setCopied("");
    if (!planned.ok) {
      setProblem(planned.problem);
      setPhase("error");
      setResults([]);
      return;
    }
    current.current?.abort();
    const controller = new AbortController();
    current.current = controller;
    setProblem("");
    setPhase("looking");
    setAsked(planned.address ? `${planned.address} (${planned.name})` : planned.name);
    const found = await runLookup(planned, (service, query, recordType) =>
      askDns(service, query, recordType, {
        signal: controller.signal,
        timeoutMs: LIMITS.timeoutMs,
      }),
    );
    if (current.current !== controller) return;
    setResults(found);
    setPhase(found.every((result) => result.error) ? "error" : "done");
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(asText(results));
      setCopied("The records were copied to the clipboard.");
    } catch {
      setCopied("Your browser did not allow copying. Select the table and copy it.");
    }
  };

  const both = results.length === 2;
  const comparison = both ? compare(results) : undefined;
  const records = results.flatMap((result) => result.types.flatMap((found) => found.rows));

  return (
    <div id="dns-lookup-workspace" data-state={phase} className="grid gap-4">
      <form className="grid gap-4" onSubmit={lookUp} noValidate>
        <Input
          id="dns-lookup-name"
          label="Domain or IP address"
          hint="An IP address looks up its name (a reverse lookup)."
          placeholder="example.com"
          autoComplete="off"
          autoCapitalize="off"
          spellCheck={false}
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
        <div className="grid gap-4 sm:grid-cols-2">
          <Select
            id="dns-lookup-type"
            label="Record type"
            value={type}
            onChange={(event) => setType(event.target.value as LookupType)}
          >
            {LOOKUP_TYPES.map((value) => (
              <option key={value} value={value}>
                {TYPE_LABELS[value]}
              </option>
            ))}
          </Select>
          <Select
            id="dns-lookup-resolver"
            label="DNS service"
            hint="The name you look up is sent to this service only."
            value={resolver}
            onChange={(event) => setResolver(event.target.value as ResolverChoice)}
          >
            {RESOLVER_CHOICES.map((value) => (
              <option key={value} value={value}>
                {RESOLVER_LABELS[value]}
              </option>
            ))}
          </Select>
        </div>
        <div className="ni-workspace__actions">
          <Button
            id="dns-lookup-run"
            type="submit"
            variant="primary"
            disabled={phase === "looking"}
          >
            {phase === "looking" ? "Looking up…" : "Look up"}
          </Button>
          {records.length > 0 && (
            <Button id="dns-lookup-copy" type="button" onClick={copy}>
              Copy records
            </Button>
          )}
        </div>
      </form>

      {problem && (
        <Alert tone="warning" title="Check the name" id="dns-lookup-problem">
          {problem}
        </Alert>
      )}
      {copied && (
        <p className="text-sm text-fg-muted" role="status" id="dns-lookup-copied">
          {copied}
        </p>
      )}

      {phase !== "looking" && results.length > 0 && (
        <div className="grid gap-4" id="dns-lookup-results">
          <p className="text-sm text-fg-muted">
            Results for <span className="font-mono text-fg">{asked}</span>
          </p>
          {results.map((result) => {
            const failed = failure(result);
            return (
              <div key={result.resolver} className="grid gap-2">
                {result.error && (
                  <Alert tone="danger" title={`${RESOLVER_LABELS[result.resolver]} gave no answer`}>
                    {result.error}
                  </Alert>
                )}
                {failed && (
                  <Alert
                    tone="warning"
                    title={both ? RESOLVER_LABELS[result.resolver] : "No records"}
                    data-status={failed.status}
                  >
                    {statusText(failed)}
                  </Alert>
                )}
                {!result.error && !failed && (
                  <p className="text-sm text-fg-muted" data-dnssec={result.authenticated}>
                    {result.authenticated
                      ? `DNSSEC: ${RESOLVER_LABELS[result.resolver]} checked these answers' signatures.`
                      : `DNSSEC: not checked by ${RESOLVER_LABELS[result.resolver]}. The domain may not be signed.`}
                  </p>
                )}
              </div>
            );
          })}

          {comparison && comparison.rows.length > 0 && (
            <>
              <Alert
                tone={comparison.differences === 0 ? "success" : "info"}
                title={
                  comparison.differences === 0
                    ? "Both services gave the same records"
                    : `The services differ on ${comparison.differences} ${comparison.differences === 1 ? "record" : "records"}`
                }
                id="dns-lookup-comparison"
              >
                {comparison.differences === 0
                  ? "Times to live can differ: each service counts down its own cached copy."
                  : "A record changed recently and the old one is still cached, or the domain answers differently by location."}
              </Alert>
              <DataTable
                id="dns-lookup-table"
                label="Records from both services"
                columns={["Type", "Value", RESOLVER_LABELS.cloudflare, RESOLVER_LABELS.google]}
                align={["start", "start", "end", "end"]}
                rows={comparison.rows.map((row) => [
                  row.type,
                  row.value,
                  row.ttl.cloudflare === undefined ? "Not returned" : ttlText(row.ttl.cloudflare),
                  row.ttl.google === undefined ? "Not returned" : ttlText(row.ttl.google),
                ])}
              />
            </>
          )}

          {!both && records.length > 0 && (
            <DataTable
              id="dns-lookup-table"
              label="DNS records"
              columns={["Type", "Name", "Value", "TTL"]}
              align={["start", "start", "start", "end"]}
              rows={records.map((row) => [row.type, row.name, row.value, ttlText(row.ttl)])}
            />
          )}

          {!both &&
            results[0] &&
            !failure(results[0]) &&
            results[0].types.some((found) => found.rows.length === 0) && (
              <p className="text-sm text-fg-muted" id="dns-lookup-empty">
                None found:{" "}
                {results[0].types
                  .filter((found) => found.rows.length === 0)
                  .map((found) => found.type)
                  .join(", ")}
                .
              </p>
            )}
        </div>
      )}
    </div>
  );
}
