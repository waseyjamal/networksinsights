import {
  Alert,
  Button,
  createWorkerClient,
  DataTable,
  Dropzone,
  FileResult,
  FileResultList,
  Progress,
  saveFile,
  WorkerJobError,
} from "@ui";
import { useState } from "react";
import {
  checkFile,
  type Flattened,
  type Form,
  filledCount,
  formatSize,
  type Job,
  type JobResult,
  KIND_LABELS,
  LIMITS,
  MESSAGES,
  outputName,
  plural,
  valueText,
} from "./logic";

// The workspace of Flatten PDF Form. Choosing a PDF starts worker.ts, which reads its form and
// lists the fields with their values; Flatten turns them into page content and removes the form.
// pdf-lib loads only with the worker (ADR 0057).

const client = createWorkerClient<Job, JobResult>(
  () => new Worker(new URL("./worker.ts", import.meta.url), { type: "module" }),
);

interface Source {
  file: File;
  form: Form;
}

interface Output {
  blob: Blob;
  name: string;
  result: Flattened;
}

const failure = (caught: unknown, fallback: string) =>
  caught instanceof WorkerJobError && caught.expected ? caught.message : fallback;

export default function ToolUi() {
  const [source, setSource] = useState<Source | null>(null);
  const [fileError, setFileError] = useState("");
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const [output, setOutput] = useState<Output | null>(null);
  const [error, setError] = useState("");

  const open = async (files: File[]) => {
    const file = files[0];
    if (!file) return;
    setOutput(null);
    setError("");
    setSource(null);
    const problem = checkFile(file);
    if (problem) {
      setFileError(`${file.name}: ${problem}`);
      return;
    }
    setBusy(true);
    try {
      const result = await client.run({ kind: "open", file });
      if (result.kind === "open") setSource({ file, form: result.form });
      setFileError("");
    } catch (caught) {
      setFileError(`${file.name}: ${failure(caught, MESSAGES.unreadable)}`);
    } finally {
      setBusy(false);
    }
  };

  const flatten = async () => {
    if (!source) return;
    setOutput(null);
    setError("");
    setProgress(0);
    setBusy(true);
    try {
      const result = await client.run(
        { kind: "flatten", file: source.file },
        {
          onProgress: ({ done, total }) =>
            setProgress(total ? Math.round((done / total) * 100) : 0),
        },
      );
      if (result.kind === "flatten") {
        if (result.result.fieldsLeft > 0) throw new Error(MESSAGES.failed);
        setOutput({ blob: result.blob, name: outputName(source.file.name), result: result.result });
      }
    } catch (caught) {
      setError(failure(caught, MESSAGES.failed));
    } finally {
      setBusy(false);
    }
  };

  const form = source?.form;
  const listed = form ? form.fields.slice(0, LIMITS.listedFields) : [];

  return (
    <>
      <Dropzone
        id="flatten-pdf-form-file"
        accept="application/pdf,.pdf"
        multiple={false}
        title="Drop a PDF form here"
        hint={`or click to choose. One PDF, up to ${formatSize(LIMITS.maxInputBytes)}`}
        onFiles={(files) => void open(files)}
      />
      {fileError && (
        <Alert tone="warning" title="This file was not opened">
          {fileError}
        </Alert>
      )}

      {source && form && (
        <>
          <p className="text-sm text-fg-muted" id="flatten-pdf-form-summary">
            {`${source.file.name}: ${plural(form.pages, "page", "pages")}, ${plural(form.fields.length, "form field", "form fields")}, ${String(filledCount(form.fields))} filled in.`}
          </p>
          {form.signed && (
            <Alert tone="warning" title="This PDF is digitally signed" id="flatten-pdf-form-signed">
              The flattened copy shows the signature as it looks on the page, but it is no longer a
              digital signature that a reader can check. Keep the signed original.
            </Alert>
          )}
          {form.hasXfa && (
            <Alert tone="info" title="This PDF also holds an XFA form" id="flatten-pdf-form-xfa">
              Some readers show an XFA form instead of the standard one. It is removed, so every
              reader shows the flattened fields.
            </Alert>
          )}
          <DataTable
            id="flatten-pdf-form-fields"
            label="Form fields and their values"
            columns={["Field", "Type", "Value"]}
            align={["start", "start", "start"]}
            rows={listed.map((field) => [field.name, KIND_LABELS[field.kind], valueText(field)])}
          />
          {form.fields.length > listed.length && (
            <p className="text-sm text-fg-muted">
              {`The first ${String(listed.length)} fields are listed; all ${String(form.fields.length)} are flattened.`}
            </p>
          )}
          <div className="ni-workspace__actions">
            <Button variant="primary" loading={busy} onClick={() => void flatten()}>
              Flatten form
            </Button>
          </div>
        </>
      )}

      {busy && source && <Progress value={progress} label="Flattening the form" />}
      {error && (
        <p className="text-sm text-danger-text" role="alert">
          {error}
        </p>
      )}

      {output && (
        <>
          <FileResultList label="Flattened PDF">
            <FileResult
              name={output.name}
              meta={`${plural(output.result.fields, "field", "fields")} flattened, no form left, ${formatSize(output.blob.size)}`}
              state="done"
              icon="pdf"
              actions={
                <Button
                  size="sm"
                  aria-label={`Download ${output.name}`}
                  onClick={() => saveFile(output.blob, output.name, { type: "application/pdf" })}
                >
                  Download
                </Button>
              }
            />
          </FileResultList>
          <p className="text-sm" id="flatten-pdf-form-result">
            {[
              output.result.redrawn > 0
                ? `${plural(output.result.redrawn, "field was", "fields were")} drawn anew, because the PDF left drawing them to the reader.`
                : "",
              output.result.xfaRemoved ? "The XFA form was removed." : "",
              output.result.signatureRemoved ? "The digital signature was removed." : "",
            ]
              .filter(Boolean)
              .join(" ")}
          </p>
          {output.result.empty.length > 0 && (
            <Alert tone="danger" title="Some answers are missing" id="flatten-pdf-form-empty">
              {`These fields hold letters the built-in font cannot draw, and the PDF never drew them itself, so they are empty in the flattened file: ${output.result.empty.join(", ")}. Open the form in a PDF reader, save it there so the reader draws the answers, and flatten that copy.`}
            </Alert>
          )}
          {output.result.oldLook.length > 0 && (
            <Alert
              tone="warning"
              title="Some fields keep their old look"
              id="flatten-pdf-form-kept"
            >
              {`These fields hold letters the built-in font cannot draw, so they show as the PDF last drew them: ${output.result.oldLook.join(", ")}. Check them in the flattened file.`}
            </Alert>
          )}
        </>
      )}
    </>
  );
}
