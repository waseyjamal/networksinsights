import {
  Alert,
  Button,
  createWorkerClient,
  Dropzone,
  Progress,
  saveFile,
  WorkerJobError,
} from "@ui";
import { useState } from "react";
import {
  type Converted,
  checkFile,
  formatSize,
  type Job,
  LIMITS,
  MESSAGES,
  outputName,
  titleOf,
} from "./logic";

// The workspace of Word to PDF Converter. Convert to PDF starts worker.ts, which checks the .docx
// package, reads the document, loads the Noto fonts this site serves and draws the PDF with
// pdf-lib (ADR 0057, ADR 0087). Nothing leaves the device.

const client = createWorkerClient<Job, Converted>(
  () => new Worker(new URL("./worker.ts", import.meta.url), { type: "module" }),
);

interface Result extends Converted {
  name: string;
}

const failure = (caught: unknown) =>
  caught instanceof WorkerJobError && caught.expected ? caught.message : MESSAGES.failed;

export default function ToolUi() {
  const [file, setFile] = useState<File | null>(null);
  const [fileError, setFileError] = useState("");
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const [stage, setStage] = useState("");
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState("");

  const choose = (files: File[]) => {
    const chosen = files[0];
    if (!chosen) return;
    setResult(null);
    setError("");
    const problem = checkFile(chosen);
    if (problem) {
      setFile(null);
      setFileError(`${chosen.name}: ${problem}`);
      return;
    }
    setFileError("");
    setFile(chosen);
  };

  const convert = async () => {
    if (!file) return;
    setResult(null);
    setError("");
    setBusy(true);
    setProgress(0);
    setStage("");
    try {
      const converted = await client.run(
        { file, title: titleOf(file.name) },
        {
          onProgress: ({ done, total, stage: now }) => {
            setProgress(Math.round((done / total) * 100));
            setStage(now ?? "");
          },
        },
      );
      setResult({ ...converted, name: outputName(file.name) });
    } catch (caught) {
      setError(`${file.name}: ${failure(caught)}`);
    } finally {
      setBusy(false);
    }
  };

  const download = () => {
    if (!result) return;
    saveFile(new Blob([result.bytes], { type: "application/pdf" }), result.name, {
      type: "application/pdf",
      extension: "pdf",
    });
  };

  return (
    <>
      <Dropzone
        id="word-to-pdf-file"
        accept=".docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
        multiple={false}
        title="Drop a Word document here"
        hint={`or click to choose. One .docx file, up to ${formatSize(LIMITS.maxInputBytes)}`}
        onFiles={choose}
      />
      {fileError && (
        <Alert tone="warning" title="This file was not opened">
          {fileError}
        </Alert>
      )}

      {file && (
        <>
          <p className="text-sm text-fg-muted" id="word-to-pdf-original">
            {file.name}: {formatSize(file.size)}
          </p>
          <div className="ni-workspace__actions">
            <Button variant="primary" loading={busy} onClick={() => void convert()}>
              Convert to PDF
            </Button>
          </div>
        </>
      )}

      {busy && <Progress value={progress} label={stage || "Reading the document"} />}
      {error && (
        <p className="text-sm text-danger-text" role="alert">
          {error}
        </p>
      )}

      {result && (
        <>
          {result.notes.length > 0 && (
            <Alert tone="warning" title="Some parts could not be shown">
              <ul className="grid list-disc gap-1 pl-5" id="word-to-pdf-notes">
                {result.notes.map((note) => (
                  <li key={note}>{note}</li>
                ))}
              </ul>
            </Alert>
          )}
          <p className="text-sm" id="word-to-pdf-summary">
            {result.pages.toLocaleString("en")} {result.pages === 1 ? "page" : "pages"}:{" "}
            {result.name}, {formatSize(result.bytes.length)}.
          </p>
          <div className="ni-workspace__actions">
            <Button id="word-to-pdf-download" variant="primary" onClick={download}>
              Download PDF
            </Button>
          </div>
        </>
      )}
    </>
  );
}
