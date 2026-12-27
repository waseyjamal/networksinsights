import {
  MICROPHONE_MESSAGES,
  type MicrophoneProblem,
  microphoneProblem,
  SOUND_START_MS,
} from "@networksinsights/tool-sdk/microphone";
import { Alert, Button, Input, Select, Switch, useScreenOn } from "@ui";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  A4,
  type Advice,
  addHeard,
  adviceFor,
  BLOCK,
  centsText,
  type Heard,
  HOLD_MS,
  hertzOf,
  LISTEN,
  needleAt,
  noteName,
  PLUCK_SECONDS,
  pitchOf,
  pluck,
  readA4,
  steadyPitch,
  stringLabel,
  TUNINGS,
  type TuningId,
} from "./logic";

// The workspace of Guitar and Ukulele Tuner. Nothing listens until the visitor presses Start
// microphone and the browser has asked them. The sound goes from the microphone to an AnalyserNode
// on this page and nowhere else; nothing is recorded or sent. A string can also be played, to tune
// by ear without a microphone; the page does not listen while it plays one.

type Phase = "idle" | "starting" | "live" | "error";

/** Between two readings, in milliseconds. */
const EVERY_MS = 90;

const TONES = {
  "in-tune": "text-success-text",
  low: "text-warning-text",
  high: "text-warning-text",
} as const;

/** The scale from 50 cents low to 50 cents high, with the needle where the string is. */
function Meter({ advice }: { advice: Advice | null }) {
  return (
    <svg
      viewBox="0 0 100 26"
      className="h-28 w-full"
      role="img"
      aria-label="The scale, from 50 cents too low at the left to 50 cents too high at the right"
    >
      <rect x="45" y="2" width="10" height="16" className="fill-success-soft" />
      {[0, 10, 20, 30, 40, 50, 60, 70, 80, 90, 100].map((at) => (
        <line
          key={at}
          x1={at === 0 ? 0.3 : at === 100 ? 99.7 : at}
          x2={at === 0 ? 0.3 : at === 100 ? 99.7 : at}
          y1={at % 50 === 0 ? 4 : 10}
          y2="18"
          className="stroke-border-strong"
          strokeWidth="0.4"
        />
      ))}
      <g className="fill-fg-muted" fontSize="4.2">
        <text x="0" y="24.5">
          −50
        </text>
        <text x="50" y="24.5" textAnchor="middle">
          0
        </text>
        <text x="100" y="24.5" textAnchor="end">
          +50
        </text>
      </g>
      {advice && (
        <rect
          id="guitar-tuner-needle"
          x={needleAt(advice.cents) * 0.988}
          y="1"
          width="1.2"
          height="18"
          fill="currentColor"
          className={TONES[advice.state]}
        />
      )}
    </svg>
  );
}

