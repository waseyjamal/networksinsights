// Pure logic of "Rotate and Flip Video": the turns offered, how a rotation and two flips become
// the one rotation and one mirror Mediabunny applies, when the turn can be written as metadata
// without re-encoding, and the file rules, with no DOM, no network and no top-level statements
// (docs/tool-contract.md). worker.ts does the work with Mediabunny (ADR 0061).

export const LIMITS = {
  /** 500 MB per file. The new file is built in memory. */
  maxInputBytes: 500 * 1024 * 1024,
  maxFiles: 1,
  /** The longest side of the preview of the first frame, in pixels. */
  previewSide: 480,
} as const;

/** Clockwise turns, in degrees. */
export const ROTATIONS = [0, 90, 180, 270] as const;
export type Rotation = (typeof ROTATIONS)[number];

export const ROTATION_LABELS: Record<Rotation, string> = {
  0: "Do not rotate",
  90: "90° right (clockwise)",
  180: "180° (upside down)",
  270: "90° left (anticlockwise)",
};

/** Kept for the manifest's input schema. */
export interface Input {
  rotation: Rotation;
  mirror: boolean;
  upsideDown: boolean;
  reencode: boolean;
}

/** What Mediabunny applies: a clockwise rotation first, then a left-to-right mirror. */
export interface Transform {
  rotate: Rotation;
  flip: boolean;
}

/**
 * The visitor's choice as Mediabunny's transform. The visitor turns the picture, then mirrors it
 * left to right, then flips it upside down, each as seen after the step before. Flipping upside
 * down is the same as turning by 180° and mirroring, so it adds 180° and toggles the mirror.
 */
export function transformFor(rotation: Rotation, mirror: boolean, upsideDown: boolean): Transform {
  const rotate = ((rotation + (upsideDown ? 180 : 0)) % 360) as Rotation;
  return { rotate, flip: mirror !== upsideDown };
}

export const isUnchanged = (transform: Transform) => transform.rotate === 0 && !transform.flip;

/** A 2 × 2 matrix [a, b, c, d] acting on (x, y) with y pointing down, as on a screen. */
export type Matrix = readonly [number, number, number, number];

// Adding 0 turns -0 into 0, so equal matrices compare equal.
const multiply = (m: Matrix, n: Matrix): Matrix => [
  m[0] * n[0] + m[1] * n[2] + 0,
  m[0] * n[1] + m[1] * n[3] + 0,
  m[2] * n[0] + m[3] * n[2] + 0,
  m[2] * n[1] + m[3] * n[3] + 0,
];

/** Turning clockwise by a quarter on a screen, where y points down. */
const QUARTER: Matrix = [0, -1, 1, 0];
const MIRROR: Matrix = [-1, 0, 0, 1];
const UPSIDE_DOWN: Matrix = [1, 0, 0, -1];
const IDENTITY: Matrix = [1, 0, 0, 1];

function turn(rotation: number): Matrix {
  let out = IDENTITY;
  for (let quarter = 0; quarter < rotation / 90; quarter++) out = multiply(QUARTER, out);
  return out;
}

/** The visitor's steps as one matrix, applied in their order. */
export function choiceMatrix(rotation: Rotation, mirror: boolean, upsideDown: boolean): Matrix {
  let out = turn(rotation);
  if (mirror) out = multiply(MIRROR, out);
  if (upsideDown) out = multiply(UPSIDE_DOWN, out);
  return out;
}

/** Mediabunny's transform as one matrix: the rotation, then the mirror. */
export function transformMatrix(transform: Transform): Matrix {
  const out = turn(transform.rotate);
  return transform.flip ? multiply(MIRROR, out) : out;
}

/** The picture's size after the turn: a quarter turn swaps width and height. */
export function turnedSize(width: number, height: number, rotate: Rotation) {
  return rotate === 90 || rotate === 270 ? { width: height, height: width } : { width, height };
}

/** The new file is written in the same kind of container as the original. */
export const CONTAINERS = {
  mp4: { extension: "mp4", mime: "video/mp4", label: "MP4", codecs: ["avc", "vp9"] },
  mov: { extension: "mov", mime: "video/quicktime", label: "MOV", codecs: ["avc", "vp9"] },
  webm: { extension: "webm", mime: "video/webm", label: "WebM", codecs: ["vp9"] },
  mkv: { extension: "mkv", mime: "video/x-matroska", label: "MKV", codecs: ["avc", "vp9"] },
} as const satisfies Record<
  string,
  { extension: string; mime: string; label: string; codecs: readonly VideoCodecName[] }
>;

export type Container = keyof typeof CONTAINERS;
export type VideoCodecName = "avc" | "vp9";

export const CODEC_LABELS: Record<VideoCodecName, string> = { avc: "H.264", vp9: "VP9" };

/**
 * WebCodecs codec strings the page asks about for each codec: H.264 High, Main and Baseline at
 * level 5.1 (which holds 4K) and 4.0, and VP9 profile 0.
 */
export const ENCODER_CODECS: Record<VideoCodecName, readonly string[]> = {
  avc: ["avc1.640033", "avc1.4d0033", "avc1.640028", "avc1.4d0028", "avc1.42e028"],
  vp9: ["vp09.00.51.08", "vp09.00.40.08"],
};

/**
 * Whether the turn can be written as metadata, with every frame copied as it is. MP4 and MOV
 * hold a rotation that players apply; WebM and MKV have none that players read. A mirror is
 * always written into the frames: many players ignore a mirror in the metadata.
 */
