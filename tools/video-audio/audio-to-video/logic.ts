// Pure logic of "Audio to Video with Waveform": the file rules, the shapes, where the picture, the
// words and the waveform go, and how tall each bar is at a moment, with no DOM, no network and no
// top-level statements (docs/tool-contract.md). spectrum.ts listens to the sound; the text and
// video rules are shared (ADR 0091); worker.ts draws and encodes with Mediabunny (ADR 0061).

import { missingScripts, wrapToWidth } from "@networksinsights/tool-sdk/canvas-text";
import {
  type DecoderConfigLike,
  even,
  formatBytes,
  type Offer,
} from "@networksinsights/tool-sdk/video";
import { BANDS, FPS } from "./spectrum";

export const LIMITS = {
  /** 200 MB: 10 minutes of a CD-quality WAV file is about 100 MB. */
  maxInputBytes: 200 * 1024 * 1024,
  maxImageBytes: 30 * 1024 * 1024,
  /** The recording and a picture. */
  maxFiles: 2,
  maxSeconds: 600,
  maxTitle: 120,
  previewSide: 640,
} as const;

export const SHAPES = {
  wide: { label: "16:9 landscape: YouTube", width: 1920, height: 1080 },
  square: { label: "1:1 square: feeds", width: 1080, height: 1080 },
  tall: { label: "9:16 vertical: Reels, Shorts, Stories", width: 1080, height: 1920 },
} as const;
export type Shape = keyof typeof SHAPES;
export const SHAPE_IDS = ["wide", "square", "tall"] as const;
export const QUALITIES = { full: 1, light: 2 / 3 } as const;
export type Quality = keyof typeof QUALITIES;

export const WAVES = ["bars", "wave", "fill"] as const;
export type Wave = (typeof WAVES)[number];
export const PICTURES = ["behind", "card"] as const;
export type PicturePlace = (typeof PICTURES)[number];

/** The looks of the video, without the picture itself. */
export interface Look {
  wave: Wave;
  title: string;
  artist: string;
  picture: PicturePlace;
  /** #rrggbb */
  colour: string;
  background: string;
}

/** Kept for the manifest's input schema: the choices a visitor makes. */
export interface Input extends Look {
  shape: Shape;
  quality: Quality;
}

export interface Size {
  width: number;
  height: number;
}

export interface Probe {
  durationSeconds: number;
  codec: string | null;
  config: DecoderConfigLike | null;
  /** From the file's own tags, empty when it has none. */
  title: string;
  artist: string;
  cover: Blob | null;
}

export interface Scene {
  /** The same number for the same recording, so it is listened to once. */
  id: number;
  audio: Blob;
  image: Blob | null;
  look: Look;
  size: Size;
}

export type Job =
  | { kind: "probe"; file: Blob }
  /** `share` is where in the recording, from 0 to 1. */
  | ({ kind: "frame"; share: number } & Scene)
  | ({ kind: "make"; offer: Offer } & Scene);

export type JobResult =
  | { kind: "probe"; probe: Probe }
  /** `seconds` is the moment it shows. */
  | { kind: "frame"; image: ImageBitmap; seconds: number }
  | { kind: "make"; blob: Blob; durationSeconds: number; width: number; height: number };

export const MESSAGES = {
  notAudio:
    "This file is not a recording this tool can open. Choose an MP3, WAV, M4A, OGG, FLAC or WebM file.",
  notImage: "This file is not a picture this tool can open. Choose a JPG, PNG or WebP file.",
  tooLarge: (limit: string) => `This file is larger than ${limit}.`,
  noAudio: "This file has no sound in it.",
  unreadable:
    "This recording could not be read. It may be damaged or in a format the tool cannot open.",
  badImage: "This picture could not be opened. It may be damaged.",
  tooLong: (length: string) =>
    `This recording is ${length} long. The limit is 10 minutes: cut it into shorter parts first, for example with Audio Cutter.`,
  cannotDecode:
    "Your browser cannot decode this recording. Try an MP3 or WAV file, or a recent Chrome or Edge on a computer.",
  cannotEncode:
    "Your browser cannot make videos with sound, so this tool cannot work here. A recent Chrome, Edge or Firefox on a computer can.",
  scripts: (names: readonly string[]) =>
    `The font of this tool has no letters for ${names.join(" and ")}. It writes Hindi and the Latin, Greek and Cyrillic alphabets.`,
  noCanvas:
    "Your browser cannot draw video pictures in the background, which this tool needs. A recent Chrome, Edge or Firefox on a computer can.",
  noFont: "The font could not be loaded. Check the connection and try again.",
  failed: "The video could not be made from this recording.",
} as const;

