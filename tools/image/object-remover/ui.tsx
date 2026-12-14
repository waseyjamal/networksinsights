import {
  Alert,
  Button,
  createWorkerClient,
  Dropzone,
  Input,
  PageCanvas,
  Progress,
  Select,
  saveFile,
  WorkerJobError,
} from "@ui";
import { useEffect, useRef, useState } from "react";
import {
  BRUSHES,
  type Brush,
  boxFromPixels,
  boxFromStroke,
  checkFile,
  checkMask,
  checkPixels,
  ENGINE,
  formatDimensions,
  formatSize,
  type Job,
  type JobResult,
  LIMITS,
  type Mark,
  MESSAGES,
  maskPixels,
  modelBytes,
  OUTPUT_TYPES,
  type OutputType,
  outputName,
  paintMarks,
  previewSize,
  QUALITY,
  undoSteps,
  workSize,
} from "./logic";

// The workspace of Object Remover. The page decodes the picture upright with createImageBitmap,
// scales it down if a side is over 4,096 pixels, and shows a preview with the marks over it. The
// visitor paints with a brush or drags boxes on PageCanvas, or types a box in pixels. On Remove,
// the page paints the marks at the picture's size and sends the pixels and the mask to worker.ts,
// which runs MI-GAN (ADR 0084) and gives back the picture with only the marked area changed. Each
// removal works on the last result; Undo brings back the picture before it.

const client = createWorkerClient<Job, JobResult>(
  () => new Worker(new URL("./worker.ts", import.meta.url), { type: "module" }),
);

const ACCEPT = "image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp";

interface Picture {
  file: File;
  /** The picture as it is now, at the size it is worked on. */
  canvas: HTMLCanvasElement;
  /** Its own size, when it was scaled down. */
  scaledFrom: { width: number; height: number } | null;
}

type Tool = "brush" | "box";

/**
 * Sends a removal. Right after Cancel, the worker may still be ending the cancelled job; if the
 * worker client has to terminate it, a job sent meanwhile stops too (WorkerStopped), and is sent
 * once more to the new worker.
 */
async function send(job: Job, options: Parameters<typeof client.run>[1]): Promise<JobResult> {
  try {
    return await client.run(job, options);
  } catch (caught) {
    const stopped = caught instanceof WorkerJobError && caught.causeName === "WorkerStopped";
    if (!stopped || options?.signal?.aborted) throw caught;
    return client.run(job, options);
  }
}

const number = (text: string) => (text.trim() === "" ? Number.NaN : Number(text));

function toBlob(canvas: HTMLCanvasElement, type: OutputType): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob(resolve, type, QUALITY));
}

/** The colour marks are shown in: the theme's brand colour. */
function markColour(): string {
  return (
    getComputedStyle(document.documentElement).getPropertyValue("--color-brand").trim() ||
    getComputedStyle(document.body).color
  );
}

/** The preview: the picture at preview size with the marks over it, half see-through. */
async function renderPreview(canvas: HTMLCanvasElement, marks: readonly Mark[]): Promise<string> {
  const size = previewSize(canvas.width, canvas.height);
  const preview = document.createElement("canvas");
  preview.width = size.width;
  preview.height = size.height;
  const context = preview.getContext("2d");
  if (!context) throw new Error("no context");
  context.drawImage(canvas, 0, 0, size.width, size.height);
  if (marks.length > 0) {
    const layer = document.createElement("canvas");
    layer.width = size.width;
    layer.height = size.height;
    const paint = layer.getContext("2d");
    if (!paint) throw new Error("no context");
    const image = new ImageData(size.width, size.height);
    image.data.set(maskPixels(paintMarks(marks, size.width, size.height)));
    paint.putImageData(image, 0, 0);
    paint.globalCompositeOperation = "source-in";
    paint.fillStyle = markColour();
    paint.fillRect(0, 0, size.width, size.height);
    context.globalAlpha = 0.55;
    context.drawImage(layer, 0, 0);
  }
  const blob = await toBlob(preview, "image/png");
  if (!blob) throw new Error("no preview");
  return URL.createObjectURL(blob);
}

