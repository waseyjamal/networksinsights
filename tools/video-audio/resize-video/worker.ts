import { CONTAINERS, probeVideo, VIDEO_MESSAGES } from "@networksinsights/tool-sdk/video";
import { defineWorker, ToolError } from "@networksinsights/tool-sdk/worker";
import {
  ALL_FORMATS,
  type AudioCodec,
  BlobSource,
  BufferSource,
  BufferTarget,
  CanvasSink,
  Conversion,
  ConversionCanceledError,
  Input,
  Mp4OutputFormat,
  Output,
  QUALITY_HIGH,
  type VideoCodec,
  WebMOutputFormat,
} from "mediabunny";
import {
  contain,
  cover,
  type Job,
  type JobResult,
  type Look,
  MESSAGES,
  type Placement,
  previewSize,
  type Size,
} from "./logic";

// The Web Worker of "Resize Video for Reels, Shorts & YouTube" (ADR 0051, ADR 0061, ADR 0091).
// The browser decodes every frame, it is placed in the new shape, and the browser encodes it again.
// The preview is drawn by the same code. The sound is copied where the new file can hold it.

const fresh = (file: Blob) => new Input({ source: new BlobSource(file), formats: ALL_FORMATS });

type Context = OffscreenCanvasRenderingContext2D;

function canvasOf(width: number, height: number): [OffscreenCanvas, Context] {
  const canvas = typeof OffscreenCanvas === "undefined" ? null : new OffscreenCanvas(width, height);
  const context = canvas?.getContext("2d", { alpha: false });
  if (!canvas || !context) throw new ToolError(MESSAGES.noCanvas);
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = "high";
  return [canvas, context];
}

/** Draws a part of the original picture somewhere: a decoded frame or a canvas. */
type Draw = (context: Context, placement: Placement) => void;

/**
 * Draws a picture in the new shape. The blurred background is the picture shrunk to a few dozen
 * pixels and enlarged again in two steps, which every browser does the same way and quickly;
 * canvas filters are missing in Safari.
 */
function createStage(source: Size, size: Size, look: Look) {
  const [canvas, context] = canvasOf(size.width, size.height);
  const main = look.fill === "crop" ? cover(source, size, look.position) : contain(source, size);
  const covers = main.to.width >= size.width && main.to.height >= size.height;
  const shrink = (side: number) => {
    const scale = side / Math.max(size.width, size.height);
    return canvasOf(
      Math.max(2, Math.round(size.width * scale)),
      Math.max(2, Math.round(size.height * scale)),
    );
  };
  const [tiny, tinyContext] = shrink(28);
  const [middle, middleContext] = shrink(180);
  const behind = cover(source, { width: tiny.width, height: tiny.height });
  return {
    canvas,
    paint(draw: Draw) {
      if (!covers && look.fill === "blur") {
        draw(tinyContext, behind);
        middleContext.drawImage(tiny, 0, 0, middle.width, middle.height);
        context.drawImage(middle, 0, 0, size.width, size.height);
        // A little darker, so the picture itself stands out.
        context.fillStyle = "rgba(0, 0, 0, 0.25)";
        context.fillRect(0, 0, size.width, size.height);
      } else if (!covers) {
        context.fillStyle = look.colour;
        context.fillRect(0, 0, size.width, size.height);
      }
      draw(context, main);
    },
  };
}

/** The last frame decoded for the preview, so a new look needs no decoding. */
let last: { key: string; canvas: OffscreenCanvas; scale: number } | null = null;

async function frame(job: Extract<Job, { kind: "frame" }>): Promise<ImageBitmap> {
  const key = `${job.id} ${job.at}`;
  if (last?.key !== key) {
    const small = previewSize(job.source);
    const [canvas, context] = canvasOf(small.width, small.height);
    const input = fresh(job.file);
    try {
      const track = await input.getPrimaryVideoTrack();
      if (!track) throw new ToolError(VIDEO_MESSAGES.noVideo);
      const sink = new CanvasSink(track, { ...small, fit: "fill", poolSize: 1 });
      const first = Math.max(0, await track.getFirstTimestamp());
      const found = await sink.getCanvas(Math.max(first, job.at));
      if (found) context.drawImage(found.canvas, 0, 0);
    } finally {
      input.dispose();
    }
    last = { key, canvas, scale: small.width / job.source.width };
  }
  const { canvas, scale } = last;
  const stage = createStage(job.source, job.size, job.look);
  stage.paint((context, { from, to }) =>
    context.drawImage(
      canvas,
      from.x * scale,
      from.y * scale,
      from.width * scale,
      from.height * scale,
      to.x,
      to.y,
      to.width,
      to.height,
    ),
  );
  return stage.canvas.transferToImageBitmap();
}

