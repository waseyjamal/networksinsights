import { Alert, Button, Select, StatGrid, Switch, saveFile } from "@ui";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  addPeak,
  channelsText,
  clipName,
  clockText,
  constraintsFor,
  decibels,
  decibelText,
  GUIDES,
  guideFor,
  guideReady,
  type Input,
  latencyText,
  levels,
  loudest,
  MAX_CLIP_SECONDS,
  MESSAGES,
  meterPercent,
  microphoneName,
  NO_SOUND,
  onOffText,
  type PeakSample,
  PROCESSING,
  type Problem,
  type Processing,
  problemOf,
  recorderFormat,
  SOUND_START_MS,
  sampleRateText,
  waveColumns,
} from "./logic";

// The workspace of Microphone Test. Nothing happens until the visitor presses Start microphone;
// then the browser asks them. The sound goes from the microphone to an AnalyserNode on this page
// and nowhere else: the level and the waveform are measured from its samples, and nothing is sent.
// A test clip is recorded only when the visitor asks, kept in the tab's memory, and saved only by
// them. The microphone stops on Stop, on leaving the page, and when the workspace closes.

type Phase = "idle" | "starting" | "live" | "error";

interface Microphone {
  id: string;
  label: string;
}

interface Facts {
  name: string;
  sampleRate: string;
  channels: string;
  latency: string;
  processing: Record<Processing, string>;
}

interface Reading {
  now: number;
  loudest: number;
  ready: boolean;
}

interface Clip {
  url: string;
  blob: Blob;
  name: string;
  mime: string;
  seconds: number;
}

const DEFAULT_INPUT: Input = {
  echoCancellation: true,
  noiseSuppression: true,
  autoGainControl: true,
};
const QUIET: Reading = { now: 0, loudest: 0, ready: false };

/** The colours of the drawing, from the design tokens of the current theme. */
function palette() {
  const style = getComputedStyle(document.documentElement);
  const token = (name: string, fallback: string) => style.getPropertyValue(name).trim() || fallback;
  return {
    wave: token("--color-brand", "#4f46e5"),
    axis: token("--color-border", "#d4d4d8"),
    good: token("--color-success", "#16a34a"),
    warn: token("--color-warning", "#d97706"),
    loud: token("--color-danger", "#dc2626"),
  };
}