const AUDIO_NAME = /\.(mp3|wav|wave|m4a|aac|ogg|oga|opus|flac|weba|webm)$/i;

export function checkAudio(file: { name: string; type: string; size: number }): string | null {
  const known = file.type.startsWith("audio/") || AUDIO_NAME.test(file.name);
  if (!known) return MESSAGES.notAudio;
  return file.size > LIMITS.maxInputBytes
    ? MESSAGES.tooLarge(formatBytes(LIMITS.maxInputBytes))
    : null;
}

export function checkImage(file: { name: string; type: string; size: number }): string | null {
  const known =
    /^image\/(jpeg|png|webp|avif|gif|bmp)$/.test(file.type) ||
    (file.type === "" && /\.(jpe?g|png|webp|avif|gif|bmp)$/i.test(file.name));
  if (!known) return MESSAGES.notImage;
  return file.size > LIMITS.maxImageBytes
    ? MESSAGES.tooLarge(formatBytes(LIMITS.maxImageBytes))
    : null;
}

/** Why these words cannot be drawn, or null. */
export function checkWords(...words: string[]): string | null {
  const missing = missingScripts(words.join(" "));
  return missing.length > 0 ? MESSAGES.scripts(missing) : null;
}

export function sizeFor(shape: Shape, quality: Quality): Size {
  const { width, height } = SHAPES[shape];
  return { width: even(width * QUALITIES[quality]), height: even(height * QUALITIES[quality]) };
}

export function previewSize({ width, height }: Size): Size {
  const scale = LIMITS.previewSide / Math.max(width, height);
  return { width: Math.round(width * scale), height: Math.round(height * scale) };
}

export interface Rect extends Size {
  x: number;
  y: number;
}

export interface Words {
  lines: string[];
  size: number;
  /** The baseline of the first line, and the way to the next one. */
  y: number;
  lineHeight: number;
}

export interface Layout {
  wave: Rect;
  title: Words | null;
  artist: Words | null;
  /** The square of a picture shown as a card. */
  card: Rect | null;
}

type Measure = (text: string, size: number) => number;

/** The words in at most `most` lines, as large as `size` allows. */
function fitWords(text: string, width: number, size: number, most: number, measure: Measure) {
  const words = text.trim();
  if (words === "") return null;
  for (let now = size; ; now = Math.floor(now * 0.92)) {
    const lines = wrapToWidth(words, width, (one) => measure(one, now));
    const fits = lines.length <= most && lines.every((line) => measure(line, now) <= width);
    if (fits || now <= 10) return { lines, size: now, lineHeight: now * 1.3 };
  }
}

/** Places everything: the picture on top, then the words, then the waveform. */
export function layoutScene(size: Size, look: Look, hasImage: boolean, measure: Measure): Layout {
  const { width, height } = size;
  const side = Math.min(width, height);
  const room = width * 0.86;
  const title = fitWords(look.title, room, Math.round(side * 0.066), 2, measure);
  const artist = fitWords(look.artist, room, Math.round(side * 0.04), 1, measure);
  const card = hasImage && look.picture === "card";
  const gap = side * 0.04;
  const wave = { width: width * 0.8, height: side * (card ? 0.16 : 0.26) };
  const titleHeight = title ? title.lines.length * title.lineHeight : 0;
  const artistHeight = artist ? artist.lineHeight : 0;
  const words = titleHeight + artistHeight + (title || artist ? gap : 0);
  // The card takes what is left, but is never wider than the words may be.
  const free = height - words - wave.height - 2 * gap - side * 0.12;
  const cardSide = card ? Math.max(1, Math.min(free, width * 0.7)) : 0;
  const total = cardSide + (card ? gap : 0) + words + wave.height;
  let y = (height - total) / 2;
  const cardRect = card
    ? { x: (width - cardSide) / 2, y, width: cardSide, height: cardSide }
    : null;
  if (card) y += cardSide + gap;
  const placed = (one: typeof title, top: number): Words | null =>
    one && { ...one, y: top + one.size * 0.98 };
  const titleAt = placed(title, y);
  const artistAt = placed(artist, y + titleHeight);
  return {
    wave: { x: (width - wave.width) / 2, y: y + words, ...wave },
    title: titleAt,
    artist: artistAt,
    card: cardRect,
  };
}

/** What was heard: the loudest sample of every 10 ms, and the bands of every picture. */
export interface Heard {
  peaks: Float32Array;
  bands: Uint8Array;
  seconds: number;
}

export interface Bar extends Rect {
  /** Drawn faint: sound still to come. */
  faint: boolean;
}

