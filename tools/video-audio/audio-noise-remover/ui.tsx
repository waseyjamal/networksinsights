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
  type AudioDecoderConfigLike,
  checkFile,
  checkLength,
  checkStrength,
  formatSeconds,
  formatSize,
  isPcm,
  type Job,
  type JobResult,
  LIMITS,
  LITTLE_VOICE,
  MESSAGES,
  OUTPUTS,
  type OutputId,
  outputName,
  type Probe,
  type Report,
  RNNOISE,
  STRENGTH,
} from "./logic";

// The workspace of Audio Noise Remover. Choosing a recording starts the worker, which reads its
// headers; this page asks the browser, with WebCodecs, whether it decodes the sound and which of
// AAC and Opus it can encode at 48 kHz, and offers only those besides WAV. RNNoise loads in the
// worker only when the visitor presses the button (ADR 0083). The original and the cleaned sound
// play here from object URLs, revoked when they are replaced.

const client = createWorkerClient<Job, JobResult>(
  () => new Worker(new URL("./worker.ts", import.meta.url), { type: "module" }),
);

const ACCEPT =
  "audio/wav,audio/x-wav,audio/mp4,audio/x-m4a,audio/ogg,audio/opus,audio/webm,.wav,.m4a,.ogg,.oga,.opus,.webm,.weba";

async function ask(check: () => Promise<{ supported?: boolean }>): Promise<boolean> {
  try {
    return (await check()).supported === true;
  } catch {
    return false;
  }
}

async function canDecode(codec: string | null, config: AudioDecoderConfigLike | null) {
  if (isPcm(codec)) return true;
  if (!config || typeof AudioDecoder === "undefined") return false;
  return ask(() => AudioDecoder.isConfigSupported(config as AudioDecoderConfig));
}

async function outputsFor(probe: Probe): Promise<OutputId[]> {
  const found: OutputId[] = ["wav"];
  if (typeof AudioEncoder === "undefined") return found;
  const config = (codec: string) => ({
    codec,
    sampleRate: RNNOISE.sampleRate,
    numberOfChannels: Math.min(2, probe.channels),
    bitrate: 128_000,
  });
  if (await ask(() => AudioEncoder.isConfigSupported(config("mp4a.40.2")))) found.push("m4a");
  if (await ask(() => AudioEncoder.isConfigSupported(config("opus")))) found.push("ogg");
  return found;
}

/** An object URL for a blob while it is shown, revoked when it changes or the page leaves. */
function useObjectUrl(blob: Blob | null): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!blob) {
      setUrl(null);
      return;
    }
    const made = URL.createObjectURL(blob);
    setUrl(made);
    return () => URL.revokeObjectURL(made);
  }, [blob]);
  return url;
}

interface Source {
  file: File;
  probe: Probe;
  decodable: boolean;
  outputs: OutputId[];
}

interface Cleaned extends Report {
  blob: Blob;
  name: string;
}

/**
 * Reads a recording's headers. Right after Cancel, the worker may still be ending the cancelled
 * job; if the worker client has to terminate it, a job sent meanwhile stops too (WorkerStopped),
 * and is sent once more to the new worker.
 */
async function probe(file: File): Promise<JobResult> {
  try {
    return await client.run({ kind: "probe", file });
  } catch (caught) {
    if (!(caught instanceof WorkerJobError && caught.causeName === "WorkerStopped")) throw caught;
    return client.run({ kind: "probe", file });
  }
}

const failure = (caught: unknown, fallback: string) =>
  caught instanceof WorkerJobError && caught.expected ? caught.message : fallback;
const number = (text: string) => (text.trim() === "" ? Number.NaN : Number(text));
const channelText = (channels: number) => (channels === 1 ? "mono" : `${channels} channels`);

