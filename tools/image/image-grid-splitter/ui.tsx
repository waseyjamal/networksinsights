import { smallerNote } from "@networksinsights/tool-sdk/picture-facts";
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
import { useEffect, useRef, useState } from "react";
import {
  checkFile,
  checkGrid,
  cuts,
  defaultFormat,
  FORMATS,
  formatSize,
  type Job,
  type JobResult,
  LIMITS,
  MESSAGES,
  type Order,
  OUTPUT_FORMATS,
  type OutputFormat,
  PRESETS,
  zipName,
} from "./logic";

// The workspace of Image Grid Splitter: one picture in, the grid drawn over it, and the pieces out
// as separate files and as one ZIP. worker.ts cuts and packs them; it starts with the first split,
// so its code loads only then (ADR 0051). Nothing is uploaded.

const client = createWorkerClient<Job, JobResult>(
  () => new Worker(new URL("./worker.ts", import.meta.url), { type: "module" }),
);

const ACCEPT = "image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp";

interface Picture {
  file: File;
  url: string;
  width: number;
  height: number;
  /** What to say when the browser opened the photo smaller than its file (ADR 0103). */
  note: string | null;
}

interface Output {
  pieces: Array<JobResult["pieces"][number] & { url: string }>;
  zip: Blob;
  zipName: string;
}

/** The formats this browser's canvas encoder writes, from a 1 by 1 image. */
function writableFormats(): OutputFormat[] {
  const canvas = document.createElement("canvas");
  canvas.width = 1;
  canvas.height = 1;
  return FORMATS.filter((format) => {
    const { mime } = OUTPUT_FORMATS[format];
    return canvas.toDataURL(mime).startsWith(`data:${mime}`);
  });
}

function revoke(output: Output | null) {
  for (const piece of output?.pieces ?? []) URL.revokeObjectURL(piece.url);
}

