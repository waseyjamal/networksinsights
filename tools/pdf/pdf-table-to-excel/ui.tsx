import {
  Alert,
  Button,
  Checkbox,
  createWorkerClient,
  DataTable,
  Dropzone,
  Input,
  Progress,
  Select,
  saveFile,
  WorkerJobError,
} from "@ui";
import { useMemo, useState } from "react";
import {
  buildTables,
  checkFile,
  columnAlign,
  columnName,
  emptyPages,
  formatSize,
  hasNoText,
  type Job,
  type JobResult,
  LIMITS,
  MESSAGES,
  outputName,
  type PageWords,
  PREVIEW_ROWS,
  pagesForRun,
  type Table,
  toCsv,
  type Which,
  xlsxFiles,
} from "./logic";

// The workspace of PDF Table to Excel. Choosing a PDF starts worker.ts, which counts its pages with
// PDF.js; Find tables reads the words of the chosen pages there, with their positions, and the page
// builds the tables from them (logic.ts), so changing an option redraws the preview at once without
// reading the PDF again. The .xlsx is zipped in the worker with fflate (ADR 0064); the CSV is plain
// text. PDF.js loads only with the worker, after the visitor chooses a PDF (ADR 0057).

const client = createWorkerClient<Job, JobResult>(
  () => new Worker(new URL("./worker.ts", import.meta.url), { type: "module" }),
);

interface Source {
  file: File;
  pages: number;
}

const failure = (caught: unknown, fallback: string) =>
  caught instanceof WorkerJobError && caught.expected ? caught.message : fallback;

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

function Preview({ table, index }: { table: Table; index: number }) {
  const columns = ["Row", ...Array.from({ length: table.columns }, (_, col) => columnName(col))];
  const rows = table.rows
    .slice(0, PREVIEW_ROWS)
    .map((row, r) => [String(r + 1), ...row.cells.map((cell) => cell.text)]);
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <p className="text-sm font-semibold" id={`pdf-table-to-excel-table-${index + 1}-name`}>
        {table.name}: {plural(table.rows.length, "row", "rows")},{" "}
        {plural(table.columns, "column", "columns")}
        {table.rows.length > PREVIEW_ROWS && `, the first ${PREVIEW_ROWS} shown`}
      </p>
      <DataTable
        id={`pdf-table-to-excel-table-${index + 1}`}
        label={`Preview of ${table.name}`}
        columns={columns}
        rows={rows}
        align={["start", ...columnAlign(table)]}
      />
    </div>
  );
}

