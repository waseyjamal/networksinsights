// Pure logic of "Microphone Test": the level of the sound in dBFS, the guide to it, the waveform's
// columns, the microphone's settings turned into words, the messages for every way a microphone can
// fail, the recording format and the clip's file name. No DOM, no network and no top-level
// statements (docs/tool-contract.md). ui.tsx asks the browser for the microphone; the page may ask
// only because its manifest grants `microphone` for this page alone (ADR 0085).

/** The three kinds of processing a browser may apply to a microphone, in the order shown. */
export const PROCESSING = {
  echoCancellation: "Echo cancellation",
  noiseSuppression: "Noise suppression",
  autoGainControl: "Automatic gain",
} as const;

export type Processing = keyof typeof PROCESSING;

/** What the tool accepts. Keep it in step with `input` in tool.config.ts. */
export type Input = Record<Processing, boolean>;

/** A test clip stops by itself here: it is held in the tab's memory until saved. */
export const MAX_CLIP_SECONDS = 30;

export const MESSAGES = {
  notSupported:
    "This browser cannot use a microphone from a web page. Try a current version of Chrome, Edge, Firefox or Safari.",
  denied:
    "The microphone was not allowed. Allow it for this site from the microphone or lock icon in your browser's address bar, then press Start microphone again. If you allowed it, check that your system lets the browser use the microphone.",
  notFound:
    "No microphone was found. Check that one is connected and switched on, and that your system lets the browser use it.",
  busy: "The microphone is in use or could not be started. Close the other apps and tabs that may be using it, such as a video call, then try again.",
  failed: "The microphone could not be started. Try again, or choose another microphone.",
  ended:
    "The microphone stopped sending sound. It may have been unplugged, switched off or taken by another app.",
} as const;

export type Problem = keyof typeof MESSAGES;

/** The message for an error thrown by getUserMedia, from its DOMException name. */
export function problemOf(name: string): Problem {
  switch (name) {
    case "NotAllowedError":
    case "SecurityError":
      return "denied";
    case "NotFoundError":
    case "OverconstrainedError":
      return "notFound";
    case "NotReadableError":
    case "AbortError":
      return "busy";
    default:
      return "failed";
  }
}

/**
 * How long the page waits for the browser to start running sound (its AudioContext) before it
 * says the level cannot be measured. Measured on Linux without a sound output: Firefox keeps the
 * context suspended for good, and even a plain oscillator then reads as silence.
 */
export const SOUND_START_MS = 2000;

/** Said instead of "nothing heard" when the browser does not run sound on the page at all. */
export const NO_SOUND =
  "Your browser is not running sound on this page, so the level and the waveform cannot be measured. This happens when the computer has no working sound output, such as speakers or headphones, or when the browser holds sound back. The microphone is on, and a test clip still records.";

/** The constraints for getUserMedia: a microphone (any, or the one chosen), with the processing asked for. */
export function constraintsFor(input: Input, deviceId: string) {
  return {
    video: false,
    audio: {
      echoCancellation: input.echoCancellation,
      noiseSuppression: input.noiseSuppression,
      autoGainControl: input.autoGainControl,
      ...(deviceId ? { deviceId: { exact: deviceId } } : {}),
    },
  };
}

/** The loudest sample and the root mean square of a block of samples, both from 0 to 1. */
export function levels(samples: ArrayLike<number>): { peak: number; rms: number } {
  let peak = 0;
  let sum = 0;
  for (let index = 0; index < samples.length; index += 1) {
    const value = samples[index] ?? 0;
    const size = Math.abs(value);
    if (size > peak) peak = size;
    sum += value * value;
  }
  return { peak: Math.min(peak, 1), rms: samples.length ? Math.sqrt(sum / samples.length) : 0 };
}

/** Below this, the page calls the sound silence and the meter shows nothing. */
export const FLOOR_DB = -60;

/** A sample this close to full scale counts as clipped: the sound was too loud to record whole. */
export const CLIP_LEVEL = 0.99;

/** A level from 0 to 1 in decibels relative to full scale; -Infinity for 0. */
export function decibels(level: number): number {
  return level > 0 ? 20 * Math.log10(level) : Number.NEGATIVE_INFINITY;
}

/** `-12.3 dBFS`, or `Silent` below the floor. */
export function decibelText(db: number): string {
  if (!(db >= FLOOR_DB)) return "Silent";
  // A level of 1 is 0 dB; -0.04 rounds to "-0.0", which reads oddly, so it is "0.0".
  const shown = db.toFixed(1) === "-0.0" ? "0.0" : db.toFixed(1);
  return `${shown} dBFS`;
}

/** Where a level sits on the meter, 0 to 100: the floor is 0, full scale is 100. */
export function meterPercent(db: number): number {
  if (!(db > FLOOR_DB)) return 0;
  return Math.min(100, ((db - FLOOR_DB) / -FLOOR_DB) * 100);
}

/** One reading of the loudest sample, and when (ms) it was taken. */
export interface PeakSample {
  time: number;
  peak: number;
}

/** The guide and the "loudest" figure cover the last three seconds. */
export const PEAK_WINDOW_MS = 3000;

/** Adds a reading and drops those older than the window. Returns a new array. */
export function addPeak(samples: readonly PeakSample[], sample: PeakSample): PeakSample[] {
  return [...samples, sample].filter((one) => sample.time - one.time <= PEAK_WINDOW_MS);
}

