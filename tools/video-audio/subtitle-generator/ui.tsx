import {
  Alert,
  Button,
  createWorkerClient,
  Dropzone,
  Progress,
  saveFile,
  Textarea,
  WorkerJobError,
} from "@ui";
import { useEffect, useRef, useState } from "react";
import {
  type Cue,
  checkFile,
  ENGINE,
  FORMAT_TYPES,
  type Format,
  finalCues,
  formatCueTime,
  formatSeconds,
  formatSize,
  type Job,
  type JobResult,
  LIMITS,
  MESSAGES,
  modelBytes,
  outputName,
  toFormat,
} from "./logic";

// The workspace of Auto Subtitle Generator. A file is first probed by worker.ts (its length and
// whether the browser can decode its sound); the model downloads only when the visitor presses the
// button that states its size (ADR 0068). The worker then makes the subtitles with progress and
// Cancel, and the page lists every line with its times, each one editable, with SRT, VTT and TXT
// downloads of the lines as they stand.

const client = createWorkerClient<Job, JobResult>(
  () => new Worker(new URL("./worker.ts", import.meta.url), { type: "module" }),
);

type State =
  | { status: "idle" }
  | { status: "probing"; file: File }
  | { status: "ready"; file: File; seconds: number; loaded: boolean }
  | { status: "working"; file: File; seconds: number; progress: number; stage: string }
  | { status: "done"; file: File; seconds: number; cues: Cue[] }
  | { status: "stopped"; file: File; seconds: number }
  | { status: "error"; file: File; message: string; seconds?: number };

const ACCEPT =
  "video/mp4,video/quicktime,video/webm,video/x-matroska,audio/wav,audio/x-wav,audio/mpeg,audio/mp4,audio/x-m4a,audio/ogg,audio/webm,.mp4,.m4v,.mov,.webm,.mkv,.wav,.mp3,.m4a,.ogg,.oga,.opus,.weba";

const FORMATS: readonly { format: Format; label: string }[] = [
  { format: "srt", label: "Download SRT" },
  { format: "vtt", label: "Download VTT" },
  { format: "txt", label: "Download TXT" },
];

const errorMessage = (caught: unknown) =>
  caught instanceof WorkerJobError && caught.expected ? caught.message : MESSAGES.failed;