export default function ToolUi() {
  const [source, setSource] = useState<Source | null>(null);
  const [fileError, setFileError] = useState("");
  const [opening, setOpening] = useState(false);
  const [which, setWhich] = useState<Which>("all");
  const [chosen, setChosen] = useState("");
  const [joinPages, setJoinPages] = useState(true);
  const [joinWrapped, setJoinWrapped] = useState(true);
  const [busy, setBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const [progress, setProgress] = useState(0);
  const [read, setRead] = useState<PageWords[] | null>(null);
  const [error, setError] = useState("");

  const tables = useMemo(
    () => (read ? buildTables(read, { joinPages, joinWrapped }) : []),
    [read, joinPages, joinWrapped],
  );

  const open = async (files: File[]) => {
    const file = files[0];
    if (!file) return;
    setRead(null);
    setError("");
    const problem = checkFile(file);
    if (problem) {
      setSource(null);
      setFileError(`${file.name}: ${problem}`);
      return;
    }
    setFileError("");
    setOpening(true);
    try {
      const result = await client.run({ kind: "count", file });
      if (result.kind === "count") setSource({ file, pages: result.pages });
    } catch (caught) {
      setSource(null);
      setFileError(`${file.name}: ${failure(caught, MESSAGES.unreadable)}`);
    } finally {
      setOpening(false);
    }
  };

  const find = async () => {
    if (!source) return;
    setRead(null);
    const run = pagesForRun(which, chosen, source.pages);
    if (!run.ok) {
      setError(run.error);
      return;
    }
    setError("");
    setBusy(true);
    setProgress(0);
    try {
      const result = await client.run(
        { kind: "read", file: source.file, pages: run.pages },
        { onProgress: ({ done, total }) => setProgress(Math.round((done / total) * 100)) },
      );
      if (result.kind === "read") setRead(result.pages);
    } catch (caught) {
      setError(failure(caught, MESSAGES.failed));
    } finally {
      setBusy(false);
    }
  };

  const saveXlsx = async () => {
    if (!source || tables.length === 0) return;
    setSaving(true);
    setError("");
    try {
      const result = await client.run({ kind: "zip", files: xlsxFiles(tables) });
      if (result.kind === "zip") saveFile(result.bytes, outputName(source.file.name, "xlsx"));
    } catch (caught) {
      setError(failure(caught, MESSAGES.zipFailed));
    } finally {
      setSaving(false);
    }
  };

  const saveCsv = () => {
    if (!source || tables.length === 0) return;
    saveFile(toCsv(tables), outputName(source.file.name, "csv"));
  };

  const blank = read ? emptyPages(read) : [];

  return (
    <>
      <Dropzone
        id="pdf-table-to-excel-file"
        accept="application/pdf,.pdf"
        multiple={false}
        title="Drop a PDF here"
        hint={`or click to choose. One PDF, up to ${formatSize(LIMITS.maxInputBytes)}`}
        onFiles={(files) => void open(files)}
      />
      {opening && <p className="text-sm text-fg-muted">Opening the PDF…</p>}
      {fileError && (
        <Alert tone="warning" title="This file was not opened">
          {fileError}
        </Alert>
      )}

      {source && (
        <>
          <p className="text-sm text-fg-muted" id="pdf-table-to-excel-original">
            {source.file.name}: {plural(source.pages, "page", "pages")},{" "}
            {formatSize(source.file.size)}
          </p>
          <div className="grid items-start gap-4 sm:grid-cols-2">
            <Select
              id="pdf-table-to-excel-which"
              label="Pages"
              value={which}
              onChange={(event) => {
                setWhich(event.target.value as Which);
                setError("");
              }}
            >
              <option value="all">All pages</option>
              <option value="chosen">Only the pages I choose</option>
            </Select>
            {which === "chosen" && (
              <Input
                id="pdf-table-to-excel-pages"
                label="Pages to read"
                hint="For example 1, 3-4, or 7- for page 7 to the end"
                value={chosen}
                onChange={(event) => setChosen(event.target.value)}
              />
            )}
          </div>
          <Checkbox
            id="pdf-table-to-excel-join-pages"
            label="Put every page in one table, keeping a header repeated on each page once"
            checked={joinPages}
            onChange={(event) => setJoinPages(event.target.checked)}
          />
          <Checkbox
            id="pdf-table-to-excel-join-wrapped"
            label="Join a description that runs onto the next line to its row"
            checked={joinWrapped}
            onChange={(event) => setJoinWrapped(event.target.checked)}
          />
          <div className="ni-workspace__actions">
            <Button variant="primary" loading={busy} onClick={() => void find()}>
              Find tables
            </Button>
          </div>
        </>
      )}

      {busy && <Progress value={progress} label="Reading the pages" />}
      {error && (
        <p className="text-sm text-danger-text" role="alert">
          {error}
        </p>
      )}

      {read && source && hasNoText(read) && (
        <Alert tone="warning" title="No text found">
          {MESSAGES.noText} <a href="/ocr/">The OCR tool</a> can read text from a picture.
        </Alert>
      )}

      {read && source && !hasNoText(read) && tables.length > 0 && (
        <>
          <p className="text-sm text-fg-muted" id="pdf-table-to-excel-summary">
            {plural(read.length, "page", "pages")} read, {plural(tables.length, "table", "tables")}{" "}
            found
            {blank.length > 0 &&
              `. No text on ${blank.length === 1 ? "page" : "pages"} ${blank.join(", ")}: ${
                blank.length === 1 ? "it may be a picture" : "they may be pictures"
              }`}
            . Check the preview, then download.
          </p>
          <div className="ni-workspace__actions">
            <Button variant="primary" loading={saving} onClick={() => void saveXlsx()}>
              Download Excel (.xlsx)
            </Button>
            <Button onClick={saveCsv}>Download CSV</Button>
          </div>
          {tables.map((table, index) => (
            <Preview key={table.name} table={table} index={index} />
          ))}
        </>
      )}
    </>
  );
}
