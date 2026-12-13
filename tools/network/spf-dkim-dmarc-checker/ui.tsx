import { RESOLVERS, type ResolverId } from "@networksinsights/tool-sdk/dns";
import { Alert, askDns, Badge, Button, Card, Input, Select } from "@ui";
import { type FormEvent, type ReactNode, useEffect, useRef, useState } from "react";
import {
  COMMON_SELECTORS,
  dkimFindings,
  type Finding,
  type Level,
  LIMITS,
  mxText,
  plan,
  type Report,
  runCheck,
  spfLines,
  worst,
} from "./logic";

// The workspace of SPF DKIM DMARC Checker. Nothing is sent until the visitor presses Check; then
// only DNS names (the domain, the names its SPF record includes, _dmarc and _domainkey names) go to
// the DNS service they chose, Cloudflare DNS or Google Public DNS (ADR 0082). Nothing is stored.

type Phase = "idle" | "checking" | "done" | "error";

const LEVELS: Readonly<
  Record<Level, { label: string; tone: "success" | "warning" | "danger" | "info" }>
> = {
  pass: { label: "Pass", tone: "success" },
  warn: { label: "Check", tone: "warning" },
  fail: { label: "Problem", tone: "danger" },
  info: { label: "Note", tone: "info" },
};

function Findings({ findings }: { findings: readonly Finding[] }) {
  return (
    <ul className="grid gap-2 text-sm">
      {findings.map((finding) => (
        <li key={finding.text} className="flex items-start gap-2" data-level={finding.level}>
          <Badge tone={LEVELS[finding.level].tone} className="shrink-0">
            {LEVELS[finding.level].label}
          </Badge>
          <span>{finding.text}</span>
        </li>
      ))}
    </ul>
  );
}

function Section({
  id,
  title,
  level,
  children,
}: {
  id: string;
  title: string;
  level: Level;
  children: ReactNode;
}) {
  return (
    <Card padding="md" id={id} data-level={level} className="grid gap-3">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-base font-semibold">{title}</h3>
        <Badge tone={LEVELS[level].tone}>{LEVELS[level].label}</Badge>
      </div>
      {children}
    </Card>
  );
}

// Literal classes, so Tailwind generates them: one step per level of includes.
const INDENT = ["", "ps-5", "ps-10", "ps-15", "ps-20", "ps-25"] as const;

const Record = ({ text }: { text: string }) => (
  <p className="break-all rounded-md bg-surface-sunken p-2 font-mono text-sm">{text}</p>
);

