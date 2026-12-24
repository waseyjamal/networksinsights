import {
  type BrowserCodecs,
  CONTAINERS,
  type Container,
  checkVideoFile,
  formatBytes,
  formatLength,
  offersFor,
  VIDEO_ACCEPT,
  VIDEO_MESSAGES,
  type VideoProbe,
  videoName,
  videoProblem,
} from "@networksinsights/tool-sdk/video";
import {
  Alert,
  Button,
  browserEncoders,
  codecsFor,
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
  checkSize,
  cropDirection,
  describePlan,
  FILL_LABELS,
  FILLS,
  type Fill,
  type Job,
  type JobResult,
  LIMITS,
  MESSAGES,
  MOMENTS,
  previewSize,
  type Quality,
  SHAPE_IDS,
  SHAPES,
  type Shape,
  sizeFor,
} from "./logic";

// The workspace of Resize Video. The video is read by worker.ts; the page asks the browser what it
// can write at the chosen size and offers only that. The preview is a frame of the video drawn by
// the worker with the very code that draws the new video, so it shows the crop, the blur and the
// colour as they will be. Mediabunny loads with the worker (ADR 0061).

const client = createWorkerClient<Job, JobResult>(
  () => new Worker(new URL("./worker.ts", import.meta.url), { type: "module" }),
);

interface Source {
  id: number;
  file: File;
  probe: VideoProbe;
}

interface Result {
  blob: Blob;
  name: string;
  meta: string;
  container: Container;
}

const failure = (caught: unknown, fallback: string) =>
  caught instanceof WorkerJobError && caught.expected ? caught.message : fallback;

