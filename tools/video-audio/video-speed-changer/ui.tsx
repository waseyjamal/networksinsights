import {
  Alert,
  Button,
  createWorkerClient,
  Dropzone,
  FileResult,
  FileResultList,
  Progress,
  Select,
  saveFile,
  WorkerJobError,
} from "@ui";
import { useState } from "react";
import {
  AUDIO_BITRATE,
  AUDIO_CODEC_LABELS,
  AUDIO_RATE,
  type AudioCodecName,
  CONTAINERS,
  type Container,
  checkFile,
  DEFAULT_SPEED,
  decodesWithoutWebCodecs,
  ENCODER_CODECS,
  formatDuration,
  formatSize,
  isSpeed,
  type Job,
  type JobResult,
  LIMITS,
  MESSAGES,
  newDuration,
  outputChannels,
  outputName,
  type Probe,
  SOUND_LABELS,
  SOUNDS,
  type Sound,
  SPEEDS,
  type Speed,
  type Support,
  soundPlan,
  speedLabel,
  speedText,
} from "./logic";

// The workspace of Video Speed Changer. Choosing a video starts worker.ts, which reads what the
// file holds; this page then asks the browser, with WebCodecs, whether it can decode the sound and
// encode AAC or Opus, and offers to keep the sound only where it can. The picture needs no codec:
// it is copied. Mediabunny loads only with the worker (ADR 0061).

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

/** What this browser can do with the file's sound, asked here so it is the page's own answer. */
async function browserSupport(probe: Probe): Promise<Support> {
  const audio = probe.audio;
  if (!audio) return { decodeAudio: false, encode: [] };
  const config = audio.config;
  const decodeAudio =
    decodesWithoutWebCodecs(audio.codec) ||
    (typeof AudioDecoder !== "undefined" &&
      config !== null &&
      (await ask(() => AudioDecoder.isConfigSupported(config as unknown as AudioDecoderConfig))));
  const encode: AudioCodecName[] = [];
  if (typeof AudioEncoder !== "undefined") {
    for (const codec of ["aac", "opus"] as const) {
      const supported = await ask(() =>
        AudioEncoder.isConfigSupported({
          codec: ENCODER_CODECS[codec],
          sampleRate: AUDIO_RATE,
          numberOfChannels: outputChannels(audio.channels),
          bitrate: AUDIO_BITRATE,
        }),
      );
      if (supported) encode.push(codec);
    }
  }
  return { decodeAudio, encode };
}

interface Source {
  file: File;
  probe: Probe;
  support: Support;
}

interface Output {
  blob: Blob;
  name: string;
  durationMs: number;
  container: Container;
  hasSound: boolean;
  speed: Speed;
}

const failure = (caught: unknown, fallback: string) =>
  caught instanceof WorkerJobError && caught.expected ? caught.message : fallback;