export default function ToolUi() {
  const [domain, setDomain] = useState("");
  const [selectors, setSelectors] = useState("");
  const [resolver, setResolver] = useState<ResolverId>("cloudflare");
  const [phase, setPhase] = useState<Phase>("idle");
  const [problem, setProblem] = useState("");
  const [report, setReport] = useState<Report | undefined>(undefined);
  const [askedOf, setAskedOf] = useState<ResolverId>("cloudflare");
  const current = useRef<AbortController | undefined>(undefined);

  useEffect(() => () => current.current?.abort(), []);

  const check = async (event: FormEvent) => {
    event.preventDefault();
    const planned = plan({ domain, selectors, resolver });
    if (!planned.ok) {
      setProblem(planned.problem);
      setReport(undefined);
      setPhase("error");
      return;
    }
    current.current?.abort();
    const controller = new AbortController();
    current.current = controller;
    setProblem("");
    setPhase("checking");
    setAskedOf(resolver);
    try {
      const found = await runCheck(planned, (name, type) =>
        askDns(resolver, name, type, { signal: controller.signal, timeoutMs: LIMITS.timeoutMs }),
      );
      if (current.current !== controller) return;
      setReport(found);
      setPhase("done");
    } catch (error) {
      if (current.current !== controller) return;
      const service = RESOLVERS[resolver].name;
      setProblem(
        error instanceof Error && error.name === "AbortError"
          ? `${service} did not answer within ${LIMITS.timeoutMs / 1000} seconds. Try again, or choose the other service.`
          : `${service} could not be reached. Check your connection, or choose the other service. Some networks and browser extensions block DNS services.`,
      );
      setReport(undefined);
      setPhase("error");
    }
  };

  return (
    <div id="spf-dkim-dmarc-checker-workspace" data-state={phase} className="grid gap-4">
      <form className="grid gap-4" onSubmit={check} noValidate>
        <Input
          id="spf-dkim-dmarc-checker-domain"
          label="Domain"
          hint="The part of an email address after the @."
          placeholder="example.com"
          autoComplete="off"
          autoCapitalize="off"
          spellCheck={false}
          value={domain}
          onChange={(event) => setDomain(event.target.value)}
        />
        <div className="grid gap-4 sm:grid-cols-2">
          <Input
            id="spf-dkim-dmarc-checker-selectors"
            label="DKIM selectors (optional)"
            hint={`The s= value of a DKIM-Signature. Empty tries ${COMMON_SELECTORS.length} common ones.`}
            placeholder="selector1"
            autoComplete="off"
            autoCapitalize="off"
            spellCheck={false}
            value={selectors}
            onChange={(event) => setSelectors(event.target.value)}
          />
          <Select
            id="spf-dkim-dmarc-checker-resolver"
            label="DNS service"
            hint="The names checked are sent to this service only."
            value={resolver}
            onChange={(event) => setResolver(event.target.value as ResolverId)}
          >
            <option value="cloudflare">{RESOLVERS.cloudflare.name}</option>
            <option value="google">{RESOLVERS.google.name}</option>
          </Select>
        </div>
        <div className="ni-workspace__actions">
          <Button
            id="spf-dkim-dmarc-checker-run"
            type="submit"
            variant="primary"
            disabled={phase === "checking"}
          >
            {phase === "checking" ? "Checking…" : "Check"}
          </Button>
        </div>
      </form>

      {problem && (
        <Alert tone="warning" title="The check did not run" id="spf-dkim-dmarc-checker-problem">
          {problem}
        </Alert>
      )}

      {phase === "done" && report && (
        <div className="grid gap-4" id="spf-dkim-dmarc-checker-results">
          <p className="text-sm text-fg-muted" id="spf-dkim-dmarc-checker-mx">
            Mail servers of <span className="font-mono text-fg">{report.domain}</span>:{" "}
            {mxText(report.mx)}
          </p>

          <Section id="spf-dkim-dmarc-checker-spf" title="SPF" level={worst(report.spf.findings)}>
            {report.spf.records[0] && <Record text={report.spf.records[0]} />}
            <Findings findings={report.spf.findings} />
            {report.spf.tree && report.spf.tree.children.length > 0 && (
              <div className="grid gap-1">
                <p className="text-sm font-medium">Includes, and the lookups each costs</p>
                <ul className="grid gap-1 font-mono text-sm" id="spf-dkim-dmarc-checker-tree">
                  {spfLines(report.spf.tree).map(({ depth, node }, index) => (
                    <li
                      // biome-ignore lint/suspicious/noArrayIndexKey: the tree is a fixed ordered list
                      key={index}
                      className={INDENT[Math.min(depth, INDENT.length - 1)]}
                    >
                      {node.via === "domain" ? "" : `${node.via} `}
                      {node.domain} ({node.lookups} {node.lookups === 1 ? "lookup" : "lookups"})
                      {node.problem && <span className="text-danger"> {node.problem}</span>}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </Section>

          <Section
            id="spf-dkim-dmarc-checker-dkim"
            title="DKIM"
            level={worst(dkimFindings(report.dkim))}
          >
            {report.dkim.keys.map((key) => (
              <div key={key.selector} className="grid gap-2" data-selector={key.selector}>
                <p className="text-sm">
                  <span className="font-mono">{key.name}</span>: {key.key}
                </p>
                <Findings findings={key.findings} />
              </div>
            ))}
            <Findings findings={report.dkim.findings} />
            {report.dkim.keys.length > 0 && report.dkim.missing.length > 0 && (
              <p className="text-sm text-fg-muted">No key at: {report.dkim.missing.join(", ")}.</p>
            )}
          </Section>

          <Section
            id="spf-dkim-dmarc-checker-dmarc"
            title="DMARC"
            level={worst(report.dmarc.findings)}
          >
            {report.dmarc.records[0] && <Record text={report.dmarc.records[0]} />}
            <Findings findings={report.dmarc.findings} />
          </Section>

          <p className="text-sm text-fg-muted" id="spf-dkim-dmarc-checker-queries">
            {report.queries} DNS {report.queries === 1 ? "question" : "questions"} sent to{" "}
            {RESOLVERS[askedOf].name}.
          </p>
        </div>
      )}
    </div>
  );
}