/** The guide waits for a second of readings, so the first quiet moment is not called silence. */
export const GUIDE_AFTER_MS = 1000;

/** Whether the readings span long enough for a guide; a clipped sound is said at once. */
export function guideReady(samples: readonly PeakSample[]): boolean {
  const first = samples[0];
  const last = samples.at(-1);
  if (!first || !last) return false;
  return last.time - first.time >= GUIDE_AFTER_MS || loudest(samples) >= CLIP_LEVEL;
}

/** The loudest reading in the window, from 0 to 1. */
export function loudest(samples: readonly PeakSample[]): number {
  return samples.reduce((most, one) => Math.max(most, one.peak), 0);
}

export const GUIDES = {
  silent: {
    tone: "warning",
    text: "Nothing heard. Speak, or check that the microphone is not muted and that the right one is chosen.",
  },
  quiet: {
    tone: "warning",
    text: "Very quiet. Move closer, or raise the microphone's input volume in your system's sound settings.",
  },
  good: { tone: "success", text: "A clear level for speech." },
  loud: {
    tone: "warning",
    text: "Too loud: the sound reached full scale and was cut off. Move back, or lower the input volume.",
  },
} as const;

export type Guide = keyof typeof GUIDES;

/** Speech whose loudest moments stay below this is very quiet. */
export const QUIET_DB = -30;

/** A rough guide from the loudest sample of the last three seconds. */
export function guideFor(peak: number): Guide {
  if (peak >= CLIP_LEVEL) return "loud";
  const db = decibels(peak);
  if (!(db >= FLOOR_DB)) return "silent";
  if (db < QUIET_DB) return "quiet";
  return "good";
}

/**
 * The waveform as columns: for each, the lowest and the highest sample of its share of the block.
 * Drawing both keeps every peak visible however narrow the picture.
 */
export function waveColumns(samples: ArrayLike<number>, columns: number): Array<[number, number]> {
  const count = Math.max(0, Math.floor(columns));
  if (count === 0 || samples.length === 0) return [];
  const result: Array<[number, number]> = [];
  for (let column = 0; column < count; column += 1) {
    const from = Math.floor((column * samples.length) / count);
    const to = Math.max(from + 1, Math.floor(((column + 1) * samples.length) / count));
    let low = 1;
    let high = -1;
    for (let index = from; index < to && index < samples.length; index += 1) {
      const value = samples[index] ?? 0;
      if (value < low) low = value;
      if (value > high) high = value;
    }
    result.push([Math.max(-1, low), Math.min(1, high)]);
  }
  return result;
}

/** `48 kHz`, `44.1 kHz`, or empty when the browser does not say. */
export function sampleRateText(rate: number | null | undefined): string {
  if (!rate || !Number.isFinite(rate) || rate <= 0) return "";
  const khz = rate / 1000;
  return `${Number.isInteger(khz) ? khz : khz.toFixed(1)} kHz`;
}

/** `Mono`, `Stereo`, `4 channels`, or empty. */
export function channelsText(count: number | null | undefined): string {
  if (!count || !Number.isInteger(count) || count <= 0) return "";
  if (count === 1) return "Mono";
  if (count === 2) return "Stereo";
  return `${count} channels`;
}

/** Whether a kind of processing is on, as the browser reports it: `On`, `Off`, or `Not reported`. */
export function onOffText(value: boolean | null | undefined): string {
  if (value === true) return "On";
  if (value === false) return "Off";
  return "Not reported";
}

/** The delay the browser reports between the sound and the page: `10 ms`, or empty. */
export function latencyText(seconds: number | null | undefined): string {
  if (typeof seconds !== "number" || !Number.isFinite(seconds) || seconds <= 0) return "";
  return `${Math.round(seconds * 1000)} ms`;
}

/** The microphone's name, or `Microphone 2` when the browser gives none. */
export function microphoneName(label: string, index: number): string {
  return label.trim() || `Microphone ${index + 1}`;
}

/**
 * The MediaRecorder types to try, best first: Opus in WebM (Chrome, Edge, Firefox), then AAC in
 * MP4 (Safari), then a bare type that lets the browser choose its codec.
 */
export const RECORDER_TYPES = [
  "audio/webm;codecs=opus",
  "audio/webm",
  "audio/mp4;codecs=mp4a.40.2",
  "audio/mp4",
] as const;

/** The first type this browser can record, with the file extension and type to save it as. */
export function recorderFormat(
  isTypeSupported: (type: string) => boolean,
): { recorderType: string; extension: "webm" | "m4a"; mime: string } | null {
  const found = RECORDER_TYPES.find((type) => isTypeSupported(type));
  if (!found) return null;
  return found.startsWith("audio/webm")
    ? { recorderType: found, extension: "webm", mime: "audio/webm" }
    : { recorderType: found, extension: "m4a", mime: "audio/mp4" };
}

/** `0:07`. */
export function clockText(seconds: number): string {
  const whole = Math.max(0, Math.floor(seconds));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
}

const two = (value: number) => String(value).padStart(2, "0");

/** `microphone-test-2026-12-15-143005.webm`, from the visitor's local time. */
export function clipName(date: Date, extension: string): string {
  const day = `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
  const time = `${two(date.getHours())}${two(date.getMinutes())}${two(date.getSeconds())}`;
  return `microphone-test-${day}-${time}.${extension}`;
}
