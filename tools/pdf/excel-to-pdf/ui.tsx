import {
  Alert,
  Button,
  Checkbox,
  createWorkerClient,
  Dropzone,
  Progress,
  Select,
  saveFile,
  WorkerJobError,
} from "@ui";
import { useEffect, useRef, useState } from "react";
import {
  checkFile,
  type Fit,
  formatSize,
  type Input,
  type Job,
  type JobResult,
  LIMITS,
  MESSAGES,
  type Orientation,
  outputName,
  type PaperName,
  regionOf,
  type SheetName,
} from "./logic";

// The workspace of Excel to PDF Converter. worker.ts opens the workbook as soon as it is chosen, so
// its sheets can be ticked, and draws the PDF when the button is pressed. Changing an option clears
// the last PDF, so what is saved always follows what the page says.

const client = createWorkerClient<Job, JobResult>(
  () => new Worker(new URL("./worker.ts", import.meta.url), { type: "module" }),
);

interface Result {
  bytes: Uint8Array<ArrayBuffer>;
  pages: number;
  notes: string[];
  name: string;
}

const failure = (caught: unknown) =>
  caught instanceof WorkerJobError && caught.expected ? caught.message : MESSAGES.failed;

export default function ToolUi() {
  const [file, setFile] = useState<File | null>(null);
  const [sheets, setSheets] = useState<SheetName[]>([]);
  const [chosen, setChosen] = useState<ReadonlySet<number>>(new Set());
  const [options, setOptions] = useState<Input>({
    fit: "width",
    paper: "auto",
    orientation: "auto",
    gridLines: false,
    region: "other",
  });
  const [progress, setProgress] = useState<{ value: number; stage: string } | null>(null);
  const [error, setError] = useState("");
  const [result, setResult] = useState<Result | null>(null);
  const job = useRef<AbortController | null>(null);

  // The language is known only in the browser, so the page is the same for every visitor until then.
  useEffect(() => setOptions((all) => ({ ...all, region: regionOf(navigator.language) })), []);

  const set = (more: Partial<Input>) => {
    setResult(null);
    setOptions((all) => ({ ...all, ...more }));
  };

  const choose = async (files: File[]) => {
    const next = files[0];
    if (!next) return;
    job.current?.abort();
    const controller = new AbortController();
    job.current = controller;
    setResult(null);
    setError("");
    setProgress(null);
    setFile(null);
    setSheets([]);
    const problem = checkFile(next);
    if (problem) return setError(`${next.name}: ${problem}`);
    try {
      const opened = await client.run({ kind: "open", file: next }, { signal: controller.signal });
      if (opened.kind !== "open") return;
      setFile(next);
      setSheets(opened.sheets);
      setChosen(new Set(opened.sheets.flatMap((sheet, index) => (sheet.hidden ? [] : [index]))));
    } catch (caught) {
      if (!controller.signal.aborted) setError(`${next.name}: ${failure(caught)}`);
    }
  };

  const convert = async () => {
    if (!file) return;
    if (chosen.size === 0) return setError(MESSAGES.noSheets);
    const controller = new AbortController();
    job.current = controller;
    setResult(null);
    setError("");
    setProgress({ value: 0, stage: "Reading the workbook" });
    const now = new Date();
    try {
      const converted = await client.run(
        {
          kind: "convert",
          file,
          sheets: [...chosen].sort((a, b) => a - b),
          options,
          date: now.toLocaleDateString(),
          time: now.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
        },
        {
          signal: controller.signal,
          onProgress: ({ done, total, stage }) =>
            setProgress({ value: Math.round((done / total) * 100), stage: stage ?? "" }),
        },
      );
      if (converted.kind === "convert") setResult({ ...converted, name: outputName(file.name) });
    } catch (caught) {
      if (!controller.signal.aborted) setError(`${file.name}: ${failure(caught)}`);
    } finally {
      if (job.current === controller) setProgress(null);
    }
  };

  const tick = (index: number, on: boolean) => {
    setResult(null);
    const next = new Set(chosen);
    if (on) next.add(index);
    else next.delete(index);
    setChosen(next);
  };

  return (
    <>
      <Dropzone
        id="excel-to-pdf-file"
        accept=".xlsx,.xlsm"
        multiple={false}
        title="Drop an Excel workbook here"
        hint={`or click to choose. One .xlsx or .xlsm file, up to ${formatSize(LIMITS.maxInputBytes)}`}
        onFiles={(files) => void choose(files)}
      />

      {file && (
        <>
          <p className="text-sm text-fg-muted" id="excel-to-pdf-original">
            {file.name}: {sheets.length} {sheets.length === 1 ? "sheet" : "sheets"},{" "}
            {formatSize(file.size)}
          </p>
          {sheets.length > 1 && (
            <fieldset className="grid gap-3 sm:grid-cols-2">
              <legend className="mb-2 text-sm font-semibold">Sheets to print</legend>
              {sheets.map((sheet, index) => (
                <Checkbox
                  key={sheet.name}
                  id={`excel-to-pdf-sheet-${index + 1}`}
                  label={sheet.hidden ? `${sheet.name} (hidden)` : sheet.name}
                  checked={chosen.has(index)}
                  onChange={(event) => tick(index, event.target.checked)}
                />
              ))}
            </fieldset>
          )}
          <div className="grid items-start gap-4 sm:grid-cols-2">
            <Select
              id="excel-to-pdf-fit"
              label="Size"
              value={options.fit}
              onChange={(event) => set({ fit: event.target.value as Fit })}
            >
              <option value="width">All columns on one page width</option>
              <option value="file">As the workbook is set to print</option>
              <option value="actual">Actual size</option>
            </Select>
            <Select
              id="excel-to-pdf-orientation"
              label="Direction"
              value={options.orientation}
              onChange={(event) => set({ orientation: event.target.value as Orientation })}
            >
              <option value="auto">Automatic</option>
              <option value="portrait">Portrait</option>
              <option value="landscape">Landscape</option>
            </Select>
            <Select
              id="excel-to-pdf-paper"
              label="Paper"
              value={options.paper}
              onChange={(event) => set({ paper: event.target.value as PaperName })}
            >
              <option value="auto">From the workbook</option>
              <option value="a4">A4</option>
              <option value="a3">A3</option>
              <option value="letter">US Letter</option>
              <option value="legal">US Legal</option>
            </Select>
            <Select
              id="excel-to-pdf-region"
              label="Dates and digits"
              hint="For formats Excel leaves to your computer"
              value={options.region}
              onChange={(event) => set({ region: event.target.value as Input["region"] })}
            >
              <option value="us">United States: 12/31/2026</option>
              <option value="in">India: 31/12/2026, 12,34,567</option>
              <option value="other">Elsewhere: 31/12/2026</option>
            </Select>
          </div>
          <Checkbox
            id="excel-to-pdf-grid"
            label="Draw the grey lines between cells"
            checked={options.gridLines}
            onChange={(event) => set({ gridLines: event.target.checked })}
          />
          <div className="ni-workspace__actions">
            <Button variant="primary" loading={progress !== null} onClick={() => void convert()}>
              Convert to PDF
            </Button>
            {progress && (
              <Button
                variant="ghost"
                onClick={() => {
                  job.current?.abort();
                  setProgress(null);
                }}
              >
                Cancel
              </Button>
            )}
          </div>
        </>
      )}

      {progress && <Progress value={progress.value} label={progress.stage || "Working"} />}
      {error && (
        <p className="text-sm text-danger-text" role="alert">
          {error}
        </p>
      )}

      {result && (
        <>
          {result.notes.length > 0 && (
            <Alert tone="warning" title="What the PDF does not show">
              <ul className="grid list-disc gap-1 pl-5" id="excel-to-pdf-notes">
                {result.notes.map((note) => (
                  <li key={note}>{note}</li>
                ))}
              </ul>
            </Alert>
          )}
          <p className="text-sm" id="excel-to-pdf-summary">
            {result.pages.toLocaleString("en")} {result.pages === 1 ? "page" : "pages"}:{" "}
            {result.name}, {formatSize(result.bytes.length)}.
          </p>
          <div className="ni-workspace__actions">
            <Button
              id="excel-to-pdf-download"
              variant="primary"
              onClick={() =>
                saveFile(new Blob([result.bytes], { type: "application/pdf" }), result.name, {
                  type: "application/pdf",
                  extension: "pdf",
                })
              }
            >
              Download PDF
            </Button>
          </div>
        </>
      )}
    </>
  );
}
