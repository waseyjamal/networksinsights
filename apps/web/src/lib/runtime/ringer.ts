// The ringer of Online Timer and Alarm Clock (ADR 0088). Import it from "@ui" (useRinger).
//
// Browsers slow the timers of a tab in the background to as little as one a minute, so a ring that
// waited for setTimeout would come late. Each ring is instead handed to the browser's audio system
// ahead of time, which keeps its own clock whether the tab is seen or not. The audio clock can
// drift from the real one (a computer that sleeps stops it), so `set` is called on every tick and
// moves a ring that has not started yet and is no longer due at the right moment.
//
// Browsers let a page make sound only after the visitor has clicked or typed on it, so `unlock` is
// called from a click. Until then the state is "locked" and nothing can ring; the tool says so.

import { type SoundId, soundSamples } from "@networksinsights/tool-sdk/clock";

/** A sound to play at a moment of the real clock. */
export interface Ring {
  /** The same ring keeps the same key from one `set` to the next. */
  key: string;
  /** When it starts, in milliseconds since 1970. */
  at: number;
  /** How long it rings, in milliseconds. */
  ms: number;
  sound: SoundId;
  /** 0 to 1. */
  gain: number;
}

/** "unsupported": no Web Audio. "locked": not playing: the browser waits for a
 * click, has no sound output, or there is nothing to ring. */
export type RingerState = "unsupported" | "locked" | "running";

export interface Ringer {
  /** Asks the browser to let this page make sound. Call it from a click or a key press. */
  unlock(): void;
  /** Every ring wanted from now on. Rings that are no longer listed stop. */
  set(rings: readonly Ring[]): void;
  state(): RingerState;
  /** Stops everything and gives the audio system back. */
  close(): void;
}

/** A ring this far from its moment is moved. */
const DRIFT_SECONDS = 0.15;

interface Playing {
  ring: Ring;
  source: AudioBufferSourceNode;
  volume: GainNode;
  /** On the audio clock, in seconds. */
  start: number;
}

export interface RingerEnvironment {
  /** Makes the audio context, or undefined where the browser has none. */
  context: () => AudioContext | undefined;
  now: () => number;
}

const browser: RingerEnvironment = {
  context: () => (typeof AudioContext === "undefined" ? undefined : new AudioContext()),
  now: () => Date.now(),
};

export function createRinger(
  onState: (state: RingerState) => void,
  environment: RingerEnvironment = browser,
): Ringer {
  let context: AudioContext | undefined;
  let missing = false;
  let wanted: readonly Ring[] = [];
  const playing = new Map<string, Playing>();
  const buffers = new Map<SoundId, AudioBuffer>();

  const state = (): RingerState =>
    missing ? "unsupported" : context?.state === "running" ? "running" : "locked";

  const stop = (key: string) => {
    const one = playing.get(key);
    if (!one) return;
    playing.delete(key);
    one.source.stop();
    one.source.disconnect();
    one.volume.disconnect();
  };

  const play = (audio: AudioContext, ring: Ring, wait: number, rest: number) => {
    let buffer = buffers.get(ring.sound);
    if (!buffer) {
      const samples = soundSamples(ring.sound, audio.sampleRate);
      buffer = audio.createBuffer(1, samples.length, audio.sampleRate);
      buffer.copyToChannel(samples, 0);
      buffers.set(ring.sound, buffer);
    }
    const source = audio.createBufferSource();
    const volume = audio.createGain();
    source.buffer = buffer;
    source.loop = true;
    volume.gain.value = ring.gain;
    source.connect(volume).connect(audio.destination);
    const start = audio.currentTime + Math.max(0, wait);
    source.start(start);
    source.stop(audio.currentTime + rest);
    playing.set(ring.key, { ring, source, volume, start });
  };

  // Without a sound output some browsers never settle this promise, so nobody waits for it.
  let resuming = false;
  const resume = (audio: AudioContext) => {
    resuming = true;
    audio.resume().then(
      () => {
        resuming = false;
        // What is wanted may have changed while the browser was waking the audio system.
        if (context === audio) sync();
      },
      () => {
        resuming = false;
      },
    );
  };

  const sync = () => {
    const keys = new Set(wanted.map((ring) => ring.key));
    for (const key of [...playing.keys()]) if (!keys.has(key)) stop(key);
    const audio = context;
    if (!audio) return;
    if (wanted.length === 0) {
      // Nothing to wait for: the audio system rests, which saves power.
      if (audio.state === "running") void audio.suspend().catch(() => {});
      return;
    }
    if (audio.state !== "running" && !resuming) resume(audio);
    if ((audio.state as AudioContextState) !== "running") return;
    for (const ring of wanted) {
      const wait = (ring.at - environment.now()) / 1000;
      const rest = wait + ring.ms / 1000;
      if (rest <= 0) {
        stop(ring.key);
        continue;
      }
      const one = playing.get(ring.key);
      if (one) {
        const begun = one.start <= audio.currentTime;
        const moved = Math.abs(one.start - audio.currentTime - wait) > DRIFT_SECONDS;
        if (one.ring.sound === ring.sound && (begun || !moved)) {
          if (one.ring.gain !== ring.gain) one.volume.gain.value = ring.gain;
          one.ring = ring;
          continue;
        }
        stop(ring.key);
      }
      play(audio, ring, wait, rest);
    }
  };

  return {
    unlock() {
      if (!context && !missing) {
        context = environment.context();
        if (context) {
          context.onstatechange = () => {
            onState(state());
            sync();
          };
        } else missing = true;
        onState(state());
      }
      // Asked again on every click: the browser may have refused before.
      if (context && context.state !== "running") resume(context);
      sync();
    },
    set(rings) {
      wanted = rings;
      sync();
    },
    state,
    close() {
      for (const key of [...playing.keys()]) stop(key);
      wanted = [];
      if (context) {
        context.onstatechange = null;
        void context.close().catch(() => {});
      }
      context = undefined;
      buffers.clear();
    },
  };
}
