import type { Span } from "@networksinsights/tool-sdk/silence";
import {
  CONTAINERS,
  type Container,
  checkVideoFile,
  fitFullHd,
  formatBytes,
  formatLength,
  formatTenths,
  type Offer,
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
  Checkbox,
  codecsFor,
  createWorkerClient,
  Dropzone,
  FileResult,
  FileResultList,
  Input,
  Progress,
  Select,
  StatGrid,
  saveFile,
  WorkerJobError,
} from "@ui";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  checkSettings,
  columnsOf,
  DEFAULTS,
  findCuts,
  type Job,
  type JobResult,
  keptParts,
  LIMITS,
  MESSAGES,
  RANGES,
  skipTo,
  suggestLevel,
  totalOf,
} from "./logic";

// The workspace of Auto Jump Cut. worker.ts listens to the video once and sends back how loud it
// is every 10 ms; the pauses are found here, at once, whenever a setting changes. The visitor sees
// them on the waveform, hears the result in a player that jumps over them, switches off any cut,
// and only then has the video made. Mediabunny loads with the worker (ADR 0061).

const client = createWorkerClient<Job, JobResult>(
  () => new Worker(new URL("./worker.ts", import.meta.url), { type: "module" }),
);

/** Cuts shown at first, and more for each press of the button. */
const PAGE = 24;

interface Source {
  file: File;
  url: string;
  probe: VideoProbe;
  offers: Offer[];
  size: { width: number; height: number };
  peaks: Float32Array;
}

interface Result {
  blob: Blob;
  name: string;
  meta: string;
  container: Container;
}

const failure = (caught: unknown, fallback: string) =>
  caught instanceof WorkerJobError && caught.expected ? caught.message : fallback;

const idOf = (cut: Span) => String(Math.round(cut.start * 100));
const seconds = (value: number) => `${value.toFixed(1)} s`;

