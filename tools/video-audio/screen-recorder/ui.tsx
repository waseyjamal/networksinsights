import {
  Alert,
  Button,
  createWorkerClient,
  FileResult,
  FileResultList,
  Progress,
  Select,
  Switch,
  saveFile,
} from "@ui";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  AUDIO_BITS_PER_SECOND,
  CONTAINERS,
  type Container,
  displayProblem,
  formatClock,
  formatSize,
  type Job,
  type JobResult,
  LIMITS,
  MESSAGES,
  outputName,
  QUALITIES,
  type Quality,
  qualityLabel,
  recordableContainers,
  recordedMs,
  recorderType,
} from "./logic";

// The workspace of Screen Recorder. Start recording opens the browser's own picker; nothing is
// captured until the visitor chooses a screen, a window or a tab there. Their microphone is asked
// for only when they ticked it, after the picker (which needs the click's activation). The browser's
// MediaRecorder writes the recording into memory in one-second pieces; Stop, the browser's own
// "Stop sharing", or the 60-minute limit ends it. worker.ts then copies it into a file players can
// seek in (ADR 0061). Nothing is uploaded: the recording exists only in this tab until it is saved.

const client = createWorkerClient<Job, JobResult>(
  () => new Worker(new URL("./worker.ts", import.meta.url), { type: "module" }),
);

type Phase =
  | "checking"
  | "unsupported"
  | "idle"
  | "choosing"
  | "recording"
  | "paused"
  | "finishing"
  | "done"
  | "error";

type Notice = keyof typeof MESSAGES;

interface Span {
  start: number;
  end: number | null;
}

interface Recording {
  blob: Blob;
  url: string;
  name: string;
  container: Container;
  durationMs: number;
  hasAudio: boolean;
}

const stopAll = (stream: MediaStream | null) => {
  for (const track of stream?.getTracks() ?? []) track.stop();
};