export default function ToolUi() {
  const [picture, setPicture] = useState<Picture | null>(null);
  const [fileError, setFileError] = useState("");
  const [rows, setRows] = useState("3");
  const [columns, setColumns] = useState("3");
  const [formats, setFormats] = useState<OutputFormat[]>(["png", "jpg"]);
  const [format, setFormat] = useState<OutputFormat>("png");
  const [order, setOrder] = useState<Order>("reading");
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<{ value: number; stage: string } | null>(null);
  const [error, setError] = useState("");
  const [output, setOutput] = useState<Output | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const job = useRef<AbortController | null>(null);
  const outputRef = useRef(output);
  outputRef.current = output;
  const pictureRef = useRef(picture);
  pictureRef.current = picture;

  useEffect(() => setFormats(writableFormats()), []);
  useEffect(
    () => () => {
      revoke(outputRef.current);
      if (pictureRef.current) URL.revokeObjectURL(pictureRef.current.url);
    },
    [],
  );

  const rowCount = Number(rows);
  const columnCount = Number(columns);
  const gridError = checkGrid(rowCount, columnCount);
  const tooSmall =
    picture && !gridError && (picture.width < columnCount || picture.height < rowCount);

  /** Any change of picture or settings makes the pieces out of date. */
  const clearOutput = () => {
    job.current?.abort();
    revoke(outputRef.current);
    setOutput(null);
    setError("");
  };

  const choose = (files: File[]) => {
    const [file] = files;
    if (!file) return;
    clearOutput();
    const problem = checkFile(file);
    setFileError(problem ?? "");
    if (problem) return;
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.onload = async () => {
      if (image.naturalWidth * image.naturalHeight > LIMITS.maxPixels) {
        URL.revokeObjectURL(url);
        setFileError(MESSAGES.tooManyPixels);
        return;
      }
      const size = { width: image.naturalWidth, height: image.naturalHeight };
      const note = await smallerNote(file, size);
      if (pictureRef.current) URL.revokeObjectURL(pictureRef.current.url);
      setPicture({ file, url, ...size, note });
      setFormat(defaultFormat(file.type, formats));
    };
    image.onerror = () => {
      URL.revokeObjectURL(url);
      setFileError(MESSAGES.unreadable);
    };
    image.src = url;
  };

  const split = async () => {
    if (!picture || gridError || tooSmall) return;
    clearOutput();
    const controller = new AbortController();
    job.current = controller;
    setBusy(true);
    setProgress({ value: 0, stage: "Starting" });
    try {
      const result = await client.run(
        {
          file: picture.file,
          name: picture.file.name,
          rows: rowCount,
          columns: columnCount,
          format,
          order,
        },
        {
          signal: controller.signal,
          onProgress: ({ done, total, stage }) =>
            setProgress({ value: Math.round((done / total) * 100), stage: stage ?? "" }),
        },
      );
      setOutput({
        pieces: result.pieces.map((piece) => ({ ...piece, url: URL.createObjectURL(piece.blob) })),
        zip: result.zip,
        zipName: zipName(picture.file.name, rowCount, columnCount),
      });
      setAnnouncement(`${result.pieces.length} pieces ready.`);
    } catch (caught) {
      if (controller.signal.aborted) {
        setAnnouncement("Splitting cancelled.");
      } else {
        setError(
          caught instanceof WorkerJobError && caught.expected ? caught.message : MESSAGES.failed,
        );
      }
    } finally {
      if (job.current === controller) job.current = null;
      setBusy(false);
      setProgress(null);
    }
  };

  const xs = picture && !gridError ? cuts(100, columnCount) : [];
  const ys = picture && !gridError ? cuts(100, rowCount) : [];

  return (
    <>
      <Dropzone
        id="image-grid-splitter-file"
        accept={ACCEPT}
        title="Choose a picture"
        hint={`JPG, PNG or WebP, up to ${LIMITS.maxInputBytes / 1_000_000} MB`}
        disabled={busy}
        onFiles={choose}
      />
      {fileError && (
        <p className="text-sm text-danger-text" role="alert" id="image-grid-splitter-file-error">
          {fileError}
        </p>
      )}
      {picture && (
        <>
          <p className="text-sm text-fg-muted" id="image-grid-splitter-source">
            {picture.file.name}: {picture.width.toLocaleString("en-US")} ×{" "}
            {picture.height.toLocaleString("en-US")} pixels, {formatSize(picture.file.size)}
          </p>
          {picture.note && (
            <Alert tone="info" title="Smaller than your photo">
              {picture.note}
            </Alert>
          )}
          <fieldset className="flex flex-wrap gap-2">
            <legend className="sr-only">Common grids</legend>
            {PRESETS.map((preset) => (
              <Button
                key={preset.label}
                size="sm"
                variant="secondary"
                disabled={busy}
                aria-pressed={rowCount === preset.rows && columnCount === preset.columns}
                onClick={() => {
                  clearOutput();
                  setRows(String(preset.rows));
                  setColumns(String(preset.columns));
                }}
              >
                {preset.label}
              </Button>
            ))}
          </fieldset>
          <div className="grid items-start gap-4 sm:grid-cols-4">
            <Input
              id="image-grid-splitter-rows"
              label="Rows"
              type="number"
              min={1}
              max={LIMITS.maxSide}
              step={1}
              value={rows}
              disabled={busy}
              onChange={(event) => {
                clearOutput();
                setRows(event.target.value);
              }}
            />
            <Input
              id="image-grid-splitter-columns"
              label="Columns"
              type="number"
              min={1}
              max={LIMITS.maxSide}
              step={1}
              value={columns}
              disabled={busy}
              onChange={(event) => {
                clearOutput();
                setColumns(event.target.value);
              }}
            />
            <Select
              id="image-grid-splitter-format"
              label="Save as"
              value={format}
              disabled={busy}
              onChange={(event) => {
                clearOutput();
                setFormat(event.target.value as OutputFormat);
              }}
            >
              {formats.map((entry) => (
                <option key={entry} value={entry}>
                  {OUTPUT_FORMATS[entry].label}
                </option>
              ))}
            </Select>
            <Select
              id="image-grid-splitter-order"
              label="Number the pieces"
              value={order}
              disabled={busy}
              onChange={(event) => {
                clearOutput();
                setOrder(event.target.value as Order);
              }}
            >
              <option value="reading">1 is top left</option>
              <option value="posting">In posting order</option>
            </Select>
          </div>
          {order === "posting" && (
            <p className="text-sm text-fg-muted">
              Piece 1 is the bottom right. Post them from 1 up: a profile shows the newest post
              first, so the last one, the top left, lands in the top-left corner.
            </p>
          )}
          {(gridError || tooSmall) && (
            <p className="text-sm text-danger-text" role="alert">
              {gridError ?? MESSAGES.tooSmall}
            </p>
          )}
          <div className="relative max-w-xl overflow-hidden rounded-md border border-border">
            <img
              src={picture.url}
              alt={`The chosen picture, ${picture.width} by ${picture.height} pixels`}
              className="block h-auto w-full"
              id="image-grid-splitter-preview"
            />
            {xs.slice(1, -1).map((at) => (
              <span
                key={`x${at}`}
                aria-hidden="true"
                className="absolute inset-y-0 w-0.5 -translate-x-1/2 bg-brand"
                style={{ left: `${at}%` }}
              />
            ))}
            {ys.slice(1, -1).map((at) => (
              <span
                key={`y${at}`}
                aria-hidden="true"
                className="absolute inset-x-0 h-0.5 -translate-y-1/2 bg-brand"
                style={{ top: `${at}%` }}
              />
            ))}
          </div>
          <div className="ni-workspace__actions">
            <Button
              variant="primary"
              loading={busy}
              disabled={busy || Boolean(gridError) || Boolean(tooSmall)}
              onClick={split}
            >
              Split into {gridError ? "pieces" : `${rowCount * columnCount} pieces`}
            </Button>
            {busy && (
              <Button variant="secondary" onClick={() => job.current?.abort()}>
                Cancel
              </Button>
            )}
          </div>
          {progress && <Progress label={progress.stage} value={progress.value} />}
          {error && <Alert tone="danger">{error}</Alert>}
        </>
      )}
      {output && (
        <>
          <div className="ni-workspace__actions">
            <Button
              variant="primary"
              onClick={() => saveFile(output.zip, output.zipName, { type: "application/zip" })}
            >
              Download all as ZIP ({formatSize(output.zip.size)})
            </Button>
          </div>
          <FileResultList label="Pieces">
            {output.pieces.map((piece) => (
              <FileResult
                key={piece.name}
                name={piece.name}
                meta={`Row ${piece.row}, column ${piece.column}: ${piece.width} × ${piece.height} px, ${formatSize(piece.blob.size)}`}
                state="done"
                previewSrc={piece.url}
                previewAlt={`Piece in row ${piece.row}, column ${piece.column}`}
                actions={
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => saveFile(piece.blob, piece.name)}
                  >
                    Download<span className="sr-only"> {piece.name}</span>
                  </Button>
                }
              />
            ))}
          </FileResultList>
        </>
      )}
      <p className="sr-only" aria-live="polite">
        {announcement}
      </p>
    </>
  );
}
