import {
  Alert,
  Button,
  createWorkerClient,
  DataTable,
  Dropzone,
  FileResult,
  FileResultList,
  Input,
  Select,
  StatGrid,
  saveFile,
  WorkerJobError,
} from "@ui";
import { useMemo, useState } from "react";
import {
  checkFile,
  checkText,
  type DateOrder,
  findStatement,
  formatSize,
  hasNoText,
  headings,
  type Job,
  type JobResult,
  joinStatements,
  LIMITS,
  MESSAGES,
  money,
  outputName,
  PREVIEW_ROWS,
  previewRows,
  type Role,
  readStatement,
  type Statement,
  toCsv,
  toWorkbook,
} from "./logic";

// The workspace of Bank Statement PDF to Excel. Each PDF is read by worker.ts with PDF.js as soon as
// it is chosen; a locked one asks for its password, which goes to the worker for that one read and
// is then forgotten. The transactions are made here from the words (statement.ts), so changing what
// a column holds, or how dates are written, redraws the table at once.

const client = createWorkerClient<Job, JobResult>(
  () => new Worker(new URL("./worker.ts", import.meta.url), { type: "module" }),
);

interface Source {
  id: number;
  file: File;
  state: "reading" | "locked" | "ready" | "error";
  message: string;
  password: string;
  pages: number;
  statement: Statement | null;
}

const ROLES: readonly (readonly [Role, string])[] = [
  ["date", "Date"],
  ["description", "Description"],
  ["reference", "Reference"],
  ["debit", "Debit (money out)"],
  ["credit", "Credit (money in)"],
  ["amount", "Amount, in or out"],
  ["type", "Cr or Dr"],
  ["balance", "Balance"],
  ["skip", "Leave out"],
];

const failure = (caught: unknown, fallback: string) =>
  caught instanceof WorkerJobError && caught.expected ? caught.message : fallback;

const plural = (count: number, one: string, many: string) =>
  `${count.toLocaleString("en")} ${count === 1 ? one : many}`;

let nextId = 1;