export default function ToolUi() {
  const preview = useRef<HTMLVideoElement>(null);
  const display = useRef<MediaStream | null>(null);
  const microphone = useRef<MediaStream | null>(null);
  const mixer = useRef<AudioContext | null>(null);
  const recorder = useRef<MediaRecorder | null>(null);
  const chunks = useRef<Blob[]>([]);
  const spans = useRef<Span[]>([]);
  const timer = useRef(0);
  const [phase, setPhase] = useState<Phase>("checking");
  // Until the browser is checked (the page is first drawn on the server), both formats are listed
  // and Start waits, so the options do not appear late and move the page.
  const [containers, setContainers] = useState<Container[]>(["mp4", "webm"]);
  const [container, setContainer] = useState<Container>("mp4");
  const [quality, setQuality] = useState<Quality>("standard");
  const [screenSound, setScreenSound] = useState(true);
  const [withMicrophone, setWithMicrophone] = useState(false);
  const [notices, setNotices] = useState<Notice[]>([]);
  const [problem, setProblem] = useState<Notice | null>(null);
  const [elapsedMs, setElapsedMs] = useState(0);
  const [bytes, setBytes] = useState(0);
  const [progress, setProgress] = useState(0);
  const [recording, setRecording] = useState<Recording | null>(null);
  const [saved, setSaved] = useState(false);

  // What this browser can do, read after the page loads (the island is also rendered on the server).
  useEffect(() => {
    if (!navigator.mediaDevices?.getDisplayMedia) {
      setProblem("notSupported");
      setPhase("unsupported");
      return;
    }
    const supported =
      typeof MediaRecorder === "undefined"
        ? []
        : recordableContainers((type) => MediaRecorder.isTypeSupported(type));
    if (supported.length === 0) {
      setProblem("noRecorder");
      setPhase("unsupported");
      return;
    }
    setContainers(supported);
    setContainer(supported[0] ?? "mp4");
    setPhase("idle");
  }, []);

  const release = useCallback(() => {
    window.clearInterval(timer.current);
    stopAll(display.current);
    stopAll(microphone.current);
    display.current = null;
    microphone.current = null;
    void mixer.current?.close();
    mixer.current = null;
    if (preview.current) preview.current.srcObject = null;
  }, []);

  useEffect(
    () => () => {
      if (recorder.current && recorder.current.state !== "inactive") {
        recorder.current.onstop = null;
        recorder.current.stop();
      }
      release();
    },
    [release],
  );

  useEffect(
    () => () => {
      if (recording) URL.revokeObjectURL(recording.url);
    },
    [recording],
  );

  // Leaving the page would lose a recording that is running or not yet saved.
  const unsaved =
    phase === "recording" ||
    phase === "paused" ||
    phase === "finishing" ||
    (phase === "done" && !saved);
  useEffect(() => {
    if (!unsaved) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [unsaved]);

  const note = (notice: Notice) =>
    setNotices((list) => (list.includes(notice) ? list : [...list, notice]));

  const finish = async (type: string, chosen: Container, withSound: boolean) => {
    const now = performance.now();
    const durationMs = recordedMs(spans.current, now);
    release();
    const raw = new Blob(chunks.current, { type });
    chunks.current = [];
    recorder.current = null;
    if (raw.size === 0) {
      setProblem("empty");
      setPhase("error");
      return;
    }
    setPhase("finishing");
    setProgress(0);
    const name = outputName(new Date(), chosen);
    let result: Omit<Recording, "url" | "name"> = {
      blob: raw,
      container: chosen,
      durationMs,
      hasAudio: withSound,
    };
    try {
      const tidy = await client.run(
        { kind: "tidy", blob: raw, container: chosen },
        {
          onProgress: ({ done, total }) =>
            setProgress(total ? Math.round((done / total) * 100) : 0),
        },
      );
      result = {
        blob: tidy.blob,
        container: chosen,
        durationMs: tidy.durationMs,
        hasAudio: tidy.hasAudio,
      };
    } catch {
      note("notTidied");
    }
    setSaved(false);
    setRecording({ ...result, name, url: URL.createObjectURL(result.blob) });
    setPhase("done");
  };

  const stop = () => {
    const active = recorder.current;
    if (active && active.state !== "inactive") active.stop();
  };

  const tick = () => {
    const ms = recordedMs(spans.current, performance.now());
    setElapsedMs(ms);
    if (ms >= LIMITS.maxSeconds * 1000) {
      note("limit");
      stop();
    }
  };

  const start = async () => {
    setNotices([]);
    setProblem(null);
    setElapsedMs(0);
    setBytes(0);
    setRecording(null);
    setPhase("choosing");

    let screen: MediaStream;
    try {
      screen = await navigator.mediaDevices.getDisplayMedia({
        video: { frameRate: { ideal: 30 } },
        audio: screenSound,
        // Chrome and Edge: leave this tab out of the picker, and offer the system's sound.
        selfBrowserSurface: "exclude",
        systemAudio: screenSound ? "include" : "exclude",
      } as DisplayMediaStreamOptions);
    } catch (caught) {
      const reason = displayProblem(caught instanceof DOMException ? caught.name : "");
      if (reason === "notShared") {
        note("notShared");
        setPhase("idle");
      } else {
        setProblem(reason);
        setPhase("error");
      }
      return;
    }
    display.current = screen;
    const video = screen.getVideoTracks()[0];
    if (!video) {
      release();
      setProblem("empty");
      setPhase("error");
      return;
    }
    if (screenSound && screen.getAudioTracks().length === 0) note("noScreenSound");

    if (withMicrophone) {
      try {
        microphone.current = await navigator.mediaDevices.getUserMedia({
          audio: { echoCancellation: true, noiseSuppression: true },
          video: false,
        });
      } catch {
        note("microphoneDenied");
      }
    }

    // MediaRecorder records one sound track: two (the screen's and the microphone) are mixed first.
    const sounds = [...screen.getAudioTracks(), ...(microphone.current?.getAudioTracks() ?? [])];
    let sound: MediaStreamTrack | undefined = sounds[0];
    if (sounds.length > 1) {
      const context = new AudioContext();
      const destination = context.createMediaStreamDestination();
      for (const track of sounds)
        context.createMediaStreamSource(new MediaStream([track])).connect(destination);
      mixer.current = context;
      sound = destination.stream.getAudioTracks()[0];
    }

    const chosen = containers.includes(container) ? container : (containers[0] ?? "mp4");
    const type = recorderType(
      chosen,
      (candidate) => MediaRecorder.isTypeSupported(candidate),
      sound !== undefined,
    );
    let active: MediaRecorder;
    try {
      active = new MediaRecorder(new MediaStream(sound ? [video, sound] : [video]), {
        ...(type ? { mimeType: type } : {}),
        videoBitsPerSecond: QUALITIES[quality].videoBitsPerSecond,
        audioBitsPerSecond: AUDIO_BITS_PER_SECOND,
      });
    } catch {
      release();
      setProblem("failed");
      setPhase("error");
      return;
    }
    recorder.current = active;
    chunks.current = [];
    active.ondataavailable = (event) => {
      if (event.data.size === 0) return;
      chunks.current.push(event.data);
      setBytes((total) => total + event.data.size);
    };
    active.onstop = () =>
      void finish(active.mimeType || type || CONTAINERS[chosen].mime, chosen, sound !== undefined);
    active.onerror = () => {
      setProblem("failed");
      stop();
    };
    // The browser's own "Stop sharing" ends the recording, as Stop does.
    video.addEventListener("ended", stop);

    if (preview.current) {
      preview.current.srcObject = screen;
      void preview.current.play().catch(() => {});
    }
    active.start(1000);
    spans.current = [{ start: performance.now(), end: null }];
    timer.current = window.setInterval(tick, 250);
    setPhase("recording");
  };

  const pause = () => {
    const active = recorder.current;
    if (active?.state !== "recording") return;
    active?.pause();
    const last = spans.current.at(-1);
    if (last && last.end === null) last.end = performance.now();
    setPhase("paused");
  };

  const resume = () => {
    const active = recorder.current;
    if (active?.state !== "paused") return;
    active?.resume();
    spans.current.push({ start: performance.now(), end: null });
    setPhase("recording");
  };

  const busy = phase === "recording" || phase === "paused";
  const options = phase === "checking" || phase === "idle" || phase === "done" || phase === "error";

  return (
    <div id="screen-recorder-workspace" data-state={phase} className="grid gap-4">
      {(phase === "checking" || phase === "idle") && (
        <Alert tone="info" title="Nothing is uploaded">
          Your browser asks what to share, and shows that it is sharing. The recording stays in this
          tab until you save it.
        </Alert>
      )}

      {problem && (
        <Alert
          tone={phase === "unsupported" ? "info" : "warning"}
          title={
            phase === "unsupported"
              ? "Screen recording is not available here"
              : "Nothing was recorded"
          }
          id="screen-recorder-problem"
        >
          {MESSAGES[problem]}
        </Alert>
      )}

      {options && containers.length > 0 && (
        <>
          <div className="grid gap-4 sm:grid-cols-2">
            <Select
              id="screen-recorder-format"
              label="Format"
              hint={containers.length === 1 ? "The only format this browser records." : undefined}
              value={container}
              onChange={(event) => setContainer(event.target.value as Container)}
            >
              {containers.map((value) => (
                <option key={value} value={value}>
                  {CONTAINERS[value].label}
                </option>
              ))}
            </Select>
            <Select
              id="screen-recorder-quality"
              label="Quality"
              value={quality}
              onChange={(event) => setQuality(event.target.value as Quality)}
            >
              {(Object.keys(QUALITIES) as Quality[]).map((value) => (
                <option key={value} value={value}>
                  {qualityLabel(value, screenSound || withMicrophone)}
                </option>
              ))}
            </Select>
          </div>
          <Switch
            id="screen-recorder-screen-sound"
            label="Record the sound of the tab or screen, where the browser shares it"
            checked={screenSound}
            onChange={(event) => setScreenSound(event.target.checked)}
          />
          <Switch
            id="screen-recorder-microphone"
            label="Add my microphone, to talk over the recording"
            checked={withMicrophone}
            onChange={(event) => setWithMicrophone(event.target.checked)}
          />
          <div className="ni-workspace__actions">
            <Button
              id="screen-recorder-start"
              variant="primary"
              disabled={phase === "checking"}
              onClick={() => void start()}
            >
              {phase === "done" ? "Record again" : "Start recording"}
            </Button>
          </div>
        </>
      )}

      {phase === "choosing" && (
        <p className="text-sm text-fg-muted" role="status">
          Choose a screen, a window or a tab in your browser's window, then press Share.
        </p>
      )}

      {notices.length > 0 && (
        <Alert tone="info" title="Good to know" id="screen-recorder-notice">
          {notices.map((notice) => (
            <span key={notice} className="block">
              {MESSAGES[notice]}
            </span>
          ))}
        </Alert>
      )}

      <video
        ref={preview}
        id="screen-recorder-preview"
        aria-label="What is being recorded"
        muted
        playsInline
        hidden={!busy}
        className="w-full rounded-md border border-border bg-black"
        style={{ maxHeight: "20rem" }}
      />

      {busy && (
        <>
          <p className="text-lg font-semibold tabular-nums" id="screen-recorder-clock" role="timer">
            {phase === "paused" ? "Paused at " : "Recording "}
            {formatClock(elapsedMs / 1000)}, {formatSize(bytes)}
          </p>
          <div className="ni-workspace__actions">
            <Button id="screen-recorder-stop" variant="primary" onClick={stop}>
              Stop and finish
            </Button>
            {phase === "recording" ? (
              <Button id="screen-recorder-pause" onClick={pause}>
                Pause
              </Button>
            ) : (
              <Button id="screen-recorder-resume" onClick={resume}>
                Resume
              </Button>
            )}
          </div>
        </>
      )}

      {phase === "finishing" && <Progress value={progress} label="Finishing the recording" />}

      {phase === "done" && recording && (
        <>
          {/* biome-ignore lint/a11y/useMediaCaption: the visitor's own recording has no captions to offer. */}
          <video
            id="screen-recorder-result"
            aria-label="Your recording"
            src={recording.url}
            controls
            playsInline
            className="w-full rounded-md border border-border bg-black"
            style={{ maxHeight: "24rem" }}
          />
          <FileResultList label="Recording">
            <FileResult
              name={recording.name}
              meta={`${formatClock(recording.durationMs / 1000)}, ${recording.hasAudio ? "with sound" : "no sound"}, ${formatSize(recording.blob.size)}`}
              state="done"
              icon="video-audio"
              actions={
                <Button
                  size="sm"
                  id="screen-recorder-download"
                  aria-label={`Download ${recording.name}`}
                  onClick={() => {
                    saveFile(recording.blob, recording.name, {
                      type: CONTAINERS[recording.container].mime,
                    });
                    setSaved(true);
                  }}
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
