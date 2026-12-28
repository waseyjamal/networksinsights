// Pure logic of "Webcam Test": the camera's facts turned into words, the frame rate measured from
// the frames the browser really showed, the messages for every way a camera can fail, and the
// snapshot's file name. No DOM, no network and no top-level statements (docs/tool-contract.md).
// ui.tsx asks the browser for the camera; the page may ask only because its manifest grants
// `camera` for this page alone (ADR 0079).

/** The picture size the visitor asks for. The camera delivers the nearest it can. */
export const RESOLUTIONS = {
  best: { label: "The best the camera offers", width: 3840, height: 2160 },
  "1080p": { label: "1080p (1920 × 1080)", width: 1920, height: 1080 },
  "720p": { label: "720p (1280 × 720)", width: 1280, height: 720 },
  "480p": { label: "480p (640 × 480)", width: 640, height: 480 },
} as const;

export type Resolution = keyof typeof RESOLUTIONS;

/** What the tool accepts. Keep it in step with `input` in tool.config.ts. */
export interface Input {
  resolution: Resolution;
  mirror: boolean;
}

export const MESSAGES = {
  notSupported:
    "This browser cannot use a camera from a web page. Try a current version of Chrome, Edge, Firefox or Safari.",
  denied:
    "The camera was not allowed. Allow it for this site from the camera or lock icon in your browser's address bar, then press Start camera again. If you allowed it, check that your system lets the browser use the camera.",
  notFound:
    "No camera was found. Check that one is connected and switched on, and that your system lets the browser use it.",
  busy: "The camera is in use or could not be started. Close the other apps and tabs that may be using it, such as a video call or the camera app, then try again.",
  failed: "The camera could not be started. Try again, or choose another camera.",
  ended:
    "The camera stopped sending pictures. It may have been unplugged, switched off or taken by another app.",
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

/** The constraints for getUserMedia: the camera chosen, or the one facing the visitor; no sound. */
export function constraintsFor(resolution: Resolution, deviceId: string) {
  const { width, height } = RESOLUTIONS[resolution];
  return {
    audio: false,
    video: {
      width: { ideal: width },
      height: { ideal: height },
      ...(deviceId ? { deviceId: { exact: deviceId } } : { facingMode: { ideal: "user" } }),
    },
  };
}

/** A camera that faces away shows the world: mirrored, its writing would read backwards. */
export const mirrorsAtFirst = (facingMode: string | undefined) => facingMode !== "environment";

const greatestDivisor = (a: number, b: number): number => (b === 0 ? a : greatestDivisor(b, a % b));

const NAMED_RATIOS: ReadonlyArray<[string, number]> = [
  ["16:9", 16 / 9],
  ["4:3", 4 / 3],
  ["16:10", 16 / 10],
  ["3:2", 3 / 2],
  ["1:1", 1],
  ["5:4", 5 / 4],
  ["21:9", 64 / 27],
  ["9:16", 9 / 16],
  ["3:4", 3 / 4],
];

/** `16:9` for 1920 × 1080; a near miss within 1% gets the common name; otherwise the exact ratio. */
export function aspectRatio(width: number, height: number): string {
  if (width <= 0 || height <= 0) return "";
  const ratio = width / height;
  const named = NAMED_RATIOS.find(([, value]) => Math.abs(ratio - value) / value < 0.01);
  if (named) return named[0];
  const divisor = greatestDivisor(width, height);
  if (width / divisor <= 32 && height / divisor <= 32)
    return `${width / divisor}:${height / divisor}`;
  return `${ratio.toFixed(2)}:1`;
}

/** `2.1 MP` for 1920 × 1080. */
export function megapixels(width: number, height: number): string {
  return `${((width * height) / 1_000_000).toFixed(1)} MP`;
}

/** A familiar name for a picture size, from its shorter side: `Full HD (1080p)`. */
export function resolutionName(width: number, height: number): string {
  const lines = Math.min(width, height);
  if (lines >= 2160) return "4K (2160p)";
  if (lines >= 1440) return "1440p";
  if (lines >= 1080) return "Full HD (1080p)";
  if (lines >= 720) return "HD (720p)";
  return `${lines}p`;
}

/** `1920 × 1080, Full HD (1080p)`. */
export function resolutionText(width: number, height: number): string {
  if (width <= 0 || height <= 0) return "Waiting for the first picture";
  return `${width} × ${height}, ${resolutionName(width, height)}`;
}

/** One reading: when (ms) and how many frames the browser had shown by then. */
export interface FrameSample {
  time: number;
  frames: number;
}

/** Readings older than this are dropped: the rate shown is the rate of the last two seconds. */
export const FPS_WINDOW_MS = 2000;

/** Adds a reading and drops those older than the window. Returns a new array. */
export function addSample(samples: readonly FrameSample[], sample: FrameSample): FrameSample[] {
  return [...samples, sample].filter((one) => sample.time - one.time <= FPS_WINDOW_MS);
}

/**
 * Frames per second over the readings, or null until they span half a second. Counting frames the
 * browser presented, not callbacks, means a slow page still measures the camera, not itself.
 */
export function framesPerSecond(samples: readonly FrameSample[]): number | null {
  const first = samples[0];
  const last = samples.at(-1);
  if (!first || !last || last.time - first.time < 500) return null;
  return ((last.frames - first.frames) * 1000) / (last.time - first.time);
}

/** `29.9 fps`. */
export function fpsText(fps: number | null): string {
  return fps === null ? "Measuring…" : `${fps.toFixed(1)} fps`;
}

/** What the camera says it delivers, from its settings: `30 fps`, or empty. */
export function statedFps(frameRate: number | null): string {
  if (frameRate === null || !Number.isFinite(frameRate) || frameRate <= 0) return "";
  return `${Number.isInteger(frameRate) ? frameRate : frameRate.toFixed(1)} fps`;
}

/** The camera's largest mode, from its capabilities: `1920 × 1080 at up to 30 fps`, or empty. */
export function bestMode(capabilities: {
  width?: number | null;
  height?: number | null;
  frameRate?: number | null;
}): string {
  const { width, height, frameRate } = capabilities;
  if (!width || !height) return "";
  const fps = statedFps(frameRate ?? null);
  return `${width} × ${height}${fps ? ` at up to ${fps}` : ""}`;
}

/** Which way the camera faces, where the browser says: `Front (facing you)`. */
export function facingText(facingMode: string): string {
  if (facingMode === "user") return "Front (facing you)";
  if (facingMode === "environment") return "Back";
  if (facingMode === "left" || facingMode === "right") return `Side (${facingMode})`;
  return "";
}

/** The camera's name, or `Camera 2` when the browser gives none. */
export function cameraName(label: string, index: number): string {
  return label.trim() || `Camera ${index + 1}`;
}

const two = (value: number) => String(value).padStart(2, "0");

/** `webcam-2026-12-12-143005.png`, from the visitor's local time. */
export function snapshotName(date: Date): string {
  const day = `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
  const time = `${two(date.getHours())}${two(date.getMinutes())}${two(date.getSeconds())}`;
  return `webcam-${day}-${time}.png`;
}
