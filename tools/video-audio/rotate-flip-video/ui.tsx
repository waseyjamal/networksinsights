import {
  Alert,
  Button,
  Checkbox,
  createWorkerClient,
  Dropzone,
  FileResult,
  FileResultList,
  Progress,
  Select,
  saveFile,
  WorkerJobError,
} from "@ui";
import { useEffect, useRef, useState } from "react";
import {
  CODEC_LABELS,
  CONTAINERS,
  type Container,
  checkFile,
  describe,
  ENCODER_CODECS,
  formatDuration,
  formatSize,
  type Job,
  type JobResult,
  LIMITS,
  MESSAGES,
  outputName,
  type Plan,
  type Probe,
  planFor,
  ROTATION_LABELS,
  ROTATIONS,
  type Rotation,
  type Support,
  transformFor,
  turnedSize,
  type VideoCodecName,
} from "./logic";

// The workspace of Rotate and Flip Video. Choosing a video starts worker.ts, which reads what the
// file holds and, where the browser can decode it, sends back its first frame for the preview. The
// page asks the browser, with WebCodecs, whether it can decode the video and encode H.264 or VP9,
// so it offers to re-encode only where it can; a rotation of an MP4 or MOV needs neither.
// Mediabunny loads only with the worker (ADR 0061).

const client = createWorkerClient<Job, JobResult>(
  () => new Worker(new URL("./worker.ts", import.meta.url), { type: "module" }),
);

async function ask(check: () => Promise<{ supported?: boolean }>): Promise<boolean> {
  try {
    return (await check()).supported === true;
  } catch {
    return false;
  }
}

/** What this browser can do for this video, asked here so it is the page's own answer. */
async function browserSupport(probe: Probe): Promise<Support> {
  const config = probe.videoConfig;
  const decode =
    typeof VideoDecoder !== "undefined" &&
    config !== null &&
    (await ask(() => VideoDecoder.isConfigSupported(config as unknown as VideoDecoderConfig)));
  const encode: VideoCodecName[] = [];
  if (typeof VideoEncoder !== "undefined") {
    for (const codec of ["avc", "vp9"] as const) {
      // The picture may come out either way round, so both must be possible.
      let both = true;
      for (const [width, height] of [
        [probe.width, probe.height],
        [probe.height, probe.width],
      ] as const) {
        let one = false;
        for (const name of ENCODER_CODECS[codec]) {
          if (
            await ask(() =>
              VideoEncoder.isConfigSupported({ codec: name, width, height, bitrate: 4_000_000 }),
            )
          ) {
            one = true;
            break;
          }
        }
        both &&= one;
      }
      if (both) encode.push(codec);
    }
  }
  return { decode, encode };
}

interface Source {
  file: File;
  probe: Probe;
  support: Support;
}

interface Output {
  blob: Blob;
  name: string;
  container: Container;
  durationMs: number;
  width: number;
  height: number;
  rotation: Rotation;
  what: string;
}

const failure = (caught: unknown, fallback: string) =>
  caught instanceof WorkerJobError && caught.expected ? caught.message : fallback;