export default function ToolUi() {
  const [source, setSource] = useState<Source | null>(null);
  const [fileError, setFileError] = useState("");
  const [strength, setStrength] = useState(String(STRENGTH.default));
  const [output, setOutputId] = useState<OutputId>("wav");
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const [stage, setStage] = useState("");
  const [error, setError] = useState("");
  const [stopped, setStopped] = useState(false);
  const [result, setResult] = useState<Cleaned | null>(null);
  const job = useRef<AbortController | null>(null);
  const originalUrl = useObjectUrl(source?.file ?? null);
  const cleanedUrl = useObjectUrl(result?.blob ?? null);

  useEffect(() => () => job.current?.abort(), []);

  const problem = checkStrength(number(strength));

  const stopJob = () => {
    job.current?.abort();
    job.current = null;
  };

  const open = async (files: File[]) => {
    const file = files[0];
    if (!file) return;
    stopJob();
    setBusy(false);
    setResult(null);
    setError("");
    setStopped(false);
    setSource(null);
    const refused = checkFile(file);
    if (refused) {
      setFileError(`${file.name}: ${refused}`);
      return;
    }
    try {
      const answer = await probe(file);
      if (answer.kind !== "probe") return;
      const tooLong = checkLength(answer.probe.durationSeconds);
      if (tooLong) {
        setFileError(`${file.name}: ${tooLong}`);
        return;
      }
      const decodable = await canDecode(answer.probe.codec, answer.probe.decoderConfig);
      const outputs = await outputsFor(answer.probe);
      setFileError("");
      setSource({ file, probe: answer.probe, decodable, outputs });
      setOutputId("wav");
    } catch (caught) {
      setFileError(`${file.name}: ${failure(caught, MESSAGES.unreadable)}`);
    }
  };

  const clean = async () => {
    if (!source) return;
    setResult(null);
    setStopped(false);
    if (problem) {
      setError(problem);
      return;
    }
    setError("");
    stopJob();
    const controller = new AbortController();
    job.current = controller;
    setBusy(true);
    setProgress(0);
    setStage("Starting");
    try {
      const done = await client.run(
        { kind: "clean", file: source.file, strength: number(strength), output },
        {
          signal: controller.signal,
          onProgress: ({ done, total, stage }) => {
            setProgress(total > 0 ? Math.round((done / total) * 100) : 0);
            if (stage) setStage(stage);
          },
        },
      );
      if (done.kind === "clean") {
        setResult({ ...done, name: outputName(source.file.name, output) });
      }
    } catch (caught) {
      if (controller.signal.aborted) return;
      setError(failure(caught, MESSAGES.failed));
    } finally {
      if (job.current === controller) {
        job.current = null;
        setBusy(false);
      }
    }
  };

  const cancel = () => {
    stopJob();
    setBusy(false);
    setStopped(true);
  };

  return (
    <div id="audio-noise-remover-workspace" className="flex flex-col gap-4">
      <Alert tone="info" title="Made for voice">
        <span id="audio-noise-remover-notes">
          It removes steady noise behind speech, such as a fan, an air conditioner, hiss or a
          computer's whir. Music, other voices and echo stay. RNNoise, about 3 MB, downloads only
          when you press the button.
        </span>
      </Alert>
      <Dropzone
        id="audio-noise-remover-file"
        accept={ACCEPT}
        multiple={false}
        disabled={busy}
        title="Drop a recording here"
        hint={`or click to choose. WAV, M4A, OGG or WebM, up to ${formatSize(LIMITS.maxInputBytes)} and 10 minutes`}
        onFiles={(files) => void open(files)}
      />
      {fileError && (
        <p className="text-sm text-danger-text" role="status" id="audio-noise-remover-file-error">
          {fileError}
        </p>
      )}

      {source && (
        <>
          <p className="text-sm text-fg-muted" id="audio-noise-remover-source">
            {source.file.name}: {formatSeconds(source.probe.durationSeconds)},{" "}
            {source.probe.sampleRate} Hz, {channelText(source.probe.channels)},{" "}
            {formatSize(source.file.size)}
          </p>
          {!source.decodable ? (
            <Alert tone="warning" id="audio-noise-remover-support">
              {MESSAGES.cannotDecode}
            </Alert>
          ) : (
            <>
              <div className="grid items-start gap-4 sm:grid-cols-2">
                <Input
                  id="audio-noise-remover-strength"
                  label="Strength (%)"
                  hint="100 removes the most; lower keeps some of the room's sound"
                  type="number"
                  min={STRENGTH.min}
                  max={STRENGTH.max}
                  step={1}
                  value={strength}
                  error={problem}
                  disabled={busy}
                  onChange={(event) => setStrength(event.target.value)}
                />
                <Select
                  id="audio-noise-remover-output"
                  label="Save as"
                  hint="48 kHz. Only the formats your browser can write are listed"
                  value={output}
                  disabled={busy}
                  onChange={(event) => setOutputId(event.target.value as OutputId)}
                >
                  {source.outputs.map((key) => (
                    <option key={key} value={key}>
                      {OUTPUTS[key].label}
                    </option>
                  ))}
                </Select>
              </div>
              <div className="ni-workspace__actions">
                <Button
                  id="audio-noise-remover-run"
                  variant="primary"
                  loading={busy}
                  onClick={() => void clean()}
                >
                  {stopped ? "Retry" : "Remove noise"}
                </Button>
              </div>
            </>
          )}
        </>
      )}

      {busy && (
        <div className="flex flex-col gap-2">
          <Progress value={progress} label="Removing noise" />
          <span id="audio-noise-remover-stage" className="text-sm text-fg-muted">
            {stage}
          </span>
          <div>
            <Button id="audio-noise-remover-cancel" variant="ghost" onClick={cancel}>
              Cancel
            </Button>
          </div>
        </div>
      )}
      {stopped && (
        <Alert tone="warning" title="Stopped">
          <span id="audio-noise-remover-stopped">
            Nothing was kept. Press Retry to start again.
          </span>
        </Alert>
      )}
      {error && (
        <p className="text-sm text-danger-text" role="alert">
          {error}
        </p>
      )}

      {result && (
        <>
          {result.voicePercent < LITTLE_VOICE && (
            <Alert tone="warning" id="audio-noise-remover-little-voice">
              {MESSAGES.littleVoice}
            </Alert>
          )}
          <div className="grid gap-4 sm:grid-cols-2" id="audio-noise-remover-listen">
            {originalUrl && (
              <div className="flex flex-col gap-1">
                <span className="text-sm font-medium">Before</span>
                {/* biome-ignore lint/a11y/useMediaCaption: the visitor's own recording has no captions to offer. */}
                <audio
                  id="audio-noise-remover-before"
                  aria-label="The original recording"
                  src={originalUrl}
                  controls
                  preload="metadata"
                  className="w-full"
                />
              </div>
            )}
            {cleanedUrl && (
              <div className="flex flex-col gap-1">
                <span className="text-sm font-medium">After</span>
                {/* biome-ignore lint/a11y/useMediaCaption: the visitor's own recording has no captions to offer. */}
                <audio
                  id="audio-noise-remover-after"
                  aria-label="The cleaned recording"
                  src={cleanedUrl}
                  controls
                  preload="metadata"
                  className="w-full"
                />
              </div>
            )}
          </div>
          <FileResultList label="Cleaned recording">
            <FileResult
              name={result.name}
              meta={`${formatSeconds(result.seconds)}, ${RNNOISE.sampleRate} Hz, ${channelText(result.channels)}, voice heard in ${result.voicePercent}% of it, ${formatSize(result.blob.size)}`}
              state="done"
              icon="video-audio"
              actions={
                <Button
                  size="sm"
                  aria-label={`Download ${result.name}`}
                  onClick={() => saveFile(result.blob, result.name, { type: result.blob.type })}
                >
                  Download
                </Button>
              }
            />
          </FileResultList>
        </>
      )}
    </div>
  );
}
