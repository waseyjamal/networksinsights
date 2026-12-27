import {
  Alert,
  Button,
  createWorkerClient,
  Dropzone,
  decodesSound,
  FileResult,
  FileResultList,
  Progress,
  Select,
  saveFile,
  useObjectUrl,
  WorkerJobError,
} from "@ui";
import { useEffect, useRef, useState } from "react";
import {
  BITRATE,
  checkFile,
  checkLength,
  ENGINE,
  formatSize,
  formatTime,
  isSmallDevice,
  type Job,
  type JobResult,
  LIMITS,
  LITTLE_VOICE_DB,
  MESSAGES,
  modelBytes,
  OUTPUTS,
  type OutputId,
  outputName,
  type Probe,
  type Separated,
  SPECTRUM,
  STEMS,
  type StemId,
} from "./logic";

// The workspace of Vocal Remover. Choosing a song starts the worker, which reads its headers; this
// page asks the browser whether it decodes the sound and can encode AAC. Pressing the button
// separates the song once (ADR 0102), into two WAV files that play here from object URLs. MP3 and
// M4A are written from those, so another format needs no second separation.

const client = createWorkerClient<Job, JobResult>(
  () => new Worker(new URL("./worker.ts", import.meta.url), { type: "module" }),
);

const ACCEPT =
  "audio/mpeg,audio/wav,audio/x-wav,audio/mp4,audio/x-m4a,audio/aac,audio/ogg,audio/opus,audio/flac,audio/webm,.mp3,.wav,.m4a,.aac,.ogg,.oga,.opus,.flac,.weba,.webm";
const ORDER: readonly StemId[] = ["music", "voice"];

async function encodesAac(channels: number): Promise<boolean> {
  if (typeof AudioEncoder === "undefined") return false;
  try {
    const answer = await AudioEncoder.isConfigSupported({
      codec: "mp4a.40.2",
      sampleRate: SPECTRUM.sampleRate,
      numberOfChannels: Math.min(2, channels),
      bitrate: BITRATE * 1000,
    });
    return answer.supported === true;
  } catch {
    return false;
  }
}

function smallDevice(): boolean {
  const memory = (navigator as Navigator & { deviceMemory?: number }).deviceMemory;
  return isSmallDevice({
    touchPrimary: window.matchMedia("(pointer: coarse)").matches,
    deviceMemory: memory,
  });
}

interface Source {
  file: File;
  probe: Probe;
  decodable: boolean;
  outputs: OutputId[];
}

/** The stems in one format, ready to save. */
type Files = { output: OutputId } & Record<StemId, Blob>;

type Options = Parameters<typeof client.run>[1];

/**
 * Runs a job. A cancelled one has a moment to stop before its worker is ended, and a job sent in
 * that moment, such as a quick Retry, is lost with it (WorkerStopped): it is sent once more.
 */
async function runJob(job: Job, options?: Options): Promise<JobResult> {
  try {
    return await client.run(job, options);
  } catch (caught) {
    if (!(caught instanceof WorkerJobError && caught.causeName === "WorkerStopped")) throw caught;
    return client.run(job, options);
  }
}

const failure = (caught: unknown, fallback: string) =>
  caught instanceof WorkerJobError && caught.expected ? caught.message : fallback;