/** Loud enough for the tallest bar. Quiet recordings are drawn taller, silence is not. */
export function loudest(peaks: ArrayLike<number>): number {
  let most = 0;
  for (let i = 0; i < peaks.length; i++) most = Math.max(most, peaks[i] ?? 0);
  return Math.max(0.02, most);
}

const WAVE_BARS = 60;
/** Seconds of sound one bar of the moving waveform stands for. */
const WAVE_STEP = 0.05;

function peakBetween(peaks: ArrayLike<number>, from: number, to: number): number {
  let peak = 0;
  const last = Math.max(Math.floor(from * 100) + 1, Math.floor(to * 100));
  for (let i = Math.max(0, Math.floor(from * 100)); i < last && i < peaks.length; i++)
    peak = Math.max(peak, peaks[i] ?? 0);
  return peak;
}

/** The bars of the waveform at a moment, inside its rectangle. */
export function barsAt(heard: Heard, most: number, wave: Wave, area: Rect, seconds: number): Bar[] {
  const bar = (centre: number, width: number, level: number, faint: boolean): Bar => {
    const height = Math.max(width, Math.min(1, level) * area.height);
    return {
      x: centre - width / 2,
      y: area.y + (area.height - height) / 2,
      width,
      height,
      faint,
    };
  };
  if (wave === "bars") {
    const pitch = area.width / BANDS;
    const rows = Math.floor(heard.bands.length / BANDS);
    const row = Math.max(0, Math.min(rows - 1, Math.floor(seconds * FPS)));
    return Array.from({ length: BANDS }, (_, i) =>
      bar(
        area.x + (i + 0.5) * pitch,
        pitch * 0.62,
        (heard.bands[row * BANDS + i] ?? 0) / 255,
        false,
      ),
    );
  }
  const pitch = area.width / WAVE_BARS;
  if (wave === "fill") {
    const step = heard.seconds / WAVE_BARS;
    return Array.from({ length: WAVE_BARS }, (_, i) =>
      bar(
        area.x + (i + 0.5) * pitch,
        pitch * 0.62,
        peakBetween(heard.peaks, i * step, (i + 1) * step) / most,
        (i + 0.5) * step > seconds,
      ),
    );
  }
  // The moving waveform: now is in the middle, and each bar keeps its sound as it moves left.
  const first = Math.floor(seconds / WAVE_STEP - WAVE_BARS / 2);
  const out: Bar[] = [];
  for (let i = first; i <= first + WAVE_BARS + 1; i++) {
    const time = (i + 0.5) * WAVE_STEP;
    const centre = area.x + area.width / 2 + ((time - seconds) / WAVE_STEP) * pitch;
    if (centre < area.x || centre > area.x + area.width) continue;
    const level = time < 0 ? 0 : peakBetween(heard.peaks, i * WAVE_STEP, (i + 1) * WAVE_STEP);
    out.push(bar(centre, pitch * 0.62, level / most, time > seconds));
  }
  return out;
}

/** The part of a picture that fills a shape, from its middle. */
export function coverPart(picture: Size, shape: Size): Rect {
  const scale = Math.max(shape.width / picture.width, shape.height / picture.height);
  const width = Math.min(picture.width, shape.width / scale);
  const height = Math.min(picture.height, shape.height / scale);
  return { x: (picture.width - width) / 2, y: (picture.height - height) / 2, width, height };
}

/** White or near-black words, whichever can be read on the background. */
export function wordColour(background: string, onPicture: boolean): string {
  if (onPicture) return "#ffffff";
  const value = Number.parseInt(background.slice(1), 16);
  const light =
    (((value >> 16) & 255) * 299 + ((value >> 8) & 255) * 587 + (value & 255) * 114) / 1000;
  return light > 140 ? "#111111" : "#ffffff";
}

/**
 * The moment the preview shows: the loudest near `share` of the recording. In speech an exact
 * share often falls between two words, and a row of dots says nothing about the video.
 */
export function livelyMoment({ peaks, seconds }: Heard, share: number): number {
  const reach = Math.min(0.12 * seconds, 10);
  let best = Math.floor(share * seconds * 100);
  const last = Math.min(peaks.length, Math.ceil((share * seconds + reach) * 100));
  for (let i = Math.max(0, Math.floor((share * seconds - reach) * 100)); i < last; i++)
    if ((peaks[i] ?? 0) > (peaks[best] ?? 0)) best = i;
  // The bars show the sound just before their moment, so a little after the loudest one.
  return Math.min(seconds, best / 100 + 0.03);
}

export const framesIn = (seconds: number) => Math.max(1, Math.round(seconds * FPS));

/** The moments the preview can show, as shares of the recording. */
export const MOMENTS = [0.25, 0.5, 0.75] as const;