export function canWriteAsMetadata(container: Container, transform: Transform): boolean {
  return (container === "mp4" || container === "mov") && !transform.flip;
}

export type Method = "metadata" | "encode";

/** A decoder config as plain data that survives postMessage. */
export interface DecoderConfigLike {
  codec: string;
  description?: unknown;
  codedWidth?: number;
  codedHeight?: number;
}

export interface Probe {
  container: Container;
  durationSeconds: number;
  /** The size as the video is shown, after the rotation it already has. */
  width: number;
  height: number;
  /** The rotation the file already asks players to apply. */
  rotation: Rotation;
  videoConfig: DecoderConfigLike | null;
  hasAudio: boolean;
}

/** What the browser can do, asked by the page with WebCodecs. */
export interface Support {
  decode: boolean;
  encode: VideoCodecName[];
}

export type Plan =
  | { kind: "unchanged" }
  | { kind: "metadata" }
  | { kind: "encode"; codec: VideoCodecName }
  | { kind: "unavailable" };

/** What happens for a choice, given the file and what the browser can do. */
export function planFor(
  probe: Probe,
  support: Support,
  transform: Transform,
  reencode: boolean,
): Plan {
  if (isUnchanged(transform)) return { kind: "unchanged" };
  if (!reencode && canWriteAsMetadata(probe.container, transform)) return { kind: "metadata" };
  if (!support.decode) return { kind: "unavailable" };
  const codec = CONTAINERS[probe.container].codecs.find((one) => support.encode.includes(one));
  return codec ? { kind: "encode", codec } : { kind: "unavailable" };
}

export type Job =
  | { kind: "probe"; file: Blob }
  | { kind: "preview"; file: Blob }
  | {
      kind: "turn";
      file: Blob;
      rotate: Rotation;
      flip: boolean;
      method: Method;
      codec: VideoCodecName | null;
    };

export type JobResult =
  | { kind: "probe"; probe: Probe }
  | { kind: "preview"; image: Blob | null }
  | {
      kind: "turn";
      blob: Blob;
      container: Container;
      durationMs: number;
      /** As read back from the new file. */
      width: number;
      height: number;
      rotation: Rotation;
    };

export const MESSAGES = {
  notVideo: "This file is not a video this tool can open. Choose an MP4, MOV, WebM or MKV file.",
  tooLarge: (limit: string) => `This file is larger than ${limit}.`,
  unreadable:
    "This video could not be read. It may be damaged or in a format the tool cannot open.",
  noVideo: "This file has no video track.",
  unchanged: "Choose a rotation or a flip first.",
  unavailable:
    "Your browser cannot decode this video or encode H.264 or VP9, so it cannot turn the frames here. Chrome and Edge can.",
  cannotCopy:
    "The frames could not be copied into a new file of the same kind, so nothing was saved.",
  failed: "The video could not be turned.",
} as const;

/** Mediabunny's format name to the container of the new file. */
export function containerFor(formatName: string): Container {
  if (/webm/i.test(formatName)) return "webm";
  if (/matroska/i.test(formatName)) return "mkv";
  if (/quicktime/i.test(formatName)) return "mov";
  return "mp4";
}

/** Any angle as one of the four turns. */
export function asRotation(degrees: number): Rotation {
  const normal = (((Math.round(degrees / 90) * 90) % 360) + 360) % 360;
  return normal as Rotation;
}

const TYPES = ["video/mp4", "video/webm", "video/quicktime", "video/x-matroska"];

export function checkFile(file: { name: string; type: string; size: number }): string | null {
  const known = TYPES.includes(file.type) || /[.](mp4|m4v|mov|webm|mkv)$/i.test(file.name);
  if (!known) return MESSAGES.notVideo;
  if (file.size > LIMITS.maxInputBytes) return MESSAGES.tooLarge(formatSize(LIMITS.maxInputBytes));
  return null;
}

/** What was done, in words, for the new file's name and the result. */
export function describe(rotation: Rotation, mirror: boolean, upsideDown: boolean): string {
  const parts: string[] = [];
  if (rotation === 90) parts.push("rotated right");
  if (rotation === 180) parts.push("rotated 180");
  if (rotation === 270) parts.push("rotated left");
  if (mirror) parts.push("mirrored");
  if (upsideDown) parts.push("flipped");
  return parts.join(", ");
}

/** `holiday.MOV` turned right becomes `holiday-rotated-right.mov`. */
export function outputName(
  inputName: string,
  container: Container,
  rotation: Rotation,
  mirror: boolean,
  upsideDown: boolean,
): string {
  const base = inputName.replace(/[.][^.]+$/, "").trim() || "video";
  const what = describe(rotation, mirror, upsideDown).replace(/, /g, "-").replace(/ /g, "-");
  return `${base}-${what || "turned"}.${CONTAINERS[container].extension}`;
}

/** 0:02, 1:05, 1:00:00. */
export function formatDuration(seconds: number): string {
  const total = Math.max(0, Math.round(seconds));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = String(total % 60).padStart(2, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${s}` : `${m}:${s}`;
}

export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} ${bytes === 1 ? "byte" : "bytes"}`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb < 10 ? kb.toFixed(1) : Math.round(kb)} KB`;
  const mb = kb / 1024;
  return `${mb < 10 ? mb.toFixed(1) : Math.round(mb)} MB`;
}

/** The size of the preview: the longest side at most `LIMITS.previewSide`, never enlarged. */
export function previewSize(width: number, height: number) {
  const scale = Math.min(1, LIMITS.previewSide / Math.max(width, height, 1));
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}