export default function ToolUi() {
  const stream = useRef<MediaStream | null>(null);
  const listening = useRef<AudioContext | null>(null);
  const playing = useRef<AudioContext | null>(null);
  const source = useRef<AudioBufferSourceNode | null>(null);
  const timer = useRef(0);
  const soundTimer = useRef(0);
  const heard = useRef<Heard[]>([]);
  const deafUntil = useRef(0);
  const [phase, setPhase] = useState<Phase>("idle");
  const [problem, setProblem] = useState<MicrophoneProblem | null>(null);
  const [silent, setSilent] = useState(false);
  const [tuning, setTuning] = useState<TuningId>("guitar");
  const [a4Text, setA4Text] = useState<string>(String(A4.usual));
  const [chosen, setChosen] = useState<number | null>(null);
  const [advice, setAdvice] = useState<Advice | null>(null);
  const [tuned, setTuned] = useState<readonly number[]>([]);
  const [screenOn, setScreenOn] = useState(true);
  const [cannotPlay, setCannotPlay] = useState(false);
  const live = phase === "live";
  const screen = useScreenOn(screenOn && live);

  const a4 = readA4(a4Text);
  // What the reading loop uses, which outlives a render.
  const settings = useRef({ tuning, a4: a4 ?? A4.usual, chosen });
  settings.current = { tuning, a4: a4 ?? A4.usual, chosen };

  const forget = () => {
    heard.current = [];
    setAdvice(null);
  };

  const release = useCallback(() => {
    window.clearInterval(timer.current);
    window.clearTimeout(soundTimer.current);
    for (const track of stream.current?.getTracks() ?? []) {
      track.onended = null;
      track.stop();
    }
    stream.current = null;
    void listening.current?.close().catch(() => undefined);
    listening.current = null;
    heard.current = [];
  }, []);

  useEffect(() => {
    const leave = () => {
      release();
      void playing.current?.close().catch(() => undefined);
      playing.current = null;
    };
    window.addEventListener("pagehide", leave);
    return () => {
      window.removeEventListener("pagehide", leave);
      leave();
    };
  }, [release]);

  const fail = (reason: MicrophoneProblem) => {
    release();
    setAdvice(null);
    setProblem(reason);
    setPhase("error");
  };

  const listen = (opened: MediaStream) => {
    const audio = new AudioContext();
    listening.current = audio;
    // A browser that cannot play sound keeps the context suspended, and every sample then reads as
    // silence: the page says it cannot listen instead of waiting for a string for ever.
    const settle = () => {
      if (listening.current === audio) setSilent(audio.state !== "running");
    };
    void audio.resume().then(settle, () => undefined);
    soundTimer.current = window.setTimeout(settle, SOUND_START_MS);
    const node = audio.createAnalyser();
    node.fftSize = BLOCK;
    audio.createMediaStreamSource(opened).connect(node);
    const samples = new Float32Array(BLOCK);
    timer.current = window.setInterval(() => {
      const now = performance.now();
      if (now < deafUntil.current) return;
      node.getFloatTimeDomainData(samples);
      const pitch = pitchOf(samples, audio.sampleRate);
      if (!pitch) {
        const last = heard.current.at(-1);
        if (last && now - last.time > HOLD_MS) forget();
        return;
      }
      heard.current = addHeard(heard.current, { time: now, hz: pitch.hz });
      const steady = steadyPitch(heard.current);
      if (steady === null) return;
      const next = adviceFor(steady, settings.current, settings.current.chosen);
      setAdvice(next);
      const { string } = next;
      if (string === null) return;
      setTuned((done) => {
        if (next.state === "in-tune")
          return heard.current.length > 3 && !done.includes(string) ? [...done, string] : done;
        // A string that was in tune and is played off its note by more than a wobble is not any more.
        return Math.abs(next.cents) > 10 && Math.abs(next.cents) < 100 && done.includes(string)
          ? done.filter((one) => one !== string)
          : done;
      });
    }, EVERY_MS);
  };

  const start = async () => {
    release();
    setProblem(null);
    setSilent(false);
    setAdvice(null);
    if (!navigator.mediaDevices?.getUserMedia || typeof AudioContext === "undefined") {
      fail("notSupported");
      return;
    }
    setPhase("starting");
    try {
      const opened = await navigator.mediaDevices.getUserMedia(LISTEN);
      stream.current = opened;
      const track = opened.getAudioTracks()[0];
      if (!track) {
        fail("failed");
        return;
      }
      track.onended = () => fail("ended");
      listen(opened);
      setPhase("live");
    } catch (caught) {
      fail(microphoneProblem(caught instanceof DOMException ? caught.name : ""));
    }
  };

  const stop = () => {
    release();
    setAdvice(null);
    setSilent(false);
    setPhase("idle");
  };

  const play = (midi: number) => {
    if (typeof AudioContext === "undefined") {
      setCannotPlay(true);
      return;
    }
    playing.current ??= new AudioContext();
    const audio = playing.current;
    void audio.resume().catch(() => undefined);
    source.current?.stop();
    const samples = pluck(hertzOf(midi, a4 ?? A4.usual), audio.sampleRate, PLUCK_SECONDS);
    const buffer = audio.createBuffer(1, samples.length, audio.sampleRate);
    buffer.copyToChannel(samples, 0);
    const next = audio.createBufferSource();
    next.buffer = buffer;
    next.connect(audio.destination);
    next.start();
    source.current = next;
    // The microphone would hear the speaker and call it in tune.
    deafUntil.current = performance.now() + PLUCK_SECONDS * 1000 + 300;
    forget();
  };

  const choose = (index: number | null) => {
    setChosen(index);
    forget();
  };

  const { strings, flats }: { strings: readonly number[]; flats: boolean } = TUNINGS[tuning];

  return (
    <div id="guitar-tuner-workspace" data-state={phase} className="grid gap-4">
      <div className="grid items-start gap-4 sm:grid-cols-2">
        <Select
          id="guitar-tuner-tuning"
          label="Instrument and tuning"
          value={tuning}
          onChange={(event) => {
            setTuning(event.target.value as TuningId);
            setTuned([]);
            choose(null);
          }}
        >
          {(Object.keys(TUNINGS) as TuningId[]).map((id) => (
            <option key={id} value={id}>
              {TUNINGS[id].label}
            </option>
          ))}
        </Select>
        <Input
          id="guitar-tuner-a4"
          label="A4 in hertz"
          inputMode="decimal"
          value={a4Text}
          hint="440 unless you play with others who tune to something else"
          error={a4 === null ? `Type a number from ${A4.min} to ${A4.max}.` : undefined}
          onChange={(event) => {
            setA4Text(event.target.value);
            setTuned([]);
            forget();
          }}
        />
      </div>

      <div className="ni-workspace__actions">
        {live || phase === "starting" ? (
          <Button id="guitar-tuner-stop" onClick={stop}>
            Stop microphone
          </Button>
        ) : (
          <Button id="guitar-tuner-start" variant="primary" onClick={() => void start()}>
            Start microphone
          </Button>
        )}
      </div>

      {problem && (
        <Alert tone="warning" title="The microphone is not on" id="guitar-tuner-problem">
          {MICROPHONE_MESSAGES[problem]}
        </Alert>
      )}
      {live && silent && (
        <Alert tone="warning" title="The tuner cannot listen" id="guitar-tuner-no-sound">
          Your browser is not running sound on this page. This happens when the device has no
          working sound output, such as speakers or headphones. Connect one, then stop and start the
          microphone again.
        </Alert>
      )}

      <section
        id="guitar-tuner-reading"
        data-note={advice?.note ?? ""}
        data-tune={advice?.state ?? ""}
        aria-label="What the tuner hears"
        className="grid gap-2 rounded-md border border-border bg-surface-sunken p-4 text-center"
      >
        <p className={`text-5xl font-semibold ${advice ? TONES[advice.state] : "text-fg-muted"}`}>
          {advice?.note ?? "–"}
        </p>
        <p id="guitar-tuner-cents" className="text-sm text-fg-muted">
          {advice ? `${centsText(advice.cents)} cents` : "No string heard"}
        </p>
        <Meter advice={advice} />
        <p id="guitar-tuner-advice" className="min-h-6">
          {advice
            ? advice.text
            : live
              ? "Play one string and let it ring."
              : phase === "starting"
                ? "Waiting for the microphone. If your browser asks, choose Allow."
                : "Start the microphone, or play a string below and tune by ear."}
        </p>
        <p className="sr-only" role="status">
          {advice
            ? `${advice.note} ${advice.state === "in-tune" ? "in tune" : `too ${advice.state}`}`
            : ""}
        </p>
      </section>

      {strings.length > 0 ? (
        <fieldset className="grid gap-3">
          <legend className="mb-1 text-sm font-medium">Strings</legend>
          <div className="ni-workspace__actions">
            <Button
              size="sm"
              variant={chosen === null ? "primary" : "secondary"}
              aria-pressed={chosen === null}
              onClick={() => choose(null)}
            >
              Find the string for me
            </Button>
          </div>
          <ul id="guitar-tuner-strings" className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {strings.map((midi, index) => {
              const label = stringLabel(tuning, index);
              return (
                <li
                  key={label}
                  data-string={index}
                  data-tuned={tuned.includes(index)}
                  className="flex flex-wrap items-center gap-2"
                >
                  <Button
                    size="sm"
                    variant={chosen === index ? "primary" : "secondary"}
                    aria-pressed={chosen === index}
                    onClick={() => choose(index)}
                  >
                    {label}
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-label={`Play ${noteName(midi, flats)}`}
                    onClick={() => play(midi)}
                  >
                    Play
                  </Button>
                  {tuned.includes(index) && (
                    <span className="text-sm text-success-text">In tune</span>
                  )}
                </li>
              );
            })}
          </ul>
        </fieldset>
      ) : (
        <p className="text-sm text-fg-muted">
          Any single note is named, with its distance from the nearest one in equal temperament.
        </p>
      )}
      {cannotPlay && (
        <p className="text-sm text-danger-text" role="alert">
          This browser cannot play a sound from this page.
        </p>
      )}

      <Switch
        id="guitar-tuner-screen"
        label="Keep the screen on while the microphone is on"
        checked={screenOn}
        onChange={(event) => setScreenOn(event.target.checked)}
      />
      {live && (screen === "refused" || screen === "unsupported") && (
        <p className="text-sm text-fg-muted" id="guitar-tuner-screen-state">
          This browser did not keep the screen on. Set your device not to lock while you tune.
        </p>
      )}
    </div>
  );
}
