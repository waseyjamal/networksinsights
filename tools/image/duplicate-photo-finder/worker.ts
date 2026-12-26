import { readHeifInfo } from "@networksinsights/tool-sdk/heif";
import { heifDecoder } from "@networksinsights/tool-sdk/heif-worker";
import { shrinkPixels } from "@networksinsights/tool-sdk/picture-input";
import { defineWorker, ToolError } from "@networksinsights/tool-sdk/worker";
import createLibheif from "libheif-js/libheif-wasm/libheif.js";
import type { Job, JobResult } from "./jobs";
import { isHeic, MAX_PIXELS, MESSAGES, PRINT_SIDE, printOf } from "./logic";

// The Web Worker of "Duplicate Photo Finder" (ADR 0099). One job is one photo: it is decoded, made 32
// by 32 pixels large for its fingerprint and a little larger for the page to show, and let go again,
// so only one full photo is in memory for each worker. Nothing leaves the device.

const decodeHeif = heifDecoder(createLibheif);
/** The longest side of the small picture the page shows. */
const SMALL = 240;
/** First the browser draws the photo this large, then its pixels are averaged. */
const MIDDLE = 512;

const checkSize = (width: number, height: number) => {
  if (width * height > MAX_PIXELS) throw new ToolError(MESSAGES.tooManyPixels);
};

function canvasOf(width: number, height: number) {
  const canvas = new OffscreenCanvas(width, height);
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) throw new ToolError(MESSAGES.failed);
  context.imageSmoothingQuality = "high";
  return { canvas, context };
}

type Source = { image: ImageBitmap | OffscreenCanvas; width: number; height: number };

async function open(file: File): Promise<Source> {
  try {
    // Safari reads HEIC by itself, and faster than libheif.
    const bitmap = await createImageBitmap(file);
    return { image: bitmap, width: bitmap.width, height: bitmap.height };
  } catch {
    if (!isHeic(file)) throw new ToolError(MESSAGES.unreadable);
  }
  const bytes = new Uint8Array(await file.arrayBuffer());
  const info = readHeifInfo(bytes);
  if (info.ok) checkSize(info.width, info.height);
  const pixels = await decodeHeif(bytes, checkSize);
  if (!pixels) throw new ToolError(MESSAGES.unreadable);
  const { canvas, context } = canvasOf(pixels.width, pixels.height);
  context.putImageData(new ImageData(pixels.data, pixels.width, pixels.height), 0, 0);
  return { image: canvas, width: pixels.width, height: pixels.height };
}

const hex = (bytes: ArrayBuffer) =>
  [...new Uint8Array(bytes)].map((byte) => byte.toString(16).padStart(2, "0")).join("");

defineWorker<Job, JobResult>(async ({ file, digest }, { signal }) => {
  const { image, width, height } = await open(file);
  try {
    checkSize(width, height);
    signal.throwIfAborted();
    const fit = (most: number) => {
      const scale = Math.min(1, most / Math.max(width, height));
      return [
        Math.max(1, Math.round(width * scale)),
        Math.max(1, Math.round(height * scale)),
      ] as const;
    };
    const [wide, high] = fit(MIDDLE);
    const middle = canvasOf(wide, high);
    middle.context.drawImage(image, 0, 0, wide, high);
    const { data } = middle.context.getImageData(0, 0, wide, high);
    const print = printOf(shrinkPixels(data, wide, high, PRINT_SIDE, PRINT_SIDE), width, height);
    const [across, down] = fit(SMALL);
    const small = canvasOf(across, down);
    // A see-through picture is shown on white, as it is compared.
    small.context.fillStyle = "#ffffff";
    small.context.fillRect(0, 0, across, down);
    small.context.drawImage(middle.canvas, 0, 0, across, down);
    const picture = await small.canvas.convertToBlob({ type: "image/jpeg", quality: 0.8 });
    signal.throwIfAborted();
    const bytes = digest ? await crypto.subtle.digest("SHA-256", await file.arrayBuffer()) : null;
    return { print, picture, digest: bytes ? hex(bytes) : "" };
  } finally {
    if (image instanceof ImageBitmap) image.close();
  }
});
