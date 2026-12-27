import {
  Alert,
  Button,
  Checkbox,
  createWorkerClient,
  DataTable,
  Dropzone,
  Select,
  StatGrid,
  saveFile,
  WorkerJobError,
} from "@ui";
import { useEffect, useRef, useState } from "react";
import {
  type Change,
  type CompareJob,
  type CompareOptions,
  type Comparison,
  checkFile,
  formatSize,
  isIdentical,
  type Job,
  type JobResult,
  KIND_NAMES,
  LIMITS,
  LISTED,
  MESSAGES,
  outputName,
  type Pairing,
  type SheetInfo,
  type SheetSummary,
  type Source,
  sharedColumns,
} from "./logic";

// The workspace of Compare Two Excel Files. worker.ts reads each file as soon as it is chosen and
// compares the two as soon as both are there; every option compares again, with the files already
// open. The page gets the counts and the first changes; the report is made only when it is saved.

const client = createWorkerClient<Job, JobResult>(
  () => new Worker(new URL("./worker.ts", import.meta.url), { type: "module" }),
);

type Side = "left" | "right";

interface Slot {
  source: Source | null;
  sheets: SheetInfo[] | null;
  error: string;
}

const EMPTY: Slot = { source: null, sheets: null, error: "" };
const ACCEPT = ".xlsx,.xlsm,.csv,.tsv,.txt";

const failure = (caught: unknown) =>
  caught instanceof WorkerJobError && caught.expected ? caught.message : MESSAGES.failed;

const plural = (count: number, one: string, many: string) =>
  `${count.toLocaleString("en")} ${count === 1 ? one : many}`;

const list = (names: readonly string[]) => names.join(", ");

let nextId = 1;

/** What is worth knowing about a pair of sheets besides its rows. */
function notes(sheet: SheetSummary): string[] {
  const named = (kind: "added" | "removed") =>
    sheet.columns.filter((column) => column.kind === kind).map((column) => column.name);
  const added = named("added");
  const removed = named("removed");
  return [
    sheet.idColumn ? `Rows matched by ${sheet.idColumn}.` : "Rows matched by their order.",
    ...(added.length > 0 ? [`New columns: ${list(added)}.`] : []),
    ...(removed.length > 0 ? [`Removed columns: ${list(removed)}.`] : []),
    ...(sheet.repeatedIds > 0
      ? [
          `${plural(sheet.repeatedIds, "ID stands", "IDs stand")} in more than one row, so those rows were matched by their order.`,
        ]
      : []),
    ...(sheet.approximate
      ? ["The sheets differ so much that some equal rows may be listed as removed and added."]
      : []),
  ];
}

const shorten = (text: string) => (text.length > 160 ? `${text.slice(0, 160)}…` : text);

