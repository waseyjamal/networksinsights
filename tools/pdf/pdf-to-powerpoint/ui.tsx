import {
  Alert,
  Button,
  createWorkerClient,
  Dropzone,
  FileResult,
  FileResultList,
  Input,
  Progress,
  Select,
  saveFile,
  WorkerJobError,
} from "@ui";
import { useState } from "react";
import {
  checkFile,
  formatSize,
  type Job,
  type JobResult,
  LIMITS,
  MESSAGES,
  type Mode,
  outputName,
  pagesForRun,
  type Stats,
  titleOf,
  type Which,
} from "./logic";

// The workspace of PDF to PowerPoint. Choosing a PDF starts worker.ts, which counts its pages; Make the
// slides draws and reads them there and sends back the .pptx (ADR 0094).

const ID = "pdf-to-powerpoint";
const PPTX_TYPE = "application/vnd.openxmlformats-officedocument.presentationml.presentation";

const client = createWorkerClient<Job, JobResult>(
  () => new Worker(new URL("./worker.ts", import.meta.url), { type: "module" }),
);

const failure = (caught: unknown, fallback: string) =>
  caught instanceof WorkerJobError && caught.expected ? caught.message : fallback;
const plural = (count: number, one: string, many: string) =>
  `${count.toLocaleString("en")} ${count === 1 ? one : many}`;

export default function ToolUi() {
  const [source, setSource] = useState<{ file: File; pages: number } | null>(null);
  const [fileError, setFileError] = useState("");
  const [opening, setOpening] = useState(false);
  const [mode, setMode] = useState<Mode>("editable");
  const [which, setWhich] = useState<Which>("all");
  const [chosen, setChosen] = useState("");
  const [progress, setProgress] = useState<{ value: number; label: string } | null>(null);
  const [error, setError] = useState("");
  const [result, setResult] = useState<{
    blob: Blob;
    name: string;
    stats: Stats;
    mode: Mode;
  } | null>(null);

  const open = async (file: File) => {
    setResult(null);
    setError("");
    setSource(null);
    const refused = checkFile(file);
    if (refused) {
      setFileError(`${file.name}: ${refused}`);
      return;
    }
    setFileError("");
    setOpening(true);
    try {
      const counted = await client.run({ kind: "count", file });
      if (counted.kind === "count") setSource({ file, pages: counted.pages });
    } catch (caught) {
      setFileError(`${file.name}: ${failure(caught, MESSAGES.unreadable)}`);
    } finally {
      setOpening(false);
    }
  };

  const convert = async () => {
    if (!source) return;
    setResult(null);
    const run = pagesForRun(which, chosen, source.pages);
    if (!run.ok) {
      setError(run.error);
      return;
    }
    setError("");
    setProgress({ value: 0, label: "Reading the pages" });
    try {
      const { file } = source;
      const made = await client.run(
        { kind: "convert", file, pages: run.pages, mode, title: titleOf(file.name) },
        {
          onProgress: ({ done, total, stage }) =>
            setProgress({ value: (done / total) * 100, label: stage ?? "Reading the pages" }),
        },
      );
      if (made.kind !== "convert") return;
      setResult({
        blob: new Blob([made.bytes], { type: PPTX_TYPE }),
        name: outputName(file.name),
        stats: made.stats,
        mode,
      });
    } catch (caught) {
      setError(failure(caught, MESSAGES.failed));
    } finally {
      setProgress(null);
    }
  };

  return (
    <>
      <Dropzone
        id={`${ID}-file`}
        accept="application/pdf,.pdf"
        multiple={false}
        title="Drop a PDF here"
        hint={`or click to choose. One PDF, up to ${formatSize(LIMITS.maxInputBytes)}`}
        onFiles={(files) => files[0] && void open(files[0])}
      />
      {opening && <p className="text-sm text-fg-muted">Opening the PDF…</p>}
      {fileError && (
        <Alert tone="warning" title="This file was not opened">
          {fileError}
        </Alert>
      )}

      {source && (
        <>
          <p className="text-sm text-fg-muted" id={`${ID}-original`}>
            {source.file.name}: {plural(source.pages, "page", "pages")},{" "}
            {formatSize(source.file.size)}
          </p>
          <div className="grid items-start gap-4 sm:grid-cols-2">
            <Select
              id={`${ID}-mode`}
              label="Slides"
              hint={
                mode === "editable"
                  ? "Shapes, charts and photos stay together in one picture behind the text"
                  : "Looks exactly like the PDF; nothing on the slides can be edited"
              }
              value={mode}
              onChange={(event) => {
                setMode(event.target.value as Mode);
                setResult(null);
              }}
            >
              <option value="editable">Text I can edit, over a picture</option>
              <option value="pictures">Pictures only</option>
            </Select>
            <Select
              id={`${ID}-which`}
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
                id={`${ID}-pages`}
                label="Pages to convert"
                hint="For example 1, 3-4, or 7- for page 7 to the end"
                value={chosen}
                onChange={(event) => setChosen(event.target.value)}
              />
            )}
          </div>
          <div className="ni-workspace__actions">
            <Button variant="primary" loading={progress !== null} onClick={() => void convert()}>
              Make the slides
            </Button>
          </div>
        </>
      )}
      {progress && <Progress value={progress.value} label={progress.label} />}
      {error && (
        <p className="text-sm text-danger-text" role="alert">
          {error}
        </p>
      )}

      {result && (
        <>
          {result.mode === "editable" && result.stats.pictureOnly > 0 && (
            <Alert tone="info" id={`${ID}-scans`}>
              {MESSAGES.pictureOnly(result.stats.pictureOnly, result.stats.slides)}
            </Alert>
          )}
          {result.stats.unsure > 0 && (
            <Alert tone="info" id={`${ID}-unsure`}>
              {MESSAGES.unsure(result.stats.unsure)}
            </Alert>
          )}
          <FileResultList label="Presentation">
            <FileResult
              name={result.name}
              meta={[
                plural(result.stats.slides, "slide", "slides"),
                ...(result.mode === "editable"
                  ? [plural(result.stats.boxes, "text box", "text boxes")]
                  : []),
                formatSize(result.blob.size),
              ].join(", ")}
              state="done"
              actions={
                <Button
                  size="sm"
                  aria-label={`Download ${result.name}`}
                  onClick={() =>
                    saveFile(result.blob, result.name, { type: PPTX_TYPE, extension: "pptx" })
                  }
                >
                  Download
                </Button>
              }
            />
          </FileResultList>
        </>
      )}
    </>
  );
}