export default function ToolUi() {
  const [state, setState] = useState<State>({ status: "idle" });
  const [notice, setNotice] = useState("");
  const job = useRef<AbortController | null>(null);

  useEffect(() => () => job.current?.abort(), []);

  const stopJob = () => {
    job.current?.abort();
    job.current = null;
  };

  const choose = async (file: File) => {
    stopJob();
    setNotice("");
    const refused = checkFile(file);
    if (refused) {
      setState({ status: "error", file, message: refused });
      return;
    }
    const controller = new AbortController();
    job.current = controller;
    setState({ status: "probing", file });
    try {
      const answer = await client.run({ kind: "probe", file }, { signal: controller.signal });
      const status = await client.run({ kind: "status" }, { signal: controller.signal });
      if (answer.kind !== "probe" || status.kind !== "status") return;
      setState({
        status: "ready",
        file,
        seconds: answer.probe.durationSeconds,
        loaded: status.loaded,
      });
    } catch (caught) {
      if (controller.signal.aborted) return;
      setState({ status: "error", file, message: errorMessage(caught) });
    } finally {
      if (job.current === controller) job.current = null;
    }
  };

  const generate = async (file: File, seconds: number) => {
    stopJob();
    setNotice("");
    const controller = new AbortController();
    job.current = controller;
    setState({ status: "working", file, seconds, progress: 0, stage: "Starting" });
    try {
      const output = await client.run(
        { kind: "subtitle", file },
        {
          signal: controller.signal,
          onProgress: ({ done, total, stage }) =>
            setState({
              status: "working",
              file,
              seconds,
              progress: total > 0 ? Math.round((done / total) * 100) : 0,
              stage: stage ?? "Working",
            }),
        },
      );
      if (output.kind !== "subtitle") return;
      setState({ status: "done", file, seconds, cues: output.cues });
    } catch (caught) {
      if (controller.signal.aborted) return;
      setState({ status: "error", file, seconds, message: errorMessage(caught) });
    } finally {
      if (job.current === controller) job.current = null;
    }
  };

  const cancel = () => {
    if (state.status !== "working") return;
    stopJob();
    setState({ status: "stopped", file: state.file, seconds: state.seconds });
  };

  const edit = (index: number, text: string) => {
    if (state.status !== "done") return;
    setNotice("");
    const cues = state.cues.map((cue, at) => (at === index ? { ...cue, text } : cue));
    setState({ ...state, cues });
  };

  const download = (format: Format) => {
    if (state.status !== "done") return;
    if (finalCues(state.cues).length === 0) {
      setNotice(MESSAGES.empty);
      return;
    }
    saveFile(toFormat(state.cues, format), outputName(state.file.name, format), {
      type: FORMAT_TYPES[format],
    });
  };

  const busy = state.status === "probing" || state.status === "working";
  const size = formatSize(modelBytes());

  return (
    <div
      id="subtitle-generator-workspace"
      data-state={state.status}
      className="flex flex-col gap-4"
    >
      <Alert tone="info" title="English only, up to 3 minutes">
        <span id="subtitle-generator-notes">
          Whisper tiny may be slow, and may fail on phones with little memory. Read every line
          before you publish it: you can correct any line below before you download.
        </span>
      </Alert>
      <p id="subtitle-generator-download" className="text-sm text-fg-muted">
        The model is {size} and downloads only when you press the button. The engine that runs it
        adds {formatSize(ENGINE.bytes)} unless your browser already has it. After that, your file
        stays on this device.
      </p>
      <Dropzone
        id="subtitle-generator-file"
        accept={ACCEPT}
        multiple={false}
        disabled={busy}
        title="Drop an English video or recording here"
        hint={`or click to choose. MP4, MOV, WebM, MKV, MP3, WAV or M4A, up to ${formatSeconds(LIMITS.maxSeconds)} long`}
        onFiles={(files) => {
          const [file] = files;
          if (file) void choose(file);
        }}
      />

      {state.status === "probing" && (
        <p className="text-sm text-fg-muted">Reading {state.file.name}…</p>
      )}

      {(state.status === "ready" || state.status === "stopped") && (
        <div className="flex flex-col gap-2">
          <p id="subtitle-generator-file-info" className="text-sm">
            {state.file.name}: {formatSeconds(state.seconds)}
          </p>
          {state.status === "stopped" && (
            <Alert tone="warning" title="Stopped">
              <span id="subtitle-generator-stopped">
                Nothing was kept. Press Retry to start again.
              </span>
            </Alert>
          )}
          <div>
            <Button
              id="subtitle-generator-start"
              variant="primary"
              onClick={() => void generate(state.file, state.seconds)}
            >
              {state.status === "stopped"
                ? "Retry"
                : state.loaded
                  ? "Make subtitles"
                  : `Download the model (${size}) and make subtitles`}
            </Button>
          </div>
        </div>
      )}

      {state.status === "working" && (
        <div className="flex flex-col gap-2">
          <Progress value={state.progress} label={`Making subtitles for ${state.file.name}`} />
          <span id="subtitle-generator-stage" className="text-sm text-fg-muted">
            {state.stage}
          </span>
          <div>
            <Button id="subtitle-generator-cancel" variant="ghost" onClick={cancel}>
              Cancel
            </Button>
          </div>
        </div>
      )}

      {state.status === "error" && (
        <Alert tone="warning" title="No subtitles this time">
          <span id="subtitle-generator-error">{state.message}</span>
          {state.seconds !== undefined && (
            <div className="mt-2">
              <Button
                id="subtitle-generator-retry"
                size="sm"
                variant="secondary"
                onClick={() => void generate(state.file, state.seconds ?? 0)}
              >
                Retry
              </Button>
            </div>
          )}
        </Alert>
      )}

      {state.status === "done" && (
        <div className="flex flex-col gap-3">
          <p id="subtitle-generator-summary" className="text-sm text-fg-muted">
            {state.file.name}: {formatSeconds(state.seconds)}, {state.cues.length} subtitle{" "}
            {state.cues.length === 1 ? "line" : "lines"}. Correct any line, then download.
          </p>
          <div className="ni-workspace__actions">
            {FORMATS.map(({ format, label }) => (
              <Button
                key={format}
                id={`subtitle-generator-save-${format}`}
                variant={format === "srt" ? "primary" : "secondary"}
                onClick={() => download(format)}
              >
                {label}
              </Button>
            ))}
          </div>
          {notice && (
            <p id="subtitle-generator-notice" className="text-sm text-danger-text" role="alert">
              {notice}
            </p>
          )}
          <ol id="subtitle-generator-cues" className="flex flex-col gap-3">
            {state.cues.map((cue, index) => (
              <li key={`${cue.start}-${cue.end}`}>
                <Textarea
                  id={`subtitle-generator-cue-${index + 1}`}
                  label={`Line ${index + 1}, ${formatCueTime(cue.start)} to ${formatCueTime(cue.end)}`}
                  rows={2}
                  value={cue.text}
                  onChange={(event) => edit(index, event.target.value)}
                />
              </li>
            ))}
          </ol>
        </div>
      )}

      <p className="sr-only" aria-live="polite">
        {state.status === "done" ? "Done: the subtitles are ready." : ""}
      </p>
    </div>
  );
}