export default function ToolUi() {
  const [source, setSource] = useState<Source | null>(null);
  const [fileError, setFileError] = useState("");
  const [speed, setSpeed] = useState<Speed>(DEFAULT_SPEED);
  const [sound, setSound] = useState<Sound>("keep");
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const [output, setOutput] = useState<Output | null>(null);
  const [error, setError] = useState("");

  const open = async (files: File[]) => {
    const file = files[0];
    if (!file) return;
    setOutput(null);
    setError("");
    setSource(null);
    const problem = checkFile(file);
    if (problem) {
      setFileError(`${file.name}: ${problem}`);
      return;
    }
    setBusy(true);
    try {
      const result = await client.run({ kind: "probe", file });
      if (result.kind === "probe") {
        const support = await browserSupport(result.probe);
        // Keep the pitch by default; where the sound cannot be kept, the only choice is to remove it.
        const canKeep = soundPlan(result.probe, support, "keep").kind === "process";
        setSound(canKeep ? "keep" : "remove");
        setSource({ file, probe: result.probe, support });
      }
      setFileError("");
    } catch (caught) {
      setFileError(`${file.name}: ${failure(caught, MESSAGES.unreadable)}`);
    } finally {
      setBusy(false);
    }
  };

  const plan = source ? soundPlan(source.probe, source.support, sound) : null;

  const change = async () => {
    if (!source || !plan || plan.kind === "unavailable") return;
    setOutput(null);
    setError("");
    setProgress(0);
    setBusy(true);
    const chosen = speed;
    try {
      const result = await client.run(
        {
          kind: "speed",
          file: source.file,
          speed: chosen,
          sound: plan.kind === "process" ? (sound === "tape" ? "tape" : "keep") : "remove",
          codec: plan.kind === "process" ? plan.codec : null,
        },
        {
          onProgress: ({ done, total }) =>
            setProgress(total ? Math.round((done / total) * 100) : 0),
        },
      );
      if (result.kind === "speed") {
        setOutput({
          blob: result.blob,
          name: outputName(source.file.name, chosen, result.container),
          durationMs: result.durationMs,
          container: result.container,
          hasSound: result.hasSound,
          speed: chosen,
        });
      }
    } catch (caught) {
      setError(failure(caught, MESSAGES.failed));
    } finally {
      setBusy(false);
    }
  };

  const probe = source?.probe;
  const canKeep = source
    ? soundPlan(source.probe, source.support, "keep").kind === "process"
    : false;

  const soundNote = (() => {
    if (!plan) return "";
    if (plan.kind === "none") return MESSAGES.noSound;
    if (plan.kind === "remove") {
      return canKeep ? "The new video will have no sound." : MESSAGES.soundUnavailable;
    }
    if (plan.kind === "unavailable") return MESSAGES.soundUnavailable;
    const codec = AUDIO_CODEC_LABELS[plan.codec];
    return sound === "tape"
      ? `The sound plays ${speed > 1 ? "faster and higher" : "slower and lower"}, like a tape, encoded again as ${codec}.`
      : `The sound plays ${speed > 1 ? "faster" : "slower"} at its own pitch, encoded again as ${codec}.`;
  })();

  return (
    <>
      <Alert tone="info" title="The picture is not re-encoded">
        Every frame is copied exactly as it is stored, with new timing, so the picture keeps its
        quality. Only the sound is processed again.
      </Alert>
      <Dropzone
        id="video-speed-changer-file"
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
          <p className="text-sm text-fg-muted" id="video-speed-changer-original">
            {`${source.file.name}: ${CONTAINERS[probe.container].label}, ${formatDuration(probe.durationSeconds)}, ${probe.width} × ${probe.height}, ${probe.audio ? "with sound" : "no sound"}`}
          </p>
          <div className="grid gap-4 sm:grid-cols-2">
            <Select
              id="video-speed-changer-speed"
              label="Speed"
              value={String(speed)}
              onChange={(event) => {
                const value = Number(event.target.value);
                if (isSpeed(value)) setSpeed(value);
                setOutput(null);
              }}
            >
              {SPEEDS.map((one) => (
                <option key={one} value={String(one)}>
                  {speedLabel(one)}
                </option>
              ))}
            </Select>
            {probe.audio && (
              <Select
                id="video-speed-changer-sound"
                label="Sound"
                value={sound}
                onChange={(event) => {
                  const value = SOUNDS.find((one) => one === event.target.value);
                  if (value) setSound(value);
                  setOutput(null);
                }}
              >
                {SOUNDS.map((one) => (
                  <option key={one} value={one} disabled={one !== "remove" && !canKeep}>
                    {SOUND_LABELS[one]}
                  </option>
                ))}
              </Select>
            )}
          </div>
          <p
            className="text-sm"
            id="video-speed-changer-plan"
            data-sound={plan?.kind ?? "none"}
            data-can-keep={String(canKeep)}
          >
            {`New length: ${formatDuration(newDuration(probe.durationSeconds, speed))} at ${speedText(speed)}. ${soundNote}`}
          </p>
          <div className="ni-workspace__actions">
            <Button
              variant="primary"
              loading={busy}
              disabled={plan?.kind === "unavailable"}
              onClick={() => void change()}
            >
              Change speed
            </Button>
          </div>
        </>
      )}

      {busy && source && <Progress value={progress} label="Changing the speed" />}
      {error && (
        <p className="text-sm text-danger-text" role="alert">
          {error}
        </p>
      )}

      {output && (
        <FileResultList label="Video at the new speed">
          <FileResult
            name={output.name}
            meta={`${speedText(output.speed)}, ${formatDuration(output.durationMs / 1000)}, ${output.hasSound ? "with sound" : "no sound"}, ${formatSize(output.blob.size)}`}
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
