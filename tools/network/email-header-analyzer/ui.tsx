import { Alert, Badge, Button, DataTable, Textarea } from "@ui";
import { useState } from "react";
import {
  type Analysis,
  analyze,
  durationText,
  type Level,
  RELATION_TEXT,
  utcText,
  verdictLevel,
} from "./logic";

// The workspace of Email Header Analyzer. The headers are read in this page and sent nowhere: no
// DNS question, no network request. Headers carry names, addresses and servers, so nothing leaves.

const LEVELS: Readonly<
  Record<Level, { label: string; tone: "success" | "warning" | "danger" | "info" }>
> = {
  pass: { label: "Pass", tone: "success" },
  warn: { label: "Check", tone: "warning" },
  fail: { label: "Problem", tone: "danger" },
  info: { label: "Note", tone: "info" },
};

function Heading({ children }: { children: string }) {
  return <h3 className="text-base font-semibold">{children}</h3>;
}

function Results({ analysis }: { analysis: Analysis }) {
  const delivered = analysis.hops.length;
  return (
    <div className="grid gap-6" id="email-header-analyzer-results">
      {analysis.findings.length > 0 && (
        <ul className="grid gap-2 text-sm" id="email-header-analyzer-findings">
          {analysis.findings.map((finding) => (
            <li key={finding.text} className="flex items-start gap-2" data-level={finding.level}>
              <Badge tone={LEVELS[finding.level].tone} className="shrink-0">
                {LEVELS[finding.level].label}
              </Badge>
              <span>{finding.text}</span>
            </li>
          ))}
        </ul>
      )}

      {analysis.summary.length > 0 && (
        <DataTable
          id="email-header-analyzer-summary"
          label="The message"
          columns={["Header", "Value"]}
          align={["start", "start"]}
          rows={analysis.summary.map((line) => [line.label, line.value])}
        />
      )}

      {delivered > 0 && (
        <section className="grid gap-2" aria-labelledby="email-header-analyzer-path-title">
          <h3 className="text-base font-semibold" id="email-header-analyzer-path-title">
            The path, oldest first
          </h3>
          <p className="text-sm text-fg-muted" id="email-header-analyzer-total">
            {delivered} {delivered === 1 ? "hop" : "hops"}
            {analysis.total !== undefined &&
              `, ${durationText(analysis.total)} from ${analysis.sent === undefined ? "the first hop" : "the Date header"} to the last.`}
          </p>
          <DataTable
            id="email-header-analyzer-hops"
            label="Servers the message passed through"
            columns={["Hop", "From", "By", "With", "Time (UTC)", "Delay"]}
            align={["start", "start", "start", "start", "start", "end"]}
            rows={analysis.hops.map((hop) => [
              String(hop.step),
              [hop.from, hop.ip && !hop.from?.includes(hop.ip) && `[${hop.ip}]`]
                .filter(Boolean)
                .join(" ") || "Not stated",
              hop.by ?? "Not stated",
              `${hop.with ?? "Not stated"}${hop.encrypted ? " (TLS)" : ""}`,
              hop.time === undefined ? "Not stated" : utcText(hop.time).replace(" UTC", ""),
              hop.delay === undefined ? "" : durationText(hop.delay),
            ])}
          />
        </section>
      )}

      {analysis.verdicts.length > 0 && (
        <section className="grid gap-2">
          <Heading>Checks by the receiving server</Heading>
          {analysis.authServer && (
            <p className="text-sm text-fg-muted">
              From the Authentication-Results header that{" "}
              <span className="font-mono">{analysis.authServer}</span> added.
            </p>
          )}
          <ul className="grid gap-2 text-sm" id="email-header-analyzer-verdicts">
            {analysis.verdicts.map((verdict) => (
              <li
                key={`${verdict.method}-${verdict.result}-${JSON.stringify(verdict.props)}`}
                className="flex flex-wrap items-center gap-2"
                data-method={verdict.method}
              >
                <Badge tone={LEVELS[verdictLevel(verdict.result)].tone}>
                  {verdict.method.toUpperCase()} {verdict.result}
                </Badge>
                <span className="break-all font-mono text-fg-muted">
                  {Object.entries(verdict.props)
                    .map(([name, value]) => `${name}=${value}`)
                    .join(" ")}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {analysis.alignment.length > 0 && analysis.fromDomain && (
        <section className="grid gap-2">
          <Heading>Do the checked domains match the From domain?</Heading>
          <DataTable
            id="email-header-analyzer-alignment"
            label={`Domains compared with ${analysis.fromDomain}`}
            columns={["Checked", "Domain", `Compared with ${analysis.fromDomain}`]}
            align={["start", "start", "start"]}
            rows={analysis.alignment.map((one) => [
              one.label,
              one.domain,
              RELATION_TEXT[one.relation],
            ])}
          />
          <p className="text-sm text-fg-muted">
            The parent domain is worked out from the name alone, so a match is approximate. The
            receiving server&apos;s DMARC result above is the one that counts.
          </p>
        </section>
      )}

      {analysis.signatures.length > 0 && (
        <section className="grid gap-2">
          <Heading>DKIM signatures</Heading>
          <DataTable
            id="email-header-analyzer-signatures"
            label="DKIM signatures"
            columns={["Domain (d=)", "Selector (s=)", "Algorithm", "Headers signed"]}
            align={["start", "start", "start", "start"]}
            rows={analysis.signatures.map((signature) => [
              signature.domain || "Not stated",
              signature.selector || "Not stated",
              signature.algorithm || "Not stated",
              signature.signs.join(", "),
            ])}
          />
          <p className="text-sm text-fg-muted">
            To read a signature&apos;s public key, type its domain and selector in{" "}
            <a href="/spf-dkim-dmarc-checker/">SPF DKIM DMARC Checker</a>.
          </p>
        </section>
      )}

      {analysis.spam.length > 0 && (
        <DataTable
          id="email-header-analyzer-spam"
          label="Spam filter headers"
          columns={["Header", "Value"]}
          align={["start", "start"]}
          rows={analysis.spam.map((header) => [header.name, header.value])}
        />
      )}
    </div>
  );
}

export default function ToolUi() {
  const [text, setText] = useState("");
  const [analysis, setAnalysis] = useState<Analysis | undefined>(undefined);
  const [problem, setProblem] = useState("");

  const run = () => {
    const outcome = analyze(text);
    if (outcome.ok) {
      setAnalysis(outcome.analysis);
      setProblem("");
    } else {
      setAnalysis(undefined);
      setProblem(outcome.problem);
    }
  };

  const state = analysis ? "done" : problem ? "error" : "idle";

  return (
    <div id="email-header-analyzer-workspace" data-state={state} className="grid gap-4">
      <Textarea
        id="email-header-analyzer-input"
        label="Email headers"
        hint="Paste the full original message, or only its headers. Nothing is sent anywhere."
        rows={10}
        spellCheck={false}
        className="font-mono"
        value={text}
        onChange={(event) => setText(event.target.value)}
      />
      <div className="ni-workspace__actions">
        <Button
          id="email-header-analyzer-run"
          variant="primary"
          onClick={run}
          disabled={text.trim() === ""}
        >
          Analyze headers
        </Button>
        {(text !== "" || analysis) && (
          <Button
            id="email-header-analyzer-clear"
            onClick={() => {
              setText("");
              setAnalysis(undefined);
              setProblem("");
            }}
          >
            Clear
          </Button>
        )}
      </div>
      {problem && (
        <Alert tone="warning" title="Nothing to analyze" id="email-header-analyzer-problem">
          {problem}
        </Alert>
      )}
      {analysis && <Results analysis={analysis} />}
    </div>
  );
}