export default function ToolUi() {
  const canvas = useRef<HTMLCanvasElement>(null);
  const player = useRef<HTMLVideoElement>(null);
  const [source, setSource] = useState<Source | null>(null);
  const [fileError, setFileError] = useState("");
  const [fields, setFields] = useState({
    threshold: String(DEFAULTS.threshold),
    pause: String(DEFAULTS.pause),
    padding: String(DEFAULTS.padding),
  });
  const [off, setOff] = useState<ReadonlySet<string>>(new Set());
  const [visible, setVisible] = useState(PAGE);
  const [container, setContainer] = useState<Container>("mp4");
  const [progress, setProgress] = useState<{ value: number; stage: string } | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState("");
  const [cannotPlay, setCannotPlay] = useState(false);
  const job = useRef<AbortController | null>(null);

  useEffect(() => () => job.current?.abort(), []);
  const url = source?.url;
  useEffect(
    () => () => {
      if (url) URL.revokeObjectURL(url);
    },
    [url],
  );

  const settings = {
    threshold: Number(fields.threshold.trim() || Number.NaN),
    pause: Number(fields.pause.trim() || Number.NaN),
    padding: Number(fields.padding.trim() || Number.NaN),
  };
  const problems = checkSettings(settings);
  const valid = Object.keys(problems).length === 0;
  const { threshold, pause, padding } = settings;
  const found = useMemo(
    () =>
      source && valid
        ? findCuts(source.peaks, source.probe.durationSeconds, { threshold, pause, padding })
        : [],
    [source, valid, threshold, pause, padding],
  );
  const cuts = useMemo(() => (found ?? []).filter((cut) => !off.has(idOf(cut))), [found, off]);
  const length = source?.probe.durationSeconds ?? 0;
  const keep = keptParts(cuts, length);

  // The waveform: what is cut is drawn faint, on a faint ground.
  useEffect(() => {
    const element = canvas.current;
    const context = element?.getContext("2d");
    if (!element || !context || !source) return;
    const { width, height } = element;
    const columns = columnsOf(source.peaks, width);
    // The sound may be a little shorter or longer than the pictures.
    const perColumn = (source.peaks.length * 0.01) / width;
    context.clearRect(0, 0, width, height);
    context.fillStyle = getComputedStyle(element).color;
    for (const cut of cuts) {
      context.globalAlpha = 0.12;
      const from = cut.start / perColumn;
      context.fillRect(from, 0, Math.max(1, cut.end / perColumn - from), height);
    }
    for (const [x, peak] of columns.entries()) {
      const at = (x + 0.5) * perColumn;
      const gone = cuts.some((cut) => at >= cut.start && at < cut.end);
      const tall = Math.max(1, peak * (height - 4));
      context.globalAlpha = gone ? 0.3 : 1;
      context.fillRect(x, (height - tall) / 2, 1, tall);
    }
    context.globalAlpha = 1;
    element.setAttribute("data-cuts", String(cuts.length));
  }, [source, cuts]);

  // While the player runs, it jumps over every cut.
  useEffect(() => {
    const element = player.current;
    if (!element || !source) return;
    let frame = 0;
    const watch = () => {
      const next = skipTo(cuts, element.currentTime);
      if (next !== null && !element.seeking) {
        if (next >= element.duration - 0.05) element.pause();
        else element.currentTime = next;
      }
      if (!element.paused) frame = requestAnimationFrame(watch);
    };
    const start = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(watch);
    };
    element.addEventListener("play", start);
    if (!element.paused) start();
    return () => {
      cancelAnimationFrame(frame);
      element.removeEventListener("play", start);
    };
  }, [source, cuts]);

  const changed = () => {
    setResult(null);
    setError("");
  };

  const open = async (files: File[]) => {
    const file = files[0];
    if (!file) return;
    job.current?.abort();
    changed();
    setSource(null);
    setOff(new Set());
    setVisible(PAGE);
    setCannotPlay(false);
    setProgress(null);
    const refused = checkVideoFile(file, LIMITS.maxInputBytes);
    if (refused) {
      setFileError(`${file.name}: ${refused}`);
      return;
    }
    setFileError("");
    const controller = new AbortController();
    job.current = controller;
    const { signal } = controller;
    setProgress({ value: 0, stage: "Reading the video" });
    try {
      const answer = await client.run({ kind: "probe", file }, { signal });
      if (answer.kind !== "probe") return;
      const { probe } = answer;
      if (!probe.audio) {
        setFileError(`${file.name}: ${MESSAGES.noSound}`);
        return;
      }
      const size = fitFullHd(probe.width, probe.height);
      const codecs = await codecsFor(probe, size.width, size.height);
      // The sound is cut too, so it is always written anew.
      const offers = offersFor(codecs, probe.audio.codec ?? "unknown", false);
      const problem = videoProblem(probe, codecs, offers, LIMITS.maxSeconds);
      if (problem) {
        setFileError(`${file.name}: ${problem}`);
        return;
      }
      const heard = await client.run(
        { kind: "listen", file },
        {
          signal,
          onProgress: ({ done, stage }) => setProgress({ value: done, stage: stage ?? "" }),
        },
      );
      if (heard.kind !== "listen") return;
      setFields((now) => ({ ...now, threshold: String(suggestLevel(heard.peaks)) }));
      setContainer(offers[0]?.container ?? "mp4");
      setSource({ file, url: URL.createObjectURL(file), probe, offers, size, peaks: heard.peaks });
    } catch (caught) {
      if (!signal.aborted)
        setFileError(`${file.name}: ${failure(caught, VIDEO_MESSAGES.unreadable)}`);
    } finally {
      if (job.current === controller) setProgress(null);
    }
  };

  const offer = source?.offers.find((one) => one.container === container);
  const cut = async () => {
    if (!source || !offer || cuts.length === 0) return;
    changed();
    player.current?.pause();
    const controller = new AbortController();
    job.current = controller;
    setProgress({ value: 0, stage: "Starting" });
    try {
      const answer = await client.run(
        { kind: "cut", file: source.file, keep, offer, ...source.size },
        {
          signal: controller.signal,
          onProgress: ({ done, total, stage }) =>
            setProgress({ value: Math.round((done / total) * 100), stage: stage ?? "Working" }),
        },
      );
      if (answer.kind !== "cut") return;
      setResult({
        blob: answer.blob,
        name: videoName(source.file.name, "jump-cut", offer.container),
        meta: `${formatLength(length)} → ${formatLength(answer.durationSeconds)}, ${cuts.length} ${cuts.length === 1 ? "cut" : "cuts"}, ${answer.width} × ${answer.height}, ${formatBytes(answer.blob.size)}`,
        container: offer.container,
      });
    } catch (caught) {
      if (!controller.signal.aborted) setError(failure(caught, MESSAGES.failed));
    } finally {
      if (job.current === controller) setProgress(null);
    }
  };

  const setting = (key: keyof typeof fields) => ({
    type: "number",
    min: RANGES[key].min,
    max: RANGES[key].max,
    value: fields[key],
    error: problems[key],
    onChange: (event: { target: { value: string } }) => {
      changed();
      setOff(new Set());
      setVisible(PAGE);
      setFields((now) => ({ ...now, [key]: event.target.value }));
    },
  });

  const status = !valid
    ? null
    : found === null
      ? MESSAGES.silent
      : found.length === 0
        ? MESSAGES.noCuts
        : cuts.length === 0
          ? MESSAGES.allKept
          : null;

  return (
    <>
      <Dropzone
        id="auto-jump-cut-file"
        accept={VIDEO_ACCEPT}
        multiple={false}
        title="Drop a talking video here"
        hint={`or click to choose. MP4, MOV, WebM or MKV, up to ${formatBytes(LIMITS.maxInputBytes)} and ${LIMITS.maxSeconds / 60} minutes`}
        onFiles={(files) => void open(files)}
      />
      {fileError && (
        <Alert tone="warning" title="This video cannot be used">
          {fileError}
        </Alert>
      )}

      {source && (
        <>
          <p className="text-sm text-fg-muted" id="auto-jump-cut-facts">
            {`${source.file.name}: ${formatLength(length)}, ${source.probe.width} × ${source.probe.height}. The new video will be ${source.size.width} × ${source.size.height}.`}
          </p>
          <div className="grid items-start gap-4 sm:grid-cols-3">
            <Input
              id="auto-jump-cut-threshold"
              label="Pause level in dB"
              hint="Set from your video. Raise it, for example to -30, if noise hides pauses."
              step={1}
              {...setting("threshold")}
            />
            <Input
              id="auto-jump-cut-pause"
              label="Shortest pause in seconds"
              hint="Shorter pauses stay as they are"
              step={0.1}
              {...setting("pause")}
            />
            <Input
              id="auto-jump-cut-padding"
              label="Kept at each side, in seconds"
              hint="Raise it if words sound clipped"
              step={0.02}
              {...setting("padding")}
            />
          </div>
          <canvas
            ref={canvas}
            id="auto-jump-cut-wave"
            width={960}
            height={96}
            className="h-24 w-full rounded-xl border border-border text-fg"
            aria-label={`The sound of the video, with ${cuts.length} cuts shaded`}
          />
          <StatGrid
            items={[
              { id: "before", label: "Now", value: formatTenths(length) },
              { id: "after", label: "After the cuts", value: formatTenths(totalOf(keep)) },
              { id: "cuts", label: "Cuts", value: String(cuts.length) },
              { id: "saved", label: "Cut out", value: seconds(length - totalOf(keep)) },
            ]}
          />
          {status && (
            <Alert tone="info" title="Nothing to cut">
              <span id="auto-jump-cut-status">{status}</span>
            </Alert>
          )}

          <figure className="grid gap-2">
            {/* The visitor's own video has no caption file to show. */}
            {/* biome-ignore lint/a11y/useMediaCaption: a preview of the visitor's own file */}
            <video
              ref={player}
              id="auto-jump-cut-player"
              src={source.url}
              controls
              playsInline
              preload="none"
              className="max-h-96 w-full rounded-xl border border-border"
              onError={() => setCannotPlay(true)}
            />
            <figcaption className="text-sm text-fg-muted">
              {cannotPlay
                ? "Your browser cannot play this file here, but it can still cut it."
                : "Press play: the player jumps over every cut, as the new video will."}
            </figcaption>
          </figure>

          {found && found.length > 0 && (
            <fieldset className="grid gap-3">
              <legend className="mb-2 text-sm font-medium">
                Untick a pause to keep it in the video
              </legend>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3" id="auto-jump-cut-list">
                {found.slice(0, visible).map((one) => (
                  <Checkbox
                    key={idOf(one)}
                    label={`${formatTenths(one.start)} to ${formatTenths(one.end)} (${seconds(one.end - one.start)})`}
                    checked={!off.has(idOf(one))}
                    onChange={(event) => {
                      changed();
                      const next = new Set(off);
                      if (event.target.checked) next.delete(idOf(one));
                      else next.add(idOf(one));
                      setOff(next);
                    }}
                  />
                ))}
              </div>
              {found.length > visible && (
                <div>
                  <Button size="sm" variant="ghost" onClick={() => setVisible(visible + PAGE * 4)}>
                    {`Show more (${found.length - visible} not shown)`}
                  </Button>
                </div>
              )}
            </fieldset>
          )}
          {source.offers.length > 0 && (
            <Select
              id="auto-jump-cut-container"
              label="New file"
              value={container}
              onChange={(event) => {
                changed();
                setContainer(event.target.value as Container);
              }}
            >
              {source.offers.map((one) => (
                <option key={one.container} value={one.container}>
                  {CONTAINERS[one.container].label}
                </option>
              ))}
            </Select>
          )}
        </>
      )}

      {(source || progress) && (
        <div className="ni-workspace__actions">
          {source && (
            <Button
              variant="primary"
              loading={progress !== null}
              disabled={!valid || cuts.length === 0 || !offer}
              onClick={() => void cut()}
            >
              Make the jump cuts
            </Button>
          )}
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
      )}
      {progress && (
        <div className="grid gap-2">
          <Progress value={progress.value} label="Working on the video" />
          <p className="text-sm text-fg-muted">{progress.stage}</p>
        </div>
      )}
      {error && (
        <p className="text-sm text-danger-text" role="alert">
          {error}
        </p>
      )}

      {result && (
        <FileResultList label="Video with jump cuts">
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