export default function ToolUi() {
  const [slots, setSlots] = useState<Record<Side, Slot>>({ left: EMPTY, right: EMPTY });
  const [pairing, setPairing] = useState<Pairing>({ by: "name" });
  const [match, setMatch] = useState<CompareOptions["match"]>({ by: "auto" });
  const [ignoreCase, setIgnoreCase] = useState(false);
  const [ignoreSpaces, setIgnoreSpaces] = useState(true);
  const [comparison, setComparison] = useState<Comparison | null>(null);
  const [busy, setBusy] = useState<"" | "comparing" | "saving">("");
  const [error, setError] = useState("");
  const latest = useRef<Record<Side, number>>({ left: 0, right: 0 });

  const choose = async (side: Side, files: File[]) => {
    const file = files[0];
    if (!file) return;
    const id = nextId++;
    latest.current[side] = id;
    const set = (slot: Slot) => {
      // A file chosen since then has the place now.
      if (latest.current[side] === id) setSlots((all) => ({ ...all, [side]: slot }));
    };
    setComparison(null);
    setError("");
    setPairing({ by: "name" });
    setMatch({ by: "auto" });
    const problem = checkFile(file);
    if (problem) return set({ ...EMPTY, error: `${file.name}: ${problem}` });
    const source = { id, file };
    set({ source, sheets: null, error: "" });
    try {
      const result = await client.run({ kind: "open", source });
      if (result.kind === "open") set({ source, sheets: result.sheets, error: "" });
    } catch (caught) {
      set({ ...EMPTY, error: `${file.name}: ${failure(caught)}` });
    }
  };

  const { left, right } = slots;
  const ready = left.source && left.sheets && right.source && right.sheets;
  const job: CompareJob | null =
    left.source && right.source && ready
      ? {
          left: left.source,
          right: right.source,
          pairing,
          options: { match, ignoreCase, ignoreSpaces },
        }
      : null;

  // biome-ignore lint/correctness/useExhaustiveDependencies: `job` is made of these on every render
  useEffect(() => {
    if (!job) return;
    const controller = new AbortController();
    setBusy("comparing");
    setError("");
    client
      .run({ kind: "compare", ...job }, { signal: controller.signal })
      .then((result) => {
        if (controller.signal.aborted || result.kind !== "compare") return;
        setComparison(result.comparison);
        setBusy("");
      })
      .catch((caught) => {
        if (controller.signal.aborted) return;
        setComparison(null);
        setError(failure(caught));
        setBusy("");
      });
    return () => controller.abort();
  }, [left.sheets, right.sheets, pairing, match, ignoreCase, ignoreSpaces]);

  const saveReport = async () => {
    if (!job) return;
    setBusy("saving");
    setError("");
    try {
      const result = await client.run({ kind: "report", ...job });
      if (result.kind === "report") saveFile(result.bytes, outputName(job.right.file.name));
    } catch (caught) {
      setError(failure(caught));
    } finally {
      setBusy("");
    }
  };

  const columns = ready ? sharedColumns(left.sheets ?? [], right.sheets ?? [], pairing) : [];
  const several = (left.sheets?.length ?? 0) > 1 || (right.sheets?.length ?? 0) > 1;
  const manySheets = (comparison?.sheets.length ?? 0) > 1;
  const toRow = (change: Change) => [
    KIND_NAMES[change.kind],
    ...(manySheets ? [change.sheet] : []),
    change.row,
    shorten(change.label),
    change.column,
    shorten(change.before),
    shorten(change.after),
  ];

  const place = (side: Side, title: string) => {
    const slot = slots[side];
    return (
      <div className="grid content-start gap-2">
        <Dropzone
          id={`compare-excel-files-${side}`}
          accept={ACCEPT}
          multiple={false}
          title={title}
          hint={`.xlsx, .xlsm or .csv, up to ${formatSize(LIMITS.maxInputBytes)}`}
          onFiles={(files) => void choose(side, files)}
        />
        {slot.source && (
          <p className="text-sm text-fg-muted" id={`compare-excel-files-${side}-name`}>
            <span className="font-semibold break-all">{slot.source.file.name}</span>
            {slot.sheets
              ? `: ${plural(slot.sheets.length, "sheet", "sheets")}, ${plural(
                  slot.sheets.reduce((sum, sheet) => sum + sheet.rows, 0),
                  "row",
                  "rows",
                )}`
              : ": reading…"}
          </p>
        )}
        {slot.error && (
          <p className="text-sm text-danger-text" role="alert">
            {slot.error}
          </p>
        )}
      </div>
    );
  };

  const sheetSelect = (side: Side, label: string) => (
    <Select
      id={`compare-excel-files-${side}-sheet`}
      label={label}
      value={pairing.by === "choice" ? String(pairing[side]) : "0"}
      onChange={(event) =>
        pairing.by === "choice" && setPairing({ ...pairing, [side]: Number(event.target.value) })
      }
    >
      {slots[side].sheets?.map((sheet, index) => (
        <option key={sheet.name} value={index}>
          {sheet.name}
        </option>
      ))}
    </Select>
  );

  return (
    <>
      <div className="grid gap-4 sm:grid-cols-2">
        {place("left", "The older file")}
        {place("right", "The newer file")}
      </div>

      {ready && (
        <>
          <div className="grid items-start gap-4 sm:grid-cols-2">
            <Select
              id="compare-excel-files-match"
              label="Match rows by"
              hint="An ID column finds a row again after sorting"
              value={match.by === "column" ? `column:${match.name}` : match.by}
              onChange={(event) => {
                const { value } = event.target;
                setMatch(
                  value === "auto" || value === "order"
                    ? { by: value }
                    : { by: "column", name: value.slice("column:".length) },
                );
              }}
            >
              <option value="auto">An ID column, if one is found</option>
              <option value="order">Their order in the sheet</option>
              {columns.map((name) => (
                <option key={name} value={`column:${name}`}>
                  {`The column ${name}`}
                </option>
              ))}
            </Select>
            {several && (
              <Select
                id="compare-excel-files-sheets"
                label="Sheets"
                value={pairing.by}
                onChange={(event) =>
                  setPairing(
                    event.target.value === "choice"
                      ? { by: "choice", left: 0, right: 0 }
                      : { by: "name" },
                  )
                }
              >
                <option value="name">Every sheet, matched by name</option>
                <option value="choice">One sheet of each file</option>
              </Select>
            )}
            {pairing.by === "choice" && (
              <>
                {sheetSelect("left", "Sheet of the older file")}
                {sheetSelect("right", "Sheet of the newer file")}
              </>
            )}
          </div>
          <div className="grid gap-2 sm:grid-cols-2">
            <Checkbox
              id="compare-excel-files-spaces"
              label="Ignore extra spaces"
              checked={ignoreSpaces}
              onChange={(event) => setIgnoreSpaces(event.target.checked)}
            />
            <Checkbox
              id="compare-excel-files-case"
              label="Ignore capital letters"
              checked={ignoreCase}
              onChange={(event) => setIgnoreCase(event.target.checked)}
            />
          </div>
        </>
      )}

      {busy === "comparing" && !comparison && (
        <p className="text-sm text-fg-muted" role="status">
          Comparing…
        </p>
      )}
      {error && (
        <Alert tone="danger" title="It did not work">
          {error}
        </Alert>
      )}

      {comparison && (
        <>
          <StatGrid
            items={[
              { id: "added", label: "Rows added", value: String(comparison.totals.added) },
              { id: "removed", label: "Rows removed", value: String(comparison.totals.removed) },
              { id: "changed", label: "Rows changed", value: String(comparison.totals.changed) },
              { id: "cells", label: "Cells changed", value: String(comparison.totals.cells) },
              { id: "same", label: "Rows the same", value: String(comparison.totals.same) },
            ]}
          />
          {isIdentical(comparison) ? (
            <Alert tone="success" id="compare-excel-files-result" title="No differences">
              Every value is the same in both files.
            </Alert>
          ) : (
            <Alert tone="info" id="compare-excel-files-result" title="How they were compared">
              {comparison.sheets.map((sheet) => (
                <p key={sheet.name}>
                  {manySheets && <strong>{`${sheet.name}: `}</strong>}
                  {notes(sheet).join(" ")}
                </p>
              ))}
              {comparison.onlyLeft.length > 0 && (
                <p>Sheets only in the older file: {list(comparison.onlyLeft)}.</p>
              )}
              {comparison.onlyRight.length > 0 && (
                <p>Sheets only in the newer file: {list(comparison.onlyRight)}.</p>
              )}
            </Alert>
          )}
          {comparison.changes.length > 0 && (
            <>
              <div className="ni-workspace__actions">
                <Button
                  variant="primary"
                  loading={busy === "saving"}
                  onClick={() => void saveReport()}
                >
                  Download coloured report (.xlsx)
                </Button>
              </div>
              <p className="text-sm text-fg-muted" id="compare-excel-files-count">
                {plural(comparison.changeCount, "change", "changes")}
                {comparison.changeCount > LISTED &&
                  `, the first ${LISTED} shown. The report has them all.`}
              </p>
              <DataTable
                id="compare-excel-files-table"
                label="Changes"
                columns={[
                  "Change",
                  ...(manySheets ? ["Sheet"] : []),
                  "Row",
                  "Name",
                  "Column",
                  "Before",
                  "After",
                ]}
                rows={comparison.changes.map(toRow)}
                align={new Array<"start">(7).fill("start")}
              />
            </>
          )}
        </>
      )}
    </>
  );
}
