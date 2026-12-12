// Pure logic of "Screen Recorder": which recording formats to offer, the quality settings, the
// limits, the clock and size shown while recording, the messages, and the jobs of worker.ts. No
// DOM, no network and no top-level statements (docs/tool-contract.md). ui.tsx records with the
// browser's own MediaRecorder; the page may ask for the screen and the microphone only because its
// manifest grants them for this page alone (ADR 0079). worker.ts then copies the recording, packet
// for packet, into a file players can seek in (Mediabunny, ADR 0061).

export const LIMITS = {
  /** Recording stops by itself here: the recording is held in the tab's memory until saved. */
  maxSeconds: 60 * 60,
} as const;

export const CONTAINERS = {
  mp4: { label: "MP4", extension: "mp4", mime: "video/mp4" },
  webm: { label: "WebM", extension: "webm", mime: "video/webm" },
} as const;

export type Container = keyof typeof CONTAINERS;

/**
 * The MediaRecorder types to try, best first, per container, with sound and without. H.264 with
 * AAC plays everywhere; Opus in MP4 and VP9 in WebM are the fallbacks; a bare type lets the
 * browser choose. A recording with no sound track must not name a sound codec: Firefox then never
 * finishes the recording.
 */
export const RECORDER_TYPES: Readonly<
  Record<Container, { sound: readonly string[]; silent: readonly string[] }>
> = {
  mp4: {
    sound: [
      "video/mp4;codecs=avc1,mp4a.40.2",
      "video/mp4;codecs=avc1.640028,mp4a.40.2",
      "video/mp4;codecs=avc1,opus",
      "video/mp4",
    ],
    silent: ["video/mp4;codecs=avc1", "video/mp4;codecs=avc1.640028", "video/mp4"],
  },
  webm: {
    sound: ["video/webm;codecs=vp9,opus", "video/webm;codecs=vp8,opus", "video/webm"],
    silent: ["video/webm;codecs=vp9", "video/webm;codecs=vp8", "video/webm"],
  },
};

/** The first type this browser can record for a container, with sound or without, or null. */
export function recorderType(
  container: Container,
  isTypeSupported: (type: string) => boolean,
  withSound: boolean,
): string | null {
  const types = RECORDER_TYPES[container][withSound ? "sound" : "silent"];
  return types.find((type) => isTypeSupported(type)) ?? null;
}

/** The containers this browser can record, MP4 first. */
export function recordableContainers(isTypeSupported: (type: string) => boolean): Container[] {
  return (Object.keys(CONTAINERS) as Container[]).filter(
    (container) => recorderType(container, isTypeSupported, false) !== null,
  );
}

export const QUALITIES = {
  small: { label: "Smaller file", videoBitsPerSecond: 1_000_000 },
  standard: { label: "Standard", videoBitsPerSecond: 2_500_000 },
  high: { label: "Sharper", videoBitsPerSecond: 5_000_000 },
} as const;

export type Quality = keyof typeof QUALITIES;

export const AUDIO_BITS_PER_SECOND = 128_000;

/** What the tool accepts. Keep it in step with `input` in tool.config.ts. */
export interface Input {
  container: Container;
  quality: Quality;
  screenSound: boolean;
  microphone: boolean;
}

/** About how many bytes a minute of recording takes at a quality, sound included. */
export function bytesPerMinute(quality: Quality, withSound: boolean): number {
  const bits = QUALITIES[quality].videoBitsPerSecond + (withSound ? AUDIO_BITS_PER_SECOND : 0);
  return (bits / 8) * 60;
}

/** The quality's name with its size: `Standard, about 19 MB a minute`. */
export function qualityLabel(quality: Quality, withSound: boolean): string {
  return `${QUALITIES[quality].label}, about ${formatSize(bytesPerMinute(quality, withSound))} a minute`;
}

export const MESSAGES = {
  notSupported:
    "This browser cannot record the screen. Screen recording works in Chrome, Edge, Firefox and Safari on a computer; phone and tablet browsers do not offer it.",
  noRecorder: "This browser cannot record video as MP4 or WebM, so it cannot make a recording.",
  notShared: "No screen, window or tab was shared, so nothing was recorded.",
  blocked:
    "Screen sharing is blocked for this site. Allow it in your browser's site settings, or on a Mac in System Settings, Privacy & Security, Screen Recording, then try again.",
  microphoneDenied:
    "The microphone was not allowed, so this recording has no narration. To add it next time, allow the microphone for this site from the icon in the address bar.",
  noScreenSound:
    "No sound came with the shared screen. Only some browsers share sound: Chrome and Edge can share a tab's sound, and on some systems the whole screen's, when you tick the option to share audio in their picker.",
  failed: "The recording could not be made. Try again, or share something else.",
  limit: "The recording stopped at the 60-minute limit. Save it, then record the rest separately.",
  notTidied:
    "The recording is saved as the browser made it: it plays, but some players cannot jump to a point in it or show its length.",
  empty: "The recording is empty: no picture arrived from the shared screen.",
} as const;

/** The message for an error thrown by getDisplayMedia, from its DOMException name. */
export function displayProblem(name: string): keyof typeof MESSAGES {
  if (name === "NotAllowedError" || name === "AbortError") return "notShared";
  if (name === "SecurityError") return "blocked";
  return "failed";
}

/** Recording time without the paused stretches, in ms. */
export function recordedMs(
  spans: ReadonlyArray<{ start: number; end: number | null }>,
  now: number,
) {
  return spans.reduce((total, span) => total + Math.max(0, (span.end ?? now) - span.start), 0);
}

/** `4:05`, or `1:02:09` from an hour. */
export function formatClock(seconds: number): string {
  const whole = Math.max(0, Math.floor(seconds));
  const hours = Math.floor(whole / 3600);
  const minutes = Math.floor((whole % 3600) / 60);
  const rest = String(whole % 60).padStart(2, "0");
  return hours > 0 ? `${hours}:${String(minutes).padStart(2, "0")}:${rest}` : `${minutes}:${rest}`;
}

/** `950 KB`, `19 MB`, `1.2 GB`. */
export function formatSize(bytes: number): string {
  if (bytes < 1_000_000) return `${Math.max(0, Math.round(bytes / 1000))} KB`;
  if (bytes < 1_000_000_000) return `${Math.round(bytes / 1_000_000)} MB`;
  return `${(bytes / 1_000_000_000).toFixed(1)} GB`;
}

const two = (value: number) => String(value).padStart(2, "0");

/** `screen-recording-2026-12-12-143005.mp4`, from the visitor's local time. */
export function outputName(date: Date, container: Container): string {
  const day = `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
  const time = `${two(date.getHours())}${two(date.getMinutes())}${two(date.getSeconds())}`;
  return `screen-recording-${day}-${time}.${CONTAINERS[container].extension}`;
}

/** The recording as MediaRecorder made it, to be copied into a seekable file of the same kind. */
export type Job = { kind: "tidy"; blob: Blob; container: Container };

export type JobResult = { kind: "tidy"; blob: Blob; durationMs: number; hasAudio: boolean };