defineWorker<Job, JobResult>(
  async (job, { progress, signal }) => {
    if (job.kind === "probe") {
      const input = fresh(job.file);
      try {
        const probe = await probeVideo(input);
        if (typeof probe === "string") throw new ToolError(VIDEO_MESSAGES[probe]);
        return { kind: "probe", probe };
      } finally {
        input.dispose();
      }
    }
    if (job.kind === "frame") return { kind: "frame", image: await frame(job) };

    const { source, size, look, offer } = job;
    progress({ done: 0, total: 1000, stage: "Reading the video" });
    const stage = createStage(source, size, look);
    const input = fresh(job.file);
    try {
      const output = new Output({
        format:
          offer.container === "mp4"
            ? new Mp4OutputFormat({ fastStart: "in-memory" })
            : new WebMOutputFormat(),
        target: new BufferTarget(),
      });
      const [video, audio] = [
        await input.getPrimaryVideoTrack(),
        await input.getPrimaryAudioTrack(),
      ];
      const conversion = await Conversion.init({
        input,
        output,
        video: (track) =>
          track.id !== video?.id
            ? { discard: true }
            : {
                codec: offer.video as VideoCodec,
                quality: QUALITY_HIGH,
                forceTranscode: true,
                allowTransformationMetadata: false,
                processedWidth: size.width,
                processedHeight: size.height,
                process: (sample) => {
                  stage.paint((context, { from, to }) =>
                    sample.draw(
                      context,
                      from.x,
                      from.y,
                      from.width,
                      from.height,
                      to.x,
                      to.y,
                      to.width,
                      to.height,
                    ),
                  );
                  return stage.canvas;
                },
              },
        audio: (track) =>
          !offer.audio || track.id !== audio?.id
            ? { discard: true }
            : offer.audio.mode === "copy"
              ? {}
              : {
                  codec: offer.audio.codec as AudioCodec,
                  quality: QUALITY_HIGH,
                  forceTranscode: true,
                },
        showWarnings: false,
      });
      const kept = conversion.utilizedTracks;
      if (!conversion.isValid || !kept.some((track) => track.isVideoTrack()))
        throw new ToolError(MESSAGES.noEncoder);
      if (offer.audio && !kept.some((track) => track.isAudioTrack()))
        throw new ToolError(VIDEO_MESSAGES.cannotKeepSound);
      conversion.onProgress = (fraction) =>
        progress({
          done: Math.min(999, Math.round(fraction * 1000)),
          total: 1000,
          stage: "Drawing every frame in the new shape",
        });
      signal.addEventListener("abort", () => void conversion.cancel());
      signal.throwIfAborted();
      await conversion.execute();
      const buffer = output.target.buffer;
      if (!buffer) throw new ToolError(MESSAGES.failed);

      // Read the new file back, so the page says what is really in it.
      const written = new Input({ source: new BufferSource(buffer), formats: ALL_FORMATS });
      try {
        const made = await probeVideo(written);
        if (typeof made === "string") throw new ToolError(MESSAGES.failed);
        progress({ done: 1000, total: 1000, stage: "Done" });
        return {
          kind: "resize",
          blob: new Blob([buffer], { type: CONTAINERS[offer.container].mime }),
          durationSeconds: made.durationSeconds,
          width: made.width,
          height: made.height,
        };
      } finally {
        written.dispose();
      }
    } catch (caught) {
      if (caught instanceof ConversionCanceledError || signal.aborted) throw caught;
      if (caught instanceof ToolError) throw caught;
      throw new ToolError(MESSAGES.failed);
    } finally {
      input.dispose();
    }
  },
  { transfer: (result) => (result.kind === "frame" ? [result.image] : []) },
);