export default function ToolUi() {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [source, setSource] = useState<Source | null>(null);
  const [frame, setFrame] = useState<ImageBitmap | null>(null);
  const [fileError, setFileError] = useState("");
  const [rotation, setRotation] = useState<Rotation>(90);
  const [mirror, setMirror] = useState(false);
  const [upsideDown, setUpsideDown] = useState(false);
  const [reencode, setReencode] = useState(false);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const [output, setOutput] = useState<Output | null>(null);
  const [error, setError] = useState("");

  const transform = transformFor(rotation, mirror, upsideDown);
  const plan: Plan | null = source
    ? planFor(source.probe, source.support, transform, reencode)
    : null;

  // The preview: the first frame, turned and mirrored as the new video will be.
  useEffect(() => {
    const element = canvas.current;
    const context = element?.getContext("2d");
    if (!element || !context || !frame) return;
    const size = turnedSize(frame.width, frame.height, transform.rotate);
    element.width = size.width;
    element.height = size.height;
    context.save();
    context.translate(size.width / 2, size.height / 2);
    if (transform.flip) context.scale(-1, 1);
    context.rotate((transform.rotate * Math.PI) / 180);
    context.drawImage(frame, -frame.width / 2, -frame.height / 2);
    context.restore();
    // Says which turn is drawn, once it is: the drawing happens after the page has painted.
    element.setAttribute("data-drawn", `${transform.rotate}-${String(transform.flip)}`);
  }, [frame, transform.rotate, transform.flip]);

  useEffect(() => () => frame?.close(), [frame]);

  const open = async (files: File[]) => {
    const file = files[0];
    if (!file) return;
    setOutput(null);
    setError("");
    setSource(null);
    setFrame(null);
    const problem = checkFile(file);
    if (problem) {
      setFileError(`${file.name}: ${problem}`);
      return;
    }
    setBusy(true);
    try {
      const result = await client.run({ kind: "probe", file });
      if (result.kind === "probe") {
        setSource({ file, probe: result.probe, support: await browserSupport(result.probe) });
        setReencode(false);
      }
      setFileError("");
    } catch (caught) {
      setFileError(`${file.name}: ${failure(caught, MESSAGES.unreadable)}`);
      return;
    } finally {
      setBusy(false);
    }
    try {
      const shown = await client.run({ kind: "preview", file });
      if (shown.kind === "preview" && shown.image) setFrame(await createImageBitmap(shown.image));
    } catch {
      // Without a preview the tool still works: the size and the plan are shown in words.
    }
  };

  const apply = async () => {
    if (!source || !plan || (plan.kind !== "metadata" && plan.kind !== "encode")) return;
    setOutput(null);
    setError("");
    setProgress(0);
    setBusy(true);
    const chosen = { rotation, mirror, upsideDown };
    try {
      const result = await client.run(
        {
          kind: "turn",
          file: source.file,
          rotate: transform.rotate,
          flip: transform.flip,
          method: plan.kind,
          codec: plan.kind === "encode" ? plan.codec : null,
        },
        {
          onProgress: ({ done, total }) =>
            setProgress(total ? Math.round((done / total) * 100) : 0),
        },
      );
      if (result.kind === "turn") {
        setOutput({
          blob: result.blob,
          name: outputName(
            source.file.name,
            result.container,
            chosen.rotation,
            chosen.mirror,
            chosen.upsideDown,
          ),
          container: result.container,
          durationMs: result.durationMs,
          width: result.width,
          height: result.height,
          rotation: result.rotation,
          what: describe(chosen.rotation, chosen.mirror, chosen.upsideDown),
        });
      }
    } catch (caught) {
      setError(failure(caught, MESSAGES.failed));
    } finally {
      setBusy(false);
    }
  };

  const probe = source?.probe;
  const size = probe ? turnedSize(probe.width, probe.height, transform.rotate) : null;
  const canMetadata = source
    ? planFor(source.probe, source.support, transform, false).kind === "metadata"
    : false;

  const planText = (() => {
    if (!plan || !size) return "";
    const shape = `The new video will be ${size.width} × ${size.height}.`;
    if (plan.kind === "unchanged") return MESSAGES.unchanged;
    if (plan.kind === "metadata")
      return `${shape} The rotation is written into the file and every frame is copied as it is: quick, and nothing is lost.`;
    if (plan.kind === "encode") {
      const why = transform.flip
        ? "A mirror is written into the frames, since many players ignore it in a file's settings."
        : reencode
          ? "Every frame is turned, so even players that ignore rotation show it the right way up."
          : `A ${CONTAINERS[probe?.container ?? "webm"].label} file has no rotation setting that players read, so every frame is turned.`;
      return `${shape} ${why} The video is encoded again as ${CODEC_LABELS[plan.codec]} at high quality; the sound is copied.`;
    }
    return MESSAGES.unavailable;
  })();

  return (
    <>
      <Dropzone
        id="rotate-flip-video-file"
        accept="video/mp4,video/webm,video/quicktime,video/x-matroska,.mp4,.m4v,.mov,.webm,.mkv"
        multiple={false}
        title="Drop a video here"
        hint={`or click to choose. MP4, MOV, WebM or MKV, up to ${formatSize(LIMITS.maxInputBytes)}`}
        onFiles={(files) => void open(files)}
      />
      {fileError && (
        <Alert tone="warning" title="This file was not opened">
          {fileError}
        </Alert>
      )}

      {source && probe && (
        <>
          <p className="text-sm text-fg-muted" id="rotate-flip-video-original">
            {`${source.file.name}: ${CONTAINERS[probe.container].label}, ${formatDuration(probe.durationSeconds)}, ${probe.width} × ${probe.height}, ${probe.hasAudio ? "with sound" : "no sound"}`}
          </p>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="grid content-start gap-3">
              <Select
                id="rotate-flip-video-rotation"
                label="Rotate"
                value={String(rotation)}
                onChange={(event) => {
                  const value = ROTATIONS.find((one) => String(one) === event.target.value);
                  if (value !== undefined) setRotation(value);
                  setOutput(null);
                }}
              >
                {ROTATIONS.map((one) => (
                  <option key={one} value={String(one)}>
                    {ROTATION_LABELS[one]}
                  </option>
                ))}
              </Select>
              <Checkbox
                id="rotate-flip-video-mirror"
                label="Mirror (flip left to right)"
                checked={mirror}
                onChange={(event) => {
                  setMirror(event.target.checked);
                  setOutput(null);
                }}
              />
              <Checkbox
                id="rotate-flip-video-upside-down"
                label="Flip upside down"
                checked={upsideDown}
                onChange={(event) => {
                  setUpsideDown(event.target.checked);
                  setOutput(null);
                }}
              />
              {canMetadata && (
                <Checkbox
                  id="rotate-flip-video-reencode"
                  label="Turn every frame instead, for old players that ignore rotation"
                  checked={reencode}
                  onChange={(event) => {
                    setReencode(event.target.checked);
                    setOutput(null);
                  }}
                />
              )}
            </div>
            {frame && (
              <figure className="grid justify-items-center gap-2">
                <canvas
                  ref={canvas}
                  id="rotate-flip-video-preview"
                  data-rotate={transform.rotate}
                  data-flip={String(transform.flip)}
                  className="max-h-72 w-auto max-w-full rounded-xl border border-border"
                  aria-label="The first frame of the video, turned as the new video will be"
                />
                <figcaption className="text-sm text-fg-muted">
                  The first frame, as the new video will show it
                </figcaption>
              </figure>
            )}
          </div>
          <p className="text-sm" id="rotate-flip-video-plan" data-plan={plan?.kind ?? "unchanged"}>
            {planText}
          </p>
          <div className="ni-workspace__actions">
            <Button
              variant="primary"
              loading={busy}
              disabled={plan?.kind !== "metadata" && plan?.kind !== "encode"}
              onClick={() => void apply()}
            >
              Rotate and flip
            </Button>
          </div>
        </>
      )}

      {busy && source && <Progress value={progress} label="Turning the video" />}
      {error && (
        <p className="text-sm text-danger-text" role="alert">
          {error}
        </p>
      )}

      {output && (
        <FileResultList label="Turned video">
          <FileResult
            name={output.name}
            meta={`${output.what}, ${output.width} × ${output.height}, ${formatDuration(output.durationMs / 1000)}, ${formatSize(output.blob.size)}`}
            state="done"
            icon="video-audio"
            actions={
              <Button
                size="sm"
                aria-label={`Download ${output.name}`}
                onClick={() =>
                  saveFile(output.blob, output.name, { type: CONTAINERS[output.container].mime })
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