export default function ToolUi() {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [source, setSource] = useState<Source | null>(null);
  const [codecs, setCodecs] = useState<(BrowserCodecs & { key: string }) | null>(null);
  const [fileError, setFileError] = useState("");
  const [shape, setShape] = useState<Shape>("tall");
  const [own, setOwn] = useState({ width: "1080", height: "1920" });
  const [quality, setQuality] = useState<Quality>("full");
  const [fill, setFill] = useState<Fill>("blur");
  const [colour, setColour] = useState("#000000");
  const [position, setPosition] = useState("50");
  const [container, setContainer] = useState<Container>("mp4");
  const [moment, setMoment] = useState(1);
  const [progress, setProgress] = useState<{ value: number; stage: string } | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState("");
  const [previewError, setPreviewError] = useState("");
  const job = useRef<AbortController | null>(null);
  const nextId = useRef(1);
  const latest = useRef(0);

  useEffect(() => () => job.current?.abort(), []);

  const typed = {
    width: Number(own.width || Number.NaN),
    height: Number(own.height || Number.NaN),
  };
  const size = sizeFor({ shape, ...typed, quality });
  const sizeError = shape === "custom" ? checkSize(typed.width, typed.height) : null;
  const place = /^\d{1,3}$/.test(position) && Number(position) <= 100 ? Number(position) : null;
  const probe = source?.probe;
  const key = source && size ? `${source.id} ${size.width} ${size.height}` : "";

  // What the browser can write depends on the size, so it is asked again for each one.
  useEffect(() => {
    if (!source || !key) return;
    let current = true;
    const [, width = 0, height = 0] = key.split(" ").map(Number);
    void codecsFor(source.probe, width, height).then((found) => {
      if (!current) return;
      setCodecs({ ...found, key });
    });
    return () => {
      current = false;
    };
  }, [source, key]);

  const known = codecs?.key === key ? codecs : null;
  const offers =
    probe && known
      ? offersFor(known, probe.audio ? (probe.audio.codec ?? "unknown") : null, true)
      : [];
  const offer = offers.find((one) => one.container === container) ?? offers[0];
  const problem = probe && known ? videoProblem(probe, known, offers, LIMITS.maxSeconds) : null;
  const direction = probe && size ? cropDirection(probe, size) : null;
  const canPreview = source !== null && size !== null && known?.decodesVideo === true && !progress;
  const at = (probe?.durationSeconds ?? 0) * (MOMENTS[moment] ?? 0);

  useEffect(() => {
    if (!canPreview || !source || !key) return;
    const turn = ++latest.current;
    const [, width = 0, height = 0] = key.split(" ").map(Number);
    const shown = previewSize({ width, height });
    const look = { fill, colour, position: place ?? 50 };
    void (async () => {
      try {
        const answer = await client.run({
          kind: "frame",
          id: source.id,
          file: source.file,
          at,
          source: { width: source.probe.width, height: source.probe.height },
          size: shown,
          look,
        });
        if (answer.kind !== "frame") return;
        const element = canvas.current;
        if (turn === latest.current && element) {
          element.width = shown.width;
          element.height = shown.height;
          element.getContext("2d")?.drawImage(answer.image, 0, 0);
          element.setAttribute("data-drawn", JSON.stringify([width, height, look]));
          setPreviewError("");
        }
        answer.image.close();
      } catch (caught) {
        if (turn === latest.current) setPreviewError(failure(caught, "No preview could be made."));
      }
    })();
  }, [canPreview, source, key, at, fill, colour, place]);

  const changed = () => {
    setResult(null);
    setError("");
  };

  const open = async (files: File[]) => {
    const file = files[0];
    if (!file) return;
    job.current?.abort();
    changed();
    setProgress(null);
    setSource(null);
    setPreviewError("");
    const refused = checkVideoFile(file, LIMITS.maxInputBytes);
    if (refused) {
      setFileError(`${file.name}: ${refused}`);
      return;
    }
    setFileError("");
    const id = nextId.current++;
    try {
      const answer = await client.run({ kind: "probe", file });
      if (answer.kind === "probe" && id === nextId.current - 1)
        setSource({ id, file, probe: answer.probe });
    } catch (caught) {
      setFileError(`${file.name}: ${failure(caught, VIDEO_MESSAGES.unreadable)}`);
    }
  };

  const ready =
    source !== null && size !== null && offer && !problem && (fill !== "crop" || place !== null);

  const resize = async () => {
    if (!ready || !source || !size || !offer) return;
    changed();
    const controller = new AbortController();
    job.current = controller;
    setProgress({ value: 0, stage: "Starting" });
    try {
      const answer = await client.run(
        {
          kind: "resize",
          file: source.file,
          source: { width: source.probe.width, height: source.probe.height },
          size,
          look: { fill, colour, position: place ?? 50 },
          offer,
        },
        {
          signal: controller.signal,
          onProgress: ({ done, total, stage }) =>
            setProgress({ value: Math.round((done / total) * 100), stage: stage ?? "Working" }),
        },
      );
      if (answer.kind !== "resize") return;
      setResult({
        blob: answer.blob,
        name: videoName(source.file.name, `${answer.width}x${answer.height}`, offer.container),
        meta: `${answer.width} × ${answer.height}, ${formatLength(answer.durationSeconds)}, ${formatBytes(answer.blob.size)}`,
        container: offer.container,
      });
    } catch (caught) {
      if (!controller.signal.aborted) {
        // An encoder can say yes to a size and still fail: ask it again for a clear message.
        const again = await browserEncoders(size.width, size.height);
        setError(failure(caught, again.video.length > 0 ? MESSAGES.failed : MESSAGES.noEncoder));
      }
    } finally {
      if (job.current === controller) setProgress(null);
    }
  };

  return (
    <>
      <Dropzone
        id="resize-video-file"
        accept={VIDEO_ACCEPT}
        multiple={false}
        title="Drop a video here"
        hint={`or click to choose. MP4, MOV, WebM or MKV, up to ${formatBytes(LIMITS.maxInputBytes)} and ${LIMITS.maxSeconds / 60} minutes`}
        onFiles={(files) => void open(files)}
      />
      {fileError && (
        <Alert tone="warning" title="This file was not opened">
          {fileError}
        </Alert>
      )}
      {source && probe && (
        <p className="text-sm text-fg-muted" id="resize-video-facts">
          {`${source.file.name}: ${formatLength(probe.durationSeconds)}, ${probe.width} × ${probe.height}, ${probe.audio ? "with sound" : "no sound"}`}
        </p>
      )}

      <div className="grid items-start gap-4 sm:grid-cols-2">
        <Select
          id="resize-video-shape"
          label="New shape"
          value={shape}
          onChange={(event) => {
            changed();
            setShape(event.target.value as Shape);
          }}
        >
          {SHAPE_IDS.map((one) => (
            <option key={one} value={one}>
              {SHAPES[one].label}
            </option>
          ))}
        </Select>
        {shape === "custom" ? (
          <div className="grid grid-cols-2 gap-3">
            {(["width", "height"] as const).map((side) => (
              <Input
                key={side}
                id={`resize-video-${side}`}
                label={side === "width" ? "Width" : "Height"}
                inputMode="numeric"
                value={own[side]}
                error={side === "width" ? (sizeError ?? undefined) : undefined}
                onChange={(event) => {
                  changed();
                  setOwn({ ...own, [side]: event.target.value });
                }}
              />
            ))}
          </div>
        ) : (
          <Select
            id="resize-video-quality"
            label="Resolution"
            value={quality}
            onChange={(event) => {
              changed();
              setQuality(event.target.value as Quality);
            }}
          >
            <option value="full">1080p</option>
            <option value="light">720p: quicker, and a smaller file</option>
          </Select>
        )}
        <Select
          id="resize-video-fill"
          label="How to fit the picture"
          value={fill}
          onChange={(event) => {
            changed();
            setFill(event.target.value as Fill);
          }}
        >
          {FILLS.map((one) => (
            <option key={one} value={one}>
              {FILL_LABELS[one]}
            </option>
          ))}
        </Select>
        {fill === "colour" && (
          <Input
            id="resize-video-colour"
            type="color"
            label="Background colour"
            className="h-12 w-full cursor-pointer"
            value={colour}
            onChange={(event) => {
              changed();
              setColour(event.target.value);
            }}
          />
        )}
        {fill === "crop" && (
          <Input
            id="resize-video-position"
            type="number"
            min={0}
            max={100}
            step={5}
            label="Part to keep"
            hint={
              direction === "down"
                ? "0 is the top, 50 the middle, 100 the bottom"
                : "0 is the left, 50 the middle, 100 the right"
            }
            value={position}
            error={place === null ? MESSAGES.position : undefined}
            onChange={(event) => {
              changed();
              setPosition(event.target.value);
            }}
          />
        )}
        {offers.length > 0 && offer && (
          <Select
            id="resize-video-container"
            label="New file"
            value={offer.container}
            onChange={(event) => {
              changed();
              setContainer(event.target.value as Container);
            }}
          >
            {offers.map((one) => (
              <option key={one.container} value={one.container}>
                {CONTAINERS[one.container].extension.toUpperCase()}
              </option>
            ))}
          </Select>
        )}
      </div>

      {problem && (
        <Alert tone="warning" title="This video cannot be resized here">
          <span id="resize-video-problem">{problem}</span>
        </Alert>
      )}
      {probe && size && known?.decodesVideo && (
        <>
          <p className="text-sm" id="resize-video-plan">
            {describePlan(probe, size, fill)}
          </p>
          <figure className="grid justify-items-center gap-2">
            <canvas
              ref={canvas}
              id="resize-video-preview"
              className="max-h-96 w-auto max-w-full rounded-xl border border-border"
              aria-label="A frame of the video in its new shape"
            />
            <figcaption className="flex flex-wrap items-center justify-center gap-3 text-sm text-fg-muted">
              <span>{`The picture at ${formatLength(at)}`}</span>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => setMoment((moment + 1) % MOMENTS.length)}
              >
                Another moment
              </Button>
            </figcaption>
          </figure>
          {previewError && <p className="text-sm text-danger-text">{previewError}</p>}
        </>
      )}

      <div className="ni-workspace__actions">
        <Button
          variant="primary"
          loading={progress !== null}
          disabled={!ready}
          onClick={() => void resize()}
        >
          Resize video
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
      {progress && (
        <div className="grid gap-2">
          <Progress value={progress.value} label="Resizing the video" />
          <p className="text-sm text-fg-muted">
            {progress.stage}. A slow computer or phone needs several times as long as the video
            plays.
          </p>
        </div>
      )}
      {error && (
        <p className="text-sm text-danger-text" role="alert">
          {error}
        </p>
      )}

      {result && (
        <FileResultList label="Resized video">
          <FileResult
            name={result.name}
            meta={result.meta}
            state="done"
            icon="video-audio"
            actions={
              <Button
                size="sm"
                aria-label={`Download ${result.name}`}
                onClick={() =>
                  saveFile(result.blob, result.name, { type: CONTAINERS[result.container].mime })
                }
              >
                Download
              </Button>
            }
          />
        </FileResultList>
      )}
    </>
  );
}
