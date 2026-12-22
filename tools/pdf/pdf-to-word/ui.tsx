import {
  Alert,
  Button,
  Checkbox,
  createWorkerClient,
  Dropzone,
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
  outputName,
  type PreviewBlock,
  pagesForRun,
  type Stats,
  titleOf,
  type Which,
} from "./logic";

// The workspace of PDF to Word. Choosing a PDF starts worker.ts, which counts its pages with
// PDF.js; Convert to Word reads the chosen pages there, rebuilds their paragraphs and pictures and
// sends back the .docx. PDF.js loads only with the worker, after the visitor chooses a PDF
// (ADR 0057). Nothing leaves the device.

const client = createWorkerClient<Job, JobResult>(
  () => new Worker(new URL("./worker.ts", import.meta.url), { type: "module" }),
);

const DOCX_TYPE = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

interface Source {
  file: File;
  pages: number;
}

interface Converted {
  bytes: Uint8Array<ArrayBuffer>;
  stats: Stats;
  preview: PreviewBlock[];
  name: string;
}

const failure = (caught: unknown, fallback: string) =>
  caught instanceof WorkerJobError && caught.expected ? caught.message : fallback;

const plural = (count: number, one: string, many: string) =>
  `${count.toLocaleString("en")} ${count === 1 ? one : many}`;

export default function ToolUi() {
  const [source, setSource] = useState<Source | null>(null);
  const [fileError, setFileError] = useState("");
  const [opening, setOpening] = useState(false);
  const [which, setWhich] = useState<Which>("all");
  const [chosen, setChosen] = useState("");
  const [pageBreaks, setPageBreaks] = useState(true);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const [stage, setStage] = useState("");
  const [result, setResult] = useState<Converted | null>(null);
  const [error, setError] = useState("");

  const open = async (files: File[]) => {
    const file = files[0];
    if (!file) return;
    setResult(null);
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
      const counted = await client.run({ kind: "count", file });
      if (counted.kind === "count") setSource({ file, pages: counted.pages });
    } catch (caught) {
      setSource(null);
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
    setBusy(true);
    setProgress(0);
    setStage("");
    try {
      const converted = await client.run(
        {
          kind: "convert",
          file: source.file,
          pages: run.pages,
          pageBreaks,
          title: titleOf(source.file.name),
        },
        {
          onProgress: ({ done, total, stage: now }) => {
            setProgress(Math.round((done / total) * 100));
            setStage(now ?? "");
          },
        },
      );
      if (converted.kind === "convert") {
        setResult({
          bytes: converted.bytes,
          stats: converted.stats,
          preview: converted.preview,
          name: outputName(source.file.name),
        });
      }
    } catch (caught) {
      setError(failure(caught, MESSAGES.failed));
    } finally {
      setBusy(false);
    }
  };

  const download = () => {
    if (!result) return;
    saveFile(new Blob([result.bytes], { type: DOCX_TYPE }), result.name, {
      type: DOCX_TYPE,
      extension: "docx",
    });
  };

  return (
    <>
      <Dropzone
        id="pdf-to-word-file"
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
          <p className="text-sm text-fg-muted" id="pdf-to-word-original">
            {source.file.name}: {plural(source.pages, "page", "pages")},{" "}
            {formatSize(source.file.size)}
          </p>
          <div className="grid items-start gap-4 sm:grid-cols-2">
            <Select
              id="pdf-to-word-which"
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
                id="pdf-to-word-pages"
                label="Pages to convert"
                hint="For example 1, 3-4, or 7- for page 7 to the end"
                value={chosen}
                onChange={(event) => setChosen(event.target.value)}
              />
            )}
          </div>
          <Checkbox
            id="pdf-to-word-breaks"
            label="Start each PDF page on a new page in Word"
            checked={pageBreaks}
            onChange={(event) => setPageBreaks(event.target.checked)}
          />
          <div className="ni-workspace__actions">
            <Button variant="primary" loading={busy} onClick={() => void convert()}>
              Convert to Word
            </Button>
          </div>
        </>
      )}

      {busy && <Progress value={progress} label={stage || "Reading the pages"} />}
      {error && (
        <p className="text-sm text-danger-text" role="alert">
          {error}
        </p>
      )}

      {result && (
        <>
          {result.stats.scannedPages > 0 && (
            <Alert tone="warning" title="Pictures of text, not text">
              {MESSAGES.scanned(result.stats.scannedPages, result.stats.pages)}{" "}
              <a href="/ocr/">Open the OCR tool</a>.
            </Alert>
          )}
          <p className="text-sm" id="pdf-to-word-summary">
            {plural(result.stats.pages, "page", "pages")} converted:{" "}
            {plural(result.stats.paragraphs, "paragraph", "paragraphs")},{" "}
            {plural(result.stats.headings, "heading", "headings")} and{" "}
            {plural(result.stats.pictures, "picture", "pictures")}. {result.name},{" "}
            {formatSize(result.bytes.length)}.
          </p>
          <div className="ni-workspace__actions">
            <Button id="pdf-to-word-download" variant="primary" onClick={download}>
              Download Word file (.docx)
            </Button>
          </div>
          {result.preview.length > 0 && (
            <section aria-labelledby="pdf-to-word-preview-title" className="grid gap-2">
              <h3 id="pdf-to-word-preview-title" className="text-sm font-medium">
                The start of the document
              </h3>
              <div
                id="pdf-to-word-preview"
                className="grid max-h-96 gap-2 overflow-auto rounded-md border border-border-strong bg-surface-raised p-4 text-sm"
              >
                {result.preview.map((block, index) =>
                  block.kind === "picture" ? (
                    // biome-ignore lint/suspicious/noArrayIndexKey: blocks have no identity but their place
                    <p key={index} className="text-fg-muted">
                      [Picture]
                    </p>
                  ) : (
                    <p
                      // biome-ignore lint/suspicious/noArrayIndexKey: blocks have no identity but their place
                      key={index}
                      className={
                        block.kind === "heading"
                          ? block.level === 1
                            ? "text-lg font-semibold"
                            : "font-semibold"
                          : undefined
                      }
                    >
                      {block.text.length > 400 ? `${block.text.slice(0, 399)}…` : block.text}
                    </p>
                  ),
                )}
              </div>
            </section>
          )}
        </>
      )}
    </>
  );
}