export default function ToolUi() {
  const canvas = useRef<HTMLCanvasElement>(null);
  const stream = useRef<MediaStream | null>(null);
  const context = useRef<AudioContext | null>(null);
  const analyser = useRef<AnalyserNode | null>(null);
  const recorder = useRef<MediaRecorder | null>(null);
  const peaks = useRef<PeakSample[]>([]);
  const frame = useRef(0);
  const timer = useRef(0);
  const recordTimer = useRef(0);
  const soundTimer = useRef(0);
  const colours = useRef<ReturnType<typeof palette> | null>(null);
  const clipUrl = useRef("");
  const [phase, setPhase] = useState<Phase>("idle");
  const [problem, setProblem] = useState<Problem | null>(null);
  const [input, setInput] = useState<Input>(DEFAULT_INPUT);
  const [microphones, setMicrophones] = useState<Microphone[]>([]);
  const [microphoneId, setMicrophoneId] = useState("");
  const [facts, setFacts] = useState<Facts | null>(null);
  const [reading, setReading] = useState<Reading>(QUIET);
  const [recording, setRecording] = useState(false);
  const [recorded, setRecorded] = useState(0);
  const [clip, setClip] = useState<Clip | null>(null);
  const [cannotRecord, setCannotRecord] = useState(false);
  const [saved, setSaved] = useState("");
  // Whether the browser runs sound on the page: null while it is starting.
  const [measurable, setMeasurable] = useState<boolean | null>(null);

  const dropClip = useCallback(() => {
    if (clipUrl.current) URL.revokeObjectURL(clipUrl.current);
    clipUrl.current = "";
    setClip(null);
    setSaved("");
  }, []);

  const finishRecording = useCallback(() => {
    window.clearInterval(recordTimer.current);
    if (recorder.current && recorder.current.state !== "inactive") recorder.current.stop();
    recorder.current = null;
    setRecording(false);
  }, []);

  const release = useCallback(() => {
    finishRecording();
    window.cancelAnimationFrame(frame.current);
    window.clearInterval(timer.current);
    window.clearTimeout(soundTimer.current);
    for (const track of stream.current?.getTracks() ?? []) {
      track.onended = null;
      track.stop();
    }
    stream.current = null;
    analyser.current = null;
    void context.current?.close().catch(() => undefined);
    context.current = null;
    peaks.current = [];
  }, [finishRecording]);

  useEffect(() => {
    const leave = () => {
      release();
      dropClip();
    };
    window.addEventListener("pagehide", leave);
    return () => {
      window.removeEventListener("pagehide", leave);
      leave();
    };
  }, [release, dropClip]);

  const fail = (reason: Problem) => {
    release();
    setProblem(reason);
    setFacts(null);
    setPhase("error");
  };

  const listMicrophones = async (track: MediaStreamTrack) => {
    const devices = await navigator.mediaDevices.enumerateDevices();
    const found = devices
      .filter((device) => device.kind === "audioinput")
      .map((device, index) => ({
        id: device.deviceId,
        label: microphoneName(device.label, index),
      }));
    setMicrophones(found);
    const id = track.getSettings().deviceId ?? "";
    setMicrophoneId(id);
    return found.find((one) => one.id === id)?.label ?? microphoneName(track.label, 0);
  };

  /** Draws the waveform of the latest samples, and the level bar under it. */
  const draw = (samples: Float32Array, peak: number) => {
    const element = canvas.current;
    const paint = element?.getContext("2d");
    const theme = colours.current;
    if (!element || !paint || !theme) return;
    const ratio = window.devicePixelRatio || 1;
    const width = Math.max(1, Math.round(element.clientWidth * ratio));
    const height = Math.max(1, Math.round(element.clientHeight * ratio));
    if (element.width !== width || element.height !== height) {
      element.width = width;
      element.height = height;
    }
    const bar = Math.round(10 * ratio);
    const wave = height - bar - Math.round(6 * ratio);
    const middle = wave / 2;
    paint.clearRect(0, 0, width, height);
    paint.fillStyle = theme.axis;
    paint.fillRect(0, Math.round(middle), width, Math.max(1, Math.round(ratio)));
    // One column every two CSS pixels, filled as one path: a single paint per frame.
    const columns = waveColumns(samples, Math.floor(width / ratio / 2));
    const step = width / Math.max(1, columns.length);
    paint.beginPath();
    columns.forEach(([low, high], index) => {
      const top = middle - high * middle;
      const size = Math.max(ratio, (high - low) * middle);
      paint.rect(index * step, top, Math.max(1, step - ratio / 2), size);
    });
    paint.fillStyle = theme.wave;
    paint.fill();
    const guide = guideFor(peak);
    paint.fillStyle = theme.axis;
    paint.fillRect(0, height - bar, width, bar);
    paint.fillStyle = guide === "loud" ? theme.loud : guide === "good" ? theme.good : theme.warn;
    paint.fillRect(0, height - bar, (width * meterPercent(decibels(peak))) / 100, bar);
  };

  const listen = (opened: MediaStream) => {
    const audio = new AudioContext();
    context.current = audio;
    // A browser that cannot play sound (Firefox with no sound output) keeps the context suspended,
    // and every sample then reads as silence: the page says it cannot measure instead.
    const settle = () => {
      if (context.current === audio) setMeasurable(audio.state === "running");
    };
    audio.onstatechange = settle;
    if (audio.state === "running") setMeasurable(true);
    void audio.resume().then(settle, () => undefined);
    soundTimer.current = window.setTimeout(settle, SOUND_START_MS);
    const node = audio.createAnalyser();
    node.fftSize = 2048;
    audio.createMediaStreamSource(opened).connect(node);
    analyser.current = node;
    const samples = new Float32Array(node.fftSize);
    let latest = 0;
    let last = 0;
    const tick = (time: number) => {
      const current = analyser.current;
      if (!current) return;
      frame.current = window.requestAnimationFrame(tick);
      // About 30 readings a second: the analyser's 2048 samples last 43 ms at 48 kHz, longer than
      // the gap between readings, so no peak falls between two of them.
      if (time - last < 30) return;
      last = time;
      current.getFloatTimeDomainData(samples);
      latest = levels(samples).peak;
      peaks.current = addPeak(peaks.current, { time: performance.now(), peak: latest });
      draw(samples, latest);
    };
    frame.current = window.requestAnimationFrame(tick);
    return () => latest;
  };

  const start = async (deviceId: string, settings: Input) => {
    release();
    setProblem(null);
    setFacts(null);
    setReading(QUIET);
    setMeasurable(null);
    if (!navigator.mediaDevices?.getUserMedia) {
      fail("notSupported");
      return;
    }
    setPhase("starting");
    let opened: MediaStream;
    try {
      opened = await navigator.mediaDevices.getUserMedia(constraintsFor(settings, deviceId));
    } catch (caught) {
      fail(problemOf(caught instanceof DOMException ? caught.name : ""));
      return;
    }
    const track = opened.getAudioTracks()[0];
    if (!track) {
      for (const one of opened.getTracks()) one.stop();
      fail("failed");
      return;
    }
    stream.current = opened;
    track.onended = () => fail("ended");
    colours.current = palette();
    // Without Web Audio the microphone still works: its facts show and a clip still records.
    let now: () => number = () => 0;
    if (typeof AudioContext === "undefined") {
      setMeasurable(false);
    } else {
      try {
        now = listen(opened);
      } catch {
        fail("failed");
        return;
      }
    }
    // The list of microphones can take a second or more to arrive (Firefox); the test starts
    // without it, with the track's own name until then.
    let name = microphoneName(track.label, 0);
    listMicrophones(track).then(
      (found) => {
        name = found;
      },
      () => {
        // Without the list the page keeps the track's own name and offers no choice.
      },
    );
    const read = () => {
      const reported = track.getSettings() as MediaTrackSettings & { latency?: number };
      setFacts({
        name,
        sampleRate: sampleRateText(reported.sampleRate),
        channels: channelsText(reported.channelCount),
        latency: latencyText(reported.latency),
        processing: {
          echoCancellation: onOffText(reported.echoCancellation as boolean | undefined),
          noiseSuppression: onOffText(reported.noiseSuppression),
          autoGainControl: onOffText(reported.autoGainControl),
        },
      });
      setReading({ now: now(), loudest: loudest(peaks.current), ready: guideReady(peaks.current) });
      colours.current = palette();
    };
    read();
    timer.current = window.setInterval(read, 250);
    setCannotRecord(
      typeof MediaRecorder === "undefined" ||
        !recorderFormat((type) => MediaRecorder.isTypeSupported(type)),
    );
    setPhase("live");
  };

  const stop = () => {
    release();
    setPhase("idle");
    setFacts(null);
    setReading(QUIET);
  };

  const record = () => {
    const opened = stream.current;
    if (!opened || typeof MediaRecorder === "undefined") return;
    const format = recorderFormat((type) => MediaRecorder.isTypeSupported(type));
    if (!format) {
      setCannotRecord(true);
      return;
    }
    dropClip();
    const chunks: Blob[] = [];
    let active: MediaRecorder;
    try {
      active = new MediaRecorder(opened, { mimeType: format.recorderType });
    } catch {
      setCannotRecord(true);
      return;
    }
    const began = performance.now();
    active.ondataavailable = (event) => {
      if (event.data.size > 0) chunks.push(event.data);
    };
    active.onstop = () => {
      const seconds = (performance.now() - began) / 1000;
      if (chunks.length === 0) return;
      const blob = new Blob(chunks, { type: format.mime });
      const url = URL.createObjectURL(blob);
      clipUrl.current = url;
      setClip({
        url,
        blob,
        name: clipName(new Date(), format.extension),
        mime: format.mime,
        seconds: Math.min(seconds, MAX_CLIP_SECONDS),
      });
    };
    recorder.current = active;
    active.start(250);
    setRecorded(0);
    setRecording(true);
    recordTimer.current = window.setInterval(() => {
      const seconds = (performance.now() - began) / 1000;
      setRecorded(seconds);
      if (seconds >= MAX_CLIP_SECONDS) finishRecording();
    }, 200);
  };

  const save = () => {
    if (!clip) return;
    const { filename } = saveFile(clip.blob, clip.name, { type: clip.mime });
    setSaved(`Saved ${filename}.`);
  };

  const change = (key: Processing, value: boolean) => {
    const next = { ...input, [key]: value };
    setInput(next);
    if (phase === "live") void start(microphoneId, next);
  };

  // The browser does not run sound here: no level, no waveform, no advice about silence.
  const unmeasured = measurable === false;
  // Until the browser says sound runs, a quiet reading could just mean it has not started.
  const levelText = (level: number) =>
    unmeasured ? "Not measured" : measurable ? decibelText(decibels(level)) : "…";
  const live = phase === "live";
  const guide = guideFor(reading.loudest);
  const stats = facts
    ? [
        {
          id: "level",
          label: "Level now",
          value: levelText(reading.now),
        },
        {
          id: "loudest",
          label: "Loudest, last 3 seconds",
          value: levelText(reading.loudest),
        },
        ...(facts.sampleRate
          ? [{ id: "sample-rate", label: "Sample rate", value: facts.sampleRate }]
          : []),
        ...(facts.channels ? [{ id: "channels", label: "Channels", value: facts.channels }] : []),
        ...(facts.latency
          ? [{ id: "latency", label: "Delay, as the browser says", value: facts.latency }]
          : []),
      ]
    : [];
  // Words go in a list, figures in the stat grid, whose large type suits short numbers.
  const about = facts
    ? [
        { id: "microphone", label: "Microphone", value: facts.name || "…" },
        ...(Object.keys(PROCESSING) as Processing[]).map((key) => ({
          id: key,
          label: `${PROCESSING[key]}, as the browser reports it`,
          value: facts.processing[key],
        })),
      ]
    : [];

  return (
    <div id="microphone-test-workspace" data-state={phase} className="grid gap-4">
      {phase === "idle" && (
        <Alert tone="info" title="Nothing is sent anywhere">
          Your browser asks before the microphone turns on. The sound stays on this page, a test
          clip is recorded only when you ask, and the microphone turns off when you press Stop
          microphone or leave the page.
        </Alert>
      )}

      {microphones.length > 1 && (
        <Select
          id="microphone-test-device"
          label="Microphone"
          value={microphoneId}
          onChange={(event) => void start(event.target.value, input)}
        >
          {microphones.map((one) => (
            <option key={one.id} value={one.id}>
              {one.label}
            </option>
          ))}
        </Select>
      )}

      <fieldset className="grid gap-2">
        <legend className="mb-1 text-sm font-medium">Processing to ask the browser for</legend>
        {(Object.keys(PROCESSING) as Processing[]).map((key) => (
          <Switch
            key={key}
            id={`microphone-test-${key}`}
            label={PROCESSING[key]}
            checked={input[key]}
            onChange={(event) => change(key, event.target.checked)}
          />
        ))}
      </fieldset>

      <div className="ni-workspace__actions">
        {live || phase === "starting" ? (
          <>
            <Button id="microphone-test-stop" onClick={stop}>
              Stop microphone
            </Button>
            {recording ? (
              <Button id="microphone-test-record-stop" variant="primary" onClick={finishRecording}>
                Stop recording
              </Button>
            ) : (
              <Button
                id="microphone-test-record"
                variant="primary"
                disabled={!live || cannotRecord}
                onClick={record}
              >
                {clip ? "Record again" : "Record a test clip"}
              </Button>
            )}
          </>
        ) : (
          <Button
            id="microphone-test-start"
            variant="primary"
            onClick={() => void start(microphoneId, input)}
          >
            {phase === "error" ? "Try again" : "Start microphone"}
          </Button>
        )}
      </div>

      {phase === "starting" && (
        <p className="text-sm text-fg-muted" role="status">
          Waiting for the microphone. If your browser asks, choose Allow.
        </p>
      )}

      {problem && (
        <Alert tone="warning" title="The microphone is not on" id="microphone-test-problem">
          {MESSAGES[problem]}
        </Alert>
      )}

      <canvas
        ref={canvas}
        id="microphone-test-wave"
        role="img"
        aria-label="The waveform of the sound your microphone hears, with its level as a bar below"
        hidden={!live || unmeasured}
        className="h-40 w-full rounded-md border border-border bg-surface-sunken"
      />

      {live && unmeasured && (
        <Alert tone="warning" title="The level cannot be measured" id="microphone-test-no-sound">
          {NO_SOUND}
        </Alert>
      )}

      {live && facts && (
        <>
          <p
            hidden={measurable !== true}
            id="microphone-test-guide"
            data-guide={reading.ready ? guide : "waiting"}
            className={`text-sm ${
              !reading.ready
                ? "text-fg-muted"
                : GUIDES[guide].tone === "success"
                  ? "text-success-text"
                  : "text-warning-text"
            }`}
          >
            {reading.ready ? GUIDES[guide].text : "Listening… speak normally for a few seconds."}
          </p>
          <div id="microphone-test-facts" className="grid gap-3">
            <dl className="grid gap-x-4 gap-y-1 text-sm sm:grid-cols-[auto_1fr]">
              {about.map((item) => (
                <div key={item.id} data-stat={item.id} className="contents">
                  <dt className="text-fg-muted">{item.label}</dt>
                  <dd>{item.value}</dd>
                </div>
              ))}
            </dl>
            <StatGrid items={stats} />
          </div>
          <p className="text-sm text-fg-muted">
            The switches say what this page asks for; the facts say what your browser reports it is
            doing. Some browsers and microphones ignore a request.
          </p>
        </>
      )}

      {recording && (
        <p className="text-sm" id="microphone-test-recording" role="status">
          Recording: {clockText(recorded)} of {clockText(MAX_CLIP_SECONDS)}
        </p>
      )}

      {live && cannotRecord && (
        <p className="text-sm text-fg-muted" id="microphone-test-no-recorder">
          This browser cannot record sound from a web page, so the test clip is not available. The
          level, the waveform and the facts still work.
        </p>
      )}

      {clip && (
        <div className="grid gap-2" id="microphone-test-clip">
          <p className="text-sm font-medium">Your test clip, {clockText(clip.seconds)} long</p>
          {/* biome-ignore lint/a11y/useMediaCaption: a clip of the visitor's own voice has no captions to offer. */}
          <audio controls src={clip.url} id="microphone-test-player" className="w-full" />
          <div className="ni-workspace__actions">
            <Button id="microphone-test-save" onClick={save}>
              Save the clip
            </Button>
          </div>
        </div>
      )}

      {saved && (
        <p className="text-sm text-fg-muted" id="microphone-test-saved" role="status">
          {saved}
        </p>
      )}
    </div>
  );
}