export default function ToolUi() {
  const [sources, setSources] = useState<Source[]>([]);
  const [fileErrors, setFileErrors] = useState<string[]>([]);
  const [order, setOrder] = useState<DateOrder>("auto");
  const [year, setYear] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const change = (id: number, more: Partial<Source>) =>
    setSources((all) => all.map((source) => (source.id === id ? { ...source, ...more } : source)));

  const read = async (id: number, file: File, password?: string) => {
    change(id, { state: "reading", message: "" });
    try {
      const result = await client.run({
        kind: "read",
        file,
        ...(password === undefined ? {} : { password }),
      });
      if (result.kind === "locked") {
        change(id, {
          state: "locked",
          password: "",
          message: result.wrong ? MESSAGES.wrongPassword : "",
        });
      } else if (result.kind === "read") {
        const statement = findStatement(file.name, result.pages);
        const problem = hasNoText(result.pages)
          ? MESSAGES.noText
          : readStatement(statement, { order: "auto", year: null }).rows.length === 0
            ? MESSAGES.noRows
            : "";
        change(id, {
          state: problem ? "error" : "ready",
          message: problem,
          password: "",
          pages: result.pages.length,
          statement: problem ? null : statement,
        });
      }
    } catch (caught) {
      change(id, { state: "error", password: "", message: failure(caught, MESSAGES.unreadable) });
    }
  };

  const add = (files: File[]) => {
    setError("");
    const problems: string[] = [];
    const added: Source[] = [];
    for (const file of files) {
      const same = (source: Source) =>
        source.file.name === file.name &&
        source.file.size === file.size &&
        source.file.lastModified === file.lastModified;
      const problem =
        checkFile(file) ??
        (sources.some(same) || added.some(same) ? MESSAGES.twice : null) ??
        (sources.length + added.length >= LIMITS.maxFiles ? MESSAGES.tooMany : null);
      if (problem) problems.push(`${file.name}: ${problem}`);
      else
        added.push({
          id: nextId++,
          file,
          state: "reading",
          message: "",
          password: "",
          pages: 0,
          statement: null,
        });
    }
    setFileErrors(problems);
    setSources((all) => [...all, ...added]);
    for (const source of added) void read(source.id, source.file);
  };

  const setRole = (id: number, column: number, role: Role) =>
    setSources((all) =>
      all.map((source) =>
        source.id === id && source.statement
          ? {
              ...source,
              statement: {
                ...source.statement,
                columns: source.statement.columns.map((entry, index) =>
                  // One column a role: the one that had it is left out.
                  index === column
                    ? { ...entry, role }
                    : entry.role === role && role !== "skip"
                      ? { ...entry, role: "skip" as const }
                      : entry,
                ),
              },
            }
          : source,
      ),
    );

  const ready = sources.filter((source) => source.statement !== null);
  const typedYear = /^(?:19|20)\d\d$/.test(year) ? Number(year) : null;
  const statements = useMemo(
    () =>
      sources.flatMap((source) =>
        source.statement ? [readStatement(source.statement, { order, year: typedYear })] : [],
      ),
    [sources, order, typedYear],
  );
  const joined = useMemo(() => joinStatements(statements), [statements]);
  const needsYear = year !== "" || statements.some((statement) => statement.needsYear);
  const unclear = statements.some((statement) => statement.unclearOrder);
  const names = joined.files.map((file) => file.name);

  const saveXlsx = async () => {
    setSaving(true);
    setError("");
    try {
      const result = await client.run({ kind: "zip", files: toWorkbook(joined) });
      if (result.kind === "zip") saveFile(result.bytes, outputName(names, "xlsx"));
    } catch (caught) {
      setError(failure(caught, MESSAGES.zipFailed));
    } finally {
      setSaving(false);
    }
  };

  const figures = new Set(["Debit", "Credit", "Balance"]);
  const columns = headings(joined);

  return (
    <>
      <Dropzone
        id="bank-statement-pdf-to-excel-file"
        accept="application/pdf,.pdf"
        title="Drop your bank statements here"
        hint={`or click to choose. Up to ${LIMITS.maxFiles} PDFs, ${formatSize(LIMITS.maxInputBytes)} each`}
        onFiles={add}
      />
      {fileErrors.length > 0 && (
        <Alert tone="warning" title="Some files were not added">
          {fileErrors.map((problem) => (
            <p key={problem}>{problem}</p>
          ))}
        </Alert>
      )}

      {sources.length > 0 && (
        <FileResultList label="Statements">
          {sources.map((source) => (
            <FileResult
              key={source.id}
              name={source.file.name}
              icon="pdf"
              state={
                source.state === "ready" ? "done" : source.state === "error" ? "error" : "working"
              }
              meta={
                source.pages > 0
                  ? `${plural(source.pages, "page", "pages")}, ${formatSize(source.file.size)}`
                  : formatSize(source.file.size)
              }
              actions={
                <Button
                  size="sm"
                  variant="ghost"
                  aria-label={`Remove ${source.file.name}`}
                  onClick={() => setSources((all) => all.filter((other) => other.id !== source.id))}
                >
                  Remove
                </Button>
              }
            >
              {source.state === "reading" && (
                <span className="text-sm text-fg-muted">Reading the pages…</span>
              )}
              {source.state === "error" && (
                <span className="text-sm text-danger-text" role="alert">
                  {source.message}
                </span>
              )}
              {source.state === "locked" && (
                <form
                  className="mt-2 flex flex-wrap items-end gap-2"
                  onSubmit={(event) => {
                    event.preventDefault();
                    if (source.password) void read(source.id, source.file, source.password);
                  }}
                >
                  <Input
                    id={`bank-statement-pdf-to-excel-password-${source.id}`}
                    type="password"
                    autoComplete="off"
                    label="Password of this PDF"
                    error={source.message || undefined}
                    value={source.password}
                    onChange={(event) => change(source.id, { password: event.target.value })}
                  />
                  <Button type="submit">Open</Button>
                </form>
              )}
            </FileResult>
          ))}
        </FileResultList>
      )}

      {ready.length > 0 && (
        <>
          <div className="grid items-start gap-4 sm:grid-cols-2">
            <Select
              id="bank-statement-pdf-to-excel-order"
              label="How dates are written"
              hint={
                unclear
                  ? "Every date here could be read both ways: choose the right one"
                  : "Changes only dates made of numbers"
              }
              value={order}
              onChange={(event) => setOrder(event.target.value as DateOrder)}
            >
              <option value="auto">Find out from the dates</option>
              <option value="dmy">Day first: 31/12/2026</option>
              <option value="mdy">Month first: 12/31/2026</option>
            </Select>
            {needsYear && (
              <Input
                id="bank-statement-pdf-to-excel-year"
                label="Year the statement ends in"
                hint="Its dates are printed without a year"
                inputMode="numeric"
                maxLength={4}
                value={year}
                onChange={(event) => setYear(event.target.value.trim())}
              />
            )}
          </div>

          <details id="bank-statement-pdf-to-excel-columns">
            <summary className="cursor-pointer text-sm font-semibold">
              Change what a column holds
            </summary>
            <div className="mt-3 grid gap-5">
              {ready.map((source) => (
                <fieldset className="grid gap-3" key={source.id}>
                  <legend className="mb-2 text-sm text-fg-muted">
                    {source.file.name}
                    {!source.statement?.headerFound && ": no headings found, so these are a guess"}
                  </legend>
                  <div className="grid items-start gap-3 sm:grid-cols-2 lg:grid-cols-3">
                    {source.statement?.columns.map((column, index) => (
                      <Select
                        key={column.x0}
                        id={`bank-statement-pdf-to-excel-column-${source.id}-${index + 1}`}
                        label={column.header || `Column ${index + 1}`}
                        hint={column.sample ? `Holds ${column.sample.slice(0, 60)}` : "Empty"}
                        value={column.role}
                        onChange={(event) => setRole(source.id, index, event.target.value as Role)}
                      >
                        {ROLES.map(([role, name]) => (
                          <option key={role} value={role}>
                            {name}
                          </option>
                        ))}
                      </Select>
                    ))}
                  </div>
                </fieldset>
              ))}
            </div>
          </details>

          <StatGrid
            items={[
              { id: "transactions", label: "Transactions", value: String(joined.payments) },
              { id: "debit", label: "Total debits", value: money(joined.debit) },
              { id: "credit", label: "Total credits", value: money(joined.credit) },
              { id: "opening", label: "Opening balance", value: money(joined.opening) || "None" },
              { id: "closing", label: "Closing balance", value: money(joined.closing) || "None" },
            ]}
          />

          {joined.off.length > 0 ? (
            <Alert
              tone="warning"
              id="bank-statement-pdf-to-excel-check"
              title={`${plural(joined.off.length, "balance does", "balances do")} not add up`}
            >
              <p>
                A row may be missing or misread just before{" "}
                {joined.off.length === 1 ? "it" : "each"}. Compare with the PDF:
              </p>
              <ul className="mt-1 grid list-disc gap-1 pl-5">
                {joined.off.slice(0, 5).map((index) => {
                  const row = joined.rows[index];
                  return (
                    row && (
                      <li key={index}>
                        Row {index + 1}, page {row.page} of {row.file}:{" "}
                        {checkText(row).toLowerCase()}
                      </li>
                    )
                  );
                })}
              </ul>
              {joined.off.length > 5 && <p className="mt-1">The table marks the others.</p>}
            </Alert>
          ) : joined.checked > 0 ? (
            <Alert
              tone="success"
              id="bank-statement-pdf-to-excel-check"
              title="Every balance adds up"
            >
              {plural(joined.checked, "printed balance matches", "printed balances match")} the
              amounts before {joined.checked === 1 ? "it" : "them"}.
            </Alert>
          ) : (
            <Alert
              tone="info"
              id="bank-statement-pdf-to-excel-check"
              title="Nothing to check against"
            >
              There are no running balances to compare, so look through the rows before you use
              them.
            </Alert>
          )}
          {joined.breaks.map((gap) => (
            <Alert key={gap.to} tone="warning" title="A statement may be missing">
              {gap.from} ends at {money(gap.closing)}, but {gap.to} starts at {money(gap.opening)}.
            </Alert>
          ))}

          <div className="ni-workspace__actions">
            <Button variant="primary" loading={saving} onClick={() => void saveXlsx()}>
              Download Excel (.xlsx)
            </Button>
            <Button onClick={() => saveFile(toCsv(joined), outputName(names, "csv"))}>
              Download CSV
            </Button>
          </div>
          {error && (
            <p className="text-sm text-danger-text" role="alert">
              {error}
            </p>
          )}
          <p className="text-sm text-fg-muted" id="bank-statement-pdf-to-excel-summary">
            {plural(joined.rows.length, "row", "rows")}
            {joined.rows.length > PREVIEW_ROWS && `, the first ${PREVIEW_ROWS} shown`}
          </p>
          <DataTable
            id="bank-statement-pdf-to-excel-table"
            label="Transactions"
            columns={["Row", ...columns]}
            rows={previewRows(joined)}
            align={["start", ...columns.map((name) => (figures.has(name) ? "end" : "start"))]}
          />
        </>
      )}
    </>
  );
}