export default function ToolUi() {
  const [picture, setPicture] = useState<Picture | null>(null);
  const [fileError, setFileError] = useState("");
  const [marks, setMarks] = useState<Mark[]>([]);
  const [tool, setTool] = useState<Tool>("brush");
  const [brush, setBrush] = useState<Brush>("medium");
  const [box, setBox] = useState({ left: "", top: "", width: "", height: "" });
  const [boxError, setBoxError] = useState("");
  const [previewUrl, setPreviewUrl] = useState("");
  const [history, setHistory] = useState<ImageData[]>([]);
  const [removals, setRemovals] = useState(0);
  const [busy, setBusy] = useState<{ progress: number; stage: string } | null>(null);
  const [error, setError] = useState("");
  const [stopped, setStopped] = useState(false);
  const [format, setFormat] = useState<OutputType>("image/png");
  const [announce, setAnnounce] = useState("");
  const job = useRef<AbortController | null>(null);
  const previewRef = useRef("");

  useEffect(
    () => () => {
      job.current?.abort();
      if (previewRef.current) URL.revokeObjectURL(previewRef.current);
    },
    [],
  );

  const showPreview = async (canvas: HTMLCanvasElement, next: readonly Mark[]) => {
    const url = await renderPreview(canvas, next);
    if (previewRef.current) URL.revokeObjectURL(previewRef.current);
    previewRef.current = url;
    setPreviewUrl(url);
  };

  const changeMarks = (next: Mark[]) => {
    setMarks(next);
    setError("");
    if (picture) void showPreview(picture.canvas, next);
  };

  const open = async (files: File[]) => {
    const [file] = files;
    if (!file || busy) return;
    const problem = checkFile(file);
    if (problem) {
      setFileError(`${file.name}: ${problem}`);
      return;
    }
    let bitmap: ImageBitmap;
    try {
      // "from-image" turns a photo upright by its EXIF orientation, as a viewer shows it.
      bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
    } catch {
      setFileError(`${file.name}: ${MESSAGES.unreadable}`);
      return;
    }
    try {
      const refused = checkPixels(bitmap.width, bitmap.height);
      if (refused) {
        setFileError(`${file.name}: ${refused}`);
        return;
      }
      const size = workSize(bitmap.width, bitmap.height);
      const canvas = document.createElement("canvas");
      canvas.width = size.width;
      canvas.height = size.height;
      const context = canvas.getContext("2d", { willReadFrequently: true });
      if (!context) throw new Error("no context");
      context.imageSmoothingQuality = "high";
      context.drawImage(bitmap, 0, 0, size.width, size.height);
      const scaled = size.width !== bitmap.width || size.height !== bitmap.height;
      await showPreview(canvas, []);
      setFileError("");
      setError("");
      setStopped(false);
      setMarks([]);
      setHistory([]);
      setRemovals(0);
      setBox({ left: "", top: "", width: "", height: "" });
      setBoxError("");
      setPicture({
        file,
        canvas,
        scaledFrom: scaled ? { width: bitmap.width, height: bitmap.height } : null,
      });
    } catch {
      setFileError(`${file.name}: ${MESSAGES.failed}`);
    } finally {
      bitmap.close();
    }
  };

  const addBox = () => {
    if (!picture) return;
    const found = boxFromPixels(
      number(box.left),
      number(box.top),
      number(box.width),
      number(box.height),
      picture.canvas.width,
      picture.canvas.height,
    );
    if (!found) {
      setBoxError(MESSAGES.badBox);
      return;
    }
    setBoxError("");
    changeMarks([...marks, { kind: "box", ...found }]);
  };

  const remove = async () => {
    if (!picture || busy) return;
    const { canvas } = picture;
    const { width, height } = canvas;
    const mask = paintMarks(marks, width, height);
    const problem = checkMask(mask);
    if (problem) {
      setError(problem);
      return;
    }
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context) return;
    const before = context.getImageData(0, 0, width, height);
    const controller = new AbortController();
    job.current = controller;
    setError("");
    setStopped(false);
    setAnnounce("");
    setBusy({ progress: 0, stage: "Starting" });
    try {
      const result = await send(
        { pixels: before.data.slice(), width, height, mask },
        {
          signal: controller.signal,
          onProgress: ({ done, total, stage }) =>
            setBusy({
              progress: total > 0 ? Math.round((done / total) * 100) : 0,
              stage: stage ?? "Working",
            }),
        },
      );
      const after = new ImageData(width, height);
      after.data.set(result.pixels);
      context.putImageData(after, 0, 0);
      setHistory((past) => [...past, before].slice(-undoSteps(width, height)));
      setRemovals((count) => count + 1);
      setMarks([]);
      await showPreview(canvas, []);
      setAnnounce("Done: the marked area was filled.");
    } catch (caught) {
      if (controller.signal.aborted) {
        setStopped(true);
        return;
      }
      setError(
        caught instanceof WorkerJobError && caught.expected ? caught.message : MESSAGES.failed,
      );
    } finally {
      if (job.current === controller) job.current = null;
      setBusy(null);
    }
  };

  const undo = () => {
    const before = history.at(-1);
    if (!picture || !before) return;
    picture.canvas.getContext("2d", { willReadFrequently: true })?.putImageData(before, 0, 0);
    setHistory(history.slice(0, -1));
    setRemovals((count) => Math.max(0, count - 1));
    setAnnounce("The last removal was undone.");
    void showPreview(picture.canvas, marks);
  };

  const download = async () => {
    if (!picture) return;
    const { canvas } = picture;
    let target = canvas;
    if (format === "image/jpeg") {
      // JPG has no transparency: transparent pixels go on white.
      target = document.createElement("canvas");
      target.width = canvas.width;
      target.height = canvas.height;
      const context = target.getContext("2d");
      if (!context) return;
      context.fillStyle = "#ffffff";
      context.fillRect(0, 0, target.width, target.height);
      context.drawImage(canvas, 0, 0);
    }
    const blob = await toBlob(target, format);
    if (!blob) {
      setError(MESSAGES.failed);
      return;
    }
    saveFile(blob, outputName(picture.file.name, format), { type: format });
  };

  const field = (key: keyof typeof box, label: string) => (
    <Input
      id={`object-remover-box-${key}`}
      label={label}
      type="number"
      inputMode="numeric"
      min={key === "width" || key === "height" ? 1 : 0}
      value={box[key]}
      disabled={Boolean(busy)}
      onChange={(event) => setBox({ ...box, [key]: event.target.value })}
    />
  );

  return (
    <>
      <Alert tone="info" title="Best for small things">
        <span id="object-remover-notes">
          The model fills a marked area from what is around it. It works best on small objects, text
          and blemishes in front of sky, grass, walls or other plain backgrounds; a large area or a
          detailed background can come out blurred. The first removal downloads{" "}
          {formatSize(modelBytes() + ENGINE.bytes)}: the model and the engine that runs it. Your
          browser keeps them for the next picture.
        </span>
      </Alert>
      <Dropzone
        id="object-remover-file"
        accept={ACCEPT}
        multiple={false}
        disabled={Boolean(busy)}
        title="Drop a picture here"
        hint={`or click to choose. JPG, PNG or WebP, up to ${formatSize(LIMITS.maxInputBytes)}`}
        onFiles={(files) => void open(files)}
      />
      {fileError && (
        <Alert tone="warning" title="This file was not opened">
          <span id="object-remover-file-error">{fileError}</span>
        </Alert>
      )}

      {picture && (
        <>
          <p className="text-sm text-fg-muted" id="object-remover-source">
            {picture.file.name}: {formatDimensions(picture.canvas.width, picture.canvas.height)},{" "}
            {formatSize(picture.file.size)}
          </p>
          {picture.scaledFrom && (
            <Alert tone="info" title="Scaled down">
              <span id="object-remover-scaled">
                This picture is{" "}
                {formatDimensions(picture.scaledFrom.width, picture.scaledFrom.height)}. It is
                worked on and saved at{" "}
                {formatDimensions(picture.canvas.width, picture.canvas.height)}, so no side is over{" "}
                {LIMITS.maxSide.toLocaleString("en-US")} pixels.
              </span>
            </Alert>
          )}
          <div className="flex flex-wrap items-end gap-4">
            <div className="flex flex-wrap gap-2" role="toolbar" aria-label="Mark with">
              <Button
                size="sm"
                variant={tool === "brush" ? "primary" : "secondary"}
                aria-pressed={tool === "brush"}
                onClick={() => setTool("brush")}
              >
                Brush
              </Button>
              <Button
                size="sm"
                variant={tool === "box" ? "primary" : "secondary"}
                aria-pressed={tool === "box"}
                onClick={() => setTool("box")}
              >
                Box
              </Button>
            </div>
            {tool === "brush" && (
              <Select
                id="object-remover-brush"
                label="Brush size"
                value={brush}
                onChange={(event) => setBrush(event.target.value as Brush)}
              >
                {(Object.keys(BRUSHES) as Brush[]).map((key) => (
                  <option key={key} value={key}>
                    {BRUSHES[key].label}
                  </option>
                ))}
              </Select>
            )}
          </div>
          <PageCanvas
            id="object-remover-picture"
            label="Your picture"
            hint={
              tool === "brush"
                ? "Paint over what you want to remove, a little past its edges."
                : "Drag from one corner of what you want to remove to the other."
            }
            src={previewUrl || undefined}
            aspectRatio={picture.canvas.width / picture.canvas.height}
            mode="draw"
            onStroke={(points) => {
              if (busy) return;
              if (tool === "brush") {
                changeMarks([...marks, { kind: "brush", brush, points }]);
                return;
              }
              const found = boxFromStroke(points);
              if (found) changeMarks([...marks, { kind: "box", ...found }]);
            }}
          />
          <fieldset className="grid gap-3">
            <legend className="text-sm font-semibold">Or add a box by its place in pixels</legend>
            <div className="grid items-start gap-4 sm:grid-cols-4">
              {field("left", "Left")}
              {field("top", "Top")}
              {field("width", "Width")}
              {field("height", "Height")}
            </div>
            {boxError && (
              <p className="text-sm text-danger-text" id="object-remover-box-error">
                {boxError}
              </p>
            )}
            <div>
              <Button size="sm" variant="secondary" disabled={Boolean(busy)} onClick={addBox}>
                Add box
              </Button>
            </div>
          </fieldset>
          <p className="text-sm text-fg-muted" id="object-remover-marks">
            {marks.length === 0
              ? "Nothing marked yet."
              : `${marks.length} ${marks.length === 1 ? "mark" : "marks"}.`}
          </p>
          <div className="ni-workspace__actions">
            <Button
              id="object-remover-run"
              variant="primary"
              loading={Boolean(busy)}
              onClick={() => void remove()}
            >
              {stopped ? "Retry" : "Remove"}
            </Button>
            <Button
              variant="secondary"
              disabled={Boolean(busy) || marks.length === 0}
              onClick={() => changeMarks(marks.slice(0, -1))}
            >
              Undo last mark
            </Button>
            <Button
              variant="secondary"
              disabled={Boolean(busy) || marks.length === 0}
              onClick={() => changeMarks([])}
            >
              Clear marks
            </Button>
            <Button
              id="object-remover-undo"
              variant="secondary"
              disabled={Boolean(busy) || history.length === 0}
              onClick={undo}
            >
              Undo removal
            </Button>
            {busy && (
              <Button
                id="object-remover-cancel"
                variant="ghost"
                onClick={() => job.current?.abort()}
              >
                Cancel
              </Button>
            )}
          </div>
          {busy && (
            <>
              <Progress value={busy.progress} label="Removing the marked area" />
              <span id="object-remover-stage" className="text-sm text-fg-muted">
                {busy.stage}
              </span>
            </>
          )}
          {stopped && (
            <Alert tone="info" title="Stopped">
              <span id="object-remover-stopped">
                The removal was cancelled. The picture and your marks are as they were.
              </span>
            </Alert>
          )}
          {error && (
            <Alert tone="warning" title="Nothing was removed">
              <span id="object-remover-error">{error}</span>
            </Alert>
          )}
          {removals > 0 && (
            <div className="flex flex-wrap items-end gap-4">
              <Select
                id="object-remover-output"
                label="Save as"
                value={format}
                onChange={(event) => setFormat(event.target.value as OutputType)}
              >
                {(Object.keys(OUTPUT_TYPES) as OutputType[]).map((key) => (
                  <option key={key} value={key}>
                    {OUTPUT_TYPES[key].label}
                  </option>
                ))}
              </Select>
              <Button
                id="object-remover-download"
                variant="primary"
                disabled={Boolean(busy)}
                onClick={() => void download()}
              >
                Download {OUTPUT_TYPES[format].label}
              </Button>
              <p className="text-sm text-fg-muted" id="object-remover-result">
                {removals} {removals === 1 ? "removal" : "removals"},{" "}
                {formatDimensions(picture.canvas.width, picture.canvas.height)}
              </p>
            </div>
          )}
        </>
      )}

      <p className="sr-only" aria-live="polite">
        {announce}
      </p>
    </>
  );
}
