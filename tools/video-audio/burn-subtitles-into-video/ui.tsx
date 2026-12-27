import { type Cue, subtitleEncoding } from "@networksinsights/tool-sdk/subtitles";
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
  codecsFor,
  createWorkerClient,
  Dropzone,
  FileResult,
  FileResultList,
  Input,
  Progress,
  Select,
  saveFile,
  Textarea,
  WorkerJobError,
} from "@ui";
import { useEffect, useRef, useState } from "react";
import {
  addLine,
  checkSubtitleFile,
  DEFAULT_STYLE,
  type Job,
  type JobResult,
  LIMITS,
  type Look,
  MESSAGES,
  type Place,
  previewSize,
  readText,
  type Size,
  type Style,
  textAt,
} from "./logic";

// The workspace of Burn Subtitles into Video. The video is read by worker.ts; the page asks the
// browser what it can write and offers only that. Subtitles live in one text box, as SRT: a file
// fills it, "Add line" adds to it, and it can be edited. The preview is a frame drawn by the
// worker with the very code that draws the video. Mediabunny loads with the worker (ADR 0061).

const client = createWorkerClient<Job, JobResult>(
  () => new Worker(new URL("./worker.ts", import.meta.url), { type: "module" }),
);

const SIZE_LABELS: Record<Size, string> = {
  small: "Small",
  medium: "Medium",
  large: "Large",
  huge: "Very large",
};
const PLACE_LABELS: Record<Place, string> = {
  bottom: "Bottom",
  raised: "Above the app buttons (Reels, Shorts)",
  middle: "Middle",
  top: "Top",
};
const LOOK_LABELS: Record<Look, string> = {
  outline: "Outline around the letters",
  box: "Box behind the lines",
};

interface Source {
  id: number;
  file: File;
  probe: VideoProbe;
  offers: Offer[];
  problem: string | null;
  size: { width: number; height: number };
}

interface Result {
  blob: Blob;
  name: string;
  meta: string;
  container: Container;
}

const failure = (caught: unknown, fallback: string) =>
  caught instanceof WorkerJobError && caught.expected ? caught.message : fallback;

const EXAMPLE = "1\n00:00:00,500 --> 00:00:03,000\nWelcome!";