export default function ToolUi() {
  const [source, setSource] = useState<Source | null>(null);
  const [fileError, setFileError] = useState("");
  const [output, setOutput] = useState<OutputId>("mp3");
  const [busy, setBusy] = useState<"" | "separate" | "encode">("");
  const [progress, setProgress] = useState(0);
  const [stage, setStage] = useState("");
  const [error, setError] = useState("");
  const [stopped, setStopped] = useState(false);
  const [result, setResult] = useState<Separated | null>(null);
  const [files, setFiles] = useState<Files | null>(null);
  const job = useRef<AbortController | null>(null);
  const urls: Record<StemId, string | null> = {
    music: useObjectUrl(result?.music),
    voice: useObjectUrl(result?.voice),
  };

  useEffect(() => () => job.current?.abort(), []);

  const stopJob = () => {
    job.current?.abort();
    job.current = null;
  };

  const open = async (chosen: File[]) => {
    const file = chosen[0];
    if (!file) return;
    stopJob();
    setBusy("");
    setResult(null);
    setFiles(null);
    setError("");
    setStopped(false);
    setSource(null);
    const refused = checkFile(file);
    if (refused) {
      setFileError(`${file.name}: ${refused}`);
      return;
    }
    try {
      const answer = await runJob({ kind: "probe", file });
      if (answer.kind !== "probe") return;
      const { probe } = answer;
      const tooLong = checkLength(probe.durationSeconds, smallDevice());
      if (tooLong) {
        setFileError(`${file.name}: ${tooLong}`);
        return;
      }
      const outputs: OutputId[] = ["mp3", "wav"];
      if (await encodesAac(probe.channels)) outputs.push("m4a");
      const decodable = await decodesSound(probe.codec, probe.decoderConfig);
      setFileError("");
      setSource({ file, probe, decodable, outputs });
      if (!outputs.includes(output)) setOutput("mp3");
    } catch (caught) {
      setFileError(`${file.name}: ${failure(caught, MESSAGES.unreadable)}`);
    }
  };

  /** Runs `work` as the one job of the page: its progress, its Cancel and its error. */
  const start = async (kind: "separate" | "encode", work: (options: Options) => Promise<void>) => {
    stopJob();
    const controller = new AbortController();
    job.current = controller;
    setError("");
    setStopped(false);
    setBusy(kind);
    setProgress(0);
    setStage("Starting");
    try {
      await work({
        signal: controller.signal,
        onProgress: ({ done, total, stage: now }) => {
          if (job.current !== controller) return;
          setProgress(total > 0 ? Math.round((done / total) * 100) : 0);
          if (now) setStage(now);
        },
      });
    } catch (caught) {
      if (controller.signal.aborted) return;
      setError(failure(caught, kind === "separate" ? MESSAGES.failed : MESSAGES.encodeFailed));
    } finally {
      if (job.current === controller) {
        job.current = null;
        setBusy("");
      }
    }
  };

  /** Both stems in a format: the WAV files as they are, or written from them. */
  const write = async (stems: Separated, wanted: OutputId, options: Options) => {
    setFiles(null);
    const made: Record<StemId, Blob> = { music: stems.music, voice: stems.voice };
    if (wanted !== "wav") {
      for (const stem of ORDER) {
        const done = await runJob({ kind: "encode", wav: stems[stem], output: wanted }, options);
        if (done.kind === "encode") made[stem] = done.blob;
      }
    }
    setFiles({ ...made, output: wanted });
  };

  const separate = () => {
    if (!source) return;
    setResult(null);
    setFiles(null);
    void start("separate", async (options) => {
      const done = await runJob({ kind: "separate", file: source.file }, options);
      if (done.kind !== "separate") return;
      setResult(done);
      await write(done, output, options);
    });
  };

  const choose = (wanted: OutputId) => {
    setOutput(wanted);
    if (result) void start("encode", (options) => write(result, wanted, options));
  };

  const cancel = () => {
    stopJob();
    setBusy("");
    setStopped(true);
  };

  return (
    <div id="vocal-remover-workspace" className="flex flex-col gap-4">
      <Alert tone="info" title="Before you start">
        <span id="vocal-remover-notes">
          The first song downloads the separation model and its engine once,{" "}
          {formatSize(modelBytes() + ENGINE.bytes)}. A song of 4 minutes takes a minute or two on a
          computer and longer on a phone. Use songs you have the right to use.
        </span>
      </Alert>
      <Dropzone
        id="vocal-remover-file"
        accept={ACCEPT}
        multiple={false}
        disabled={busy !== ""}
        title="Drop a song here"
        hint={`or click to choose. MP3, WAV, M4A, OGG or FLAC, up to ${formatSize(LIMITS.maxInputBytes)} and 10 minutes`}
        onFiles={(chosen) => void open(chosen)}
      />
      {fileError && (
        <p className="text-sm text-danger-text" role="status" id="vocal-remover-file-error">
          {fileError}
        </p>
      )}

      {source && (
        <>
          <p className="text-sm text-fg-muted" id="vocal-remover-source">
            {source.file.name}: {formatTime(source.probe.durationSeconds)},{" "}
            {source.probe.sampleRate} Hz,{" "}
            {source.probe.channels === 1 ? "mono" : `${source.probe.channels} channels`},{" "}
            {formatSize(source.file.size)}
          </p>
          {source.decodable ? (
            <>
              <Select
                id="vocal-remover-output"
                label="Save as"
                hint="You can change this after the song is separated"
                value={output}
                disabled={busy !== ""}
                onChange={(event) => choose(event.target.value as OutputId)}
              >
                {source.outputs.map((key) => (
                  <option key={key} value={key}>
                    {OUTPUTS[key].label}
                  </option>
                ))}
              </Select>
              <div className="ni-workspace__actions">
                <Button
                  id="vocal-remover-run"
                  variant="primary"
                  loading={busy === "separate"}
                  disabled={busy !== ""}
                  onClick={separate}
                >
                  {stopped && !result ? "Retry" : "Separate the voice"}
                </Button>
              </div>
            </>
          ) : (
            <Alert tone="warning" id="vocal-remover-support">
              {MESSAGES.cannotDecode}
            </Alert>
          )}
        </>
      )}

      {busy && (
        <div className="flex flex-col gap-2">
          <Progress value={progress} label="Separating the song" />
          <span id="vocal-remover-stage" className="text-sm text-fg-muted">
            {stage}
          </span>
          <div>
            <Button id="vocal-remover-cancel" variant="ghost" onClick={cancel}>
              Cancel
            </Button>
          </div>
        </div>
      )}
      {stopped && (
        <Alert tone="warning" title="Stopped">
          <span id="vocal-remover-stopped">
            {result
              ? "The files were not written. Choose a format again to write them."
              : "Nothing was kept. Press Retry to start again."}
          </span>
        </Alert>
      )}
      {error && (
        <p className="text-sm text-danger-text" role="alert" id="vocal-remover-error">
          {error}
        </p>
      )}

      {result && result.voiceDb < LITTLE_VOICE_DB && (
        <Alert tone="warning" id="vocal-remover-little-voice">
          {MESSAGES.littleVoice}
        </Alert>
      )}
      {result && (
        <div className="grid gap-4 sm:grid-cols-2" id="vocal-remover-listen">
          {ORDER.map((stem) => (
            <div key={stem} className="flex flex-col gap-1">
              <span className="text-sm font-medium">{STEMS[stem].label}</span>
              {/* biome-ignore lint/a11y/useMediaCaption: the visitor's own song has no captions to offer. */}
              <audio
                id={`vocal-remover-${stem}`}
                aria-label={STEMS[stem].label}
                src={urls[stem] ?? undefined}
                controls
                preload="none"
                className="w-full"
              />
            </div>
          ))}
        </div>
      )}
      {result && files && source && (
        <FileResultList label="Separated song">
          {ORDER.map((stem) => {
            const name = outputName(source.file.name, stem, files.output);
            return (
              <FileResult
                key={stem}
                name={name}
                meta={`${STEMS[stem].label}, ${formatTime(result.seconds)}, ${SPECTRUM.sampleRate} Hz, ${result.channels === 1 ? "mono" : "stereo"}, ${formatSize(files[stem].size)}`}
                state="done"
                icon="video-audio"
                actions={
                  <Button
                    size="sm"
                    aria-label={`Download ${name}`}
                    onClick={() => saveFile(files[stem], name, { type: files[stem].type })}
                  >
                    Download
                  </Button>
                }
              />
            );
          })}
        </FileResultList>
      )}
    </div>
  );
}