export default function ToolUi() {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [source, setSource] = useState<Source | null>(null);
  const [fileError, setFileError] = useState("");
  const [text, setText] = useState("");
  const [textError, setTextError] = useState("");
  const [shift, setShift] = useState("0");
  const [line, setLine] = useState({ from: "", to: "", words: "" });
  const [lineError, setLineError] = useState("");
  const [style, setStyle] = useState<Style>(DEFAULT_STYLE);
  const [container, setContainer] = useState<Container>("mp4");
  const [shown, setShown] = useState(0);
  const [progress, setProgress] = useState<{ value: number; stage: string } | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState("");
  const [previewError, setPreviewError] = useState("");
  const job = useRef<AbortController | null>(null);
  const nextId = useRef(1);
  const latest = useRef(0);

  useEffect(() => () => job.current?.abort(), []);

  const moved = /^[-+]?\d{1,4}([.,]\d{1,3})?$/.test(shift.trim())
    ? Number(shift.replace(",", "."))
    : null;
  const reading = source ? readText(text, moved ?? 0, source.probe.durationSeconds) : null;
  const cues: Cue[] = reading?.cues ?? [];
  const index = Math.min(shown, Math.max(0, cues.length - 1));
  const cue = cues[index];
  const at = cue ? (cue.start + cue.end) / 2 : 0;
  const words = textAt(cues, at);
  const canPreview = source !== null && source.problem === null && !progress;

  // The preview: the frame in the middle of the line shown, with the text as it will be drawn.
  useEffect(() => {
    if (!canPreview || !source) return;
    const turn = ++latest.current;
    void (async () => {
      const size = previewSize(source.size.width, source.size.height);
      try {
        const answer = await client.run({
          kind: "frame",
          id: source.id,
          file: source.file,
          at,
          ...size,
          text: words,
          style,
        });
        if (answer.kind !== "frame") return;
        const element = canvas.current;
        if (turn === latest.current && element) {
          element.width = size.width;
          element.height = size.height;
          element.getContext("2d")?.drawImage(answer.image, 0, 0);
          element.setAttribute("data-drawn", JSON.stringify([at, words, style]));
          setPreviewError("");
        }
        answer.image.close();
      } catch (caught) {
        if (turn === latest.current) setPreviewError(failure(caught, "No preview could be made."));
      }
    })();
  }, [canPreview, source, at, words, style]);

  const changed = () => {
    setResult(null);
    setError("");
  };

  const openVideo = async (files: File[]) => {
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
      if (answer.kind !== "probe" || id !== nextId.current - 1) return;
      const { probe } = answer;
      const size = fitFullHd(probe.width, probe.height);
      const codecs = await codecsFor(probe, size.width, size.height);
      const offers = offersFor(codecs, probe.audio ? (probe.audio.codec ?? "unknown") : null, true);
      const problem = videoProblem(probe, codecs, offers, LIMITS.maxSeconds);
      setSource({ id, file, probe, offers, problem, size });
      setContainer(offers[0]?.container ?? "mp4");
    } catch (caught) {
      setFileError(`${file.name}: ${failure(caught, VIDEO_MESSAGES.unreadable)}`);
    }
  };

  const openSubtitles = async (files: File[]) => {
    const file = files[0];
    if (!file) return;
    changed();
    const refused = checkSubtitleFile(file);
    if (refused) {
      setTextError(`${file.name}: ${refused}`);
      return;
    }
    const bytes = new Uint8Array(await file.arrayBuffer());
    const read = new TextDecoder(subtitleEncoding(bytes)).decode(bytes);
    if (readText(read, 0, Number.POSITIVE_INFINITY).problem === MESSAGES.noLines) {
      setTextError(`${file.name}: ${MESSAGES.noLines}`);
      return;
    }
    setTextError("");
    setShown(0);
    setText(read.replace(/\r\n?/g, "\n"));
  };

  const add = () => {
    const added = addLine(text, line.from, line.to, line.words);
    if ("problem" in added) {
      setLineError(added.problem);
      return;
    }
    changed();
    setLineError("");
    setTextError("");
    setText(added.text);
    setShown(Number.MAX_SAFE_INTEGER);
    // The next line usually starts where this one ends.
    setLine({ from: line.to, to: "", words: "" });
  };

  const change = (part: Partial<Style>) => {
    changed();
    setStyle((now) => ({ ...now, ...part }));
  };

  const offer = source?.offers.find((one) => one.container === container);
  const ready =
    source !== null && !source.problem && offer && reading?.problem === null && moved !== null;

  const burn = async () => {
    if (!ready || !source || !offer) return;
    changed();
    const controller = new AbortController();
    job.current = controller;
    setProgress({ value: 0, stage: "Starting" });
    try {
      const answer = await client.run(
        { kind: "burn", file: source.file, cues, style, offer, ...source.size },
        {
          signal: controller.signal,
          onProgress: ({ done, total, stage }) =>
            setProgress({ value: Math.round((done / total) * 100), stage: stage ?? "Working" }),
        },
      );
      if (answer.kind !== "burn") return;
      setResult({
        blob: answer.blob,
        name: videoName(source.file.name, "subtitled", offer.container),
        meta: `${cues.length} ${cues.length === 1 ? "subtitle" : "subtitles"}, ${answer.width} × ${answer.height}, ${formatLength(answer.durationSeconds)}, ${formatBytes(answer.blob.size)}`,
        container: offer.container,
      });
    } catch (caught) {
      if (!controller.signal.aborted) setError(failure(caught, MESSAGES.failed));
    } finally {
      if (job.current === controller) setProgress(null);
    }
  };

  const probe = source?.probe;
  return (
    <>
      <div className="grid gap-4 sm:grid-cols-2">
        <Dropzone
          id="burn-subtitles-video"
          accept={VIDEO_ACCEPT}
          multiple={false}
          title="1. Drop a video here"
          hint={`MP4, MOV, WebM or MKV, up to ${formatBytes(LIMITS.maxInputBytes)} and ${LIMITS.maxSeconds / 60} minutes`}
          onFiles={(files) => void openVideo(files)}
        />
        <Dropzone
          id="burn-subtitles-file"
          accept=".srt,.vtt,application/x-subrip,text/vtt"
          multiple={false}
          title="2. Drop the subtitles here"
          hint="SRT or VTT, or type the lines below"
          onFiles={(files) => void openSubtitles(files)}
        />
      </div>
      {fileError && (
        <Alert tone="warning" title="This video was not opened">
          {fileError}
        </Alert>
      )}
      {textError && (
        <Alert tone="warning" title="These subtitles were not opened">
          {textError}
        </Alert>
      )}
      {source && probe && (
        <p className="text-sm text-fg-muted" id="burn-subtitles-facts">
          {`${source.file.name}: ${formatLength(probe.durationSeconds)}, ${probe.width} × ${probe.height}, ${probe.audio ? "with sound" : "no sound"}. The new video will be ${source.size.width} × ${source.size.height}.`}
        </p>
      )}
      {source?.problem && (
        <Alert tone="warning" title="This video cannot be used here">
          <span id="burn-subtitles-problem">{source.problem}</span>
        </Alert>
      )}

      <Textarea
        id="burn-subtitles-text"
        label="Subtitles"
        hint="Each one is a number, its times and its words, with an empty line after it"
        rows={8}
        spellCheck={false}
        className="font-mono"
        placeholder={EXAMPLE}
        value={text}
        onChange={(event) => {
          changed();
          setTextError("");
          setText(event.target.value);
        }}
      />
      <fieldset className="grid items-start gap-3 sm:grid-cols-[7rem_7rem_1fr_auto]">
        <legend className="mb-2 text-sm font-medium">Add a line</legend>
        <Input
          id="burn-subtitles-from"
          label="From"
          placeholder="0:01.5"
          autoComplete="off"
          value={line.from}
          onChange={(event) => setLine({ ...line, from: event.target.value })}
        />
        <Input
          id="burn-subtitles-to"
          label="To"
          placeholder="0:04"
          autoComplete="off"
          value={line.to}
          onChange={(event) => setLine({ ...line, to: event.target.value })}
        />
        <Input
          id="burn-subtitles-words"
          label="Words"
          autoComplete="off"
          value={line.words}
          error={lineError || undefined}
          onChange={(event) => setLine({ ...line, words: event.target.value })}
          onKeyDown={(event) => {
            if (event.key === "Enter") add();
          }}
        />
        <div className="sm:pt-7">
          <Button variant="secondary" onClick={add}>
            Add line
          </Button>
        </div>
      </fieldset>

      <div className="grid items-start gap-4 sm:grid-cols-2">
        <Select
          id="burn-subtitles-size"
          label="Size"
          value={style.size}
          onChange={(event) => change({ size: event.target.value as Size })}
        >
          {(Object.keys(SIZE_LABELS) as Size[]).map((one) => (
            <option key={one} value={one}>
              {SIZE_LABELS[one]}
            </option>
          ))}
        </Select>
        <Select
          id="burn-subtitles-place"
          label="Position"
          value={style.place}
          onChange={(event) => change({ place: event.target.value as Place })}
        >
          {(Object.keys(PLACE_LABELS) as Place[]).map((one) => (
            <option key={one} value={one}>
              {PLACE_LABELS[one]}
            </option>
          ))}
        </Select>
        <Select
          id="burn-subtitles-look"
          label="Background"
          value={style.look}
          onChange={(event) => change({ look: event.target.value as Look })}
        >
          {(Object.keys(LOOK_LABELS) as Look[]).map((one) => (
            <option key={one} value={one}>
              {LOOK_LABELS[one]}
            </option>
          ))}
        </Select>
        <Input
          id="burn-subtitles-colour"
          type="color"
          label="Text colour"
          className="h-12 w-full cursor-pointer"
          value={style.colour}
          onChange={(event) => change({ colour: event.target.value })}
        />
        <Input
          id="burn-subtitles-shift"
          label="Move all subtitles, in seconds"
          hint="1.5 shows them later, -1.5 earlier"
          inputMode="text"
          value={shift}
          error={moved === null ? "Type a number of seconds, such as 1.5 or -0.4." : undefined}
          onChange={(event) => {
            changed();
            setShift(event.target.value);
          }}
        />
        {source && source.offers.length > 0 && (
          <Select
            id="burn-subtitles-container"
            label="New file"
            value={container}
            onChange={(event) => {
              changed();
              setContainer(event.target.value as Container);
            }}
          >
            {source.offers.map((one) => (
              <option key={one.container} value={one.container}>
                {CONTAINERS[one.container].extension.toUpperCase()}
              </option>
            ))}
          </Select>
        )}
      </div>

      {source && !source.problem && reading && (
        <>
          <p className="text-sm" id="burn-subtitles-status">
            {reading.problem ??
              `${cues.length} ${cues.length === 1 ? "subtitle" : "subtitles"} will be drawn${reading.outside > 0 ? `; ${reading.outside} outside the video's time ${reading.outside === 1 ? "is" : "are"} left out` : ""}.`}
          </p>
          {reading.warning && (
            <Alert tone="warning" title="Some lines were left out">
              {reading.warning}
            </Alert>
          )}
          <figure className="grid justify-items-center gap-2">
            <canvas
              ref={canvas}
              id="burn-subtitles-preview"
              className="max-h-96 w-auto max-w-full rounded-xl border border-border"
              aria-label="A frame of the video with the subtitle drawn as the new video will show it"
            />
            <figcaption className="flex flex-wrap items-center justify-center gap-3 text-sm text-fg-muted">
              {cue ? (
                <>
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={index === 0}
                    onClick={() => setShown(index - 1)}
                  >
                    Previous line
                  </Button>
                  <span>{`Line ${index + 1} of ${cues.length}, ${formatTenths(cue.start)} to ${formatTenths(cue.end)}`}</span>
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={index >= cues.length - 1}
                    onClick={() => setShown(index + 1)}
                  >
                    Next line
                  </Button>
                </>
              ) : (
                "The first frame of the video"
              )}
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
          onClick={() => void burn()}
        >
          Burn subtitles in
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
          <Progress value={progress.value} label="Burning the subtitles in" />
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
        <FileResultList label="Video with subtitles">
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
