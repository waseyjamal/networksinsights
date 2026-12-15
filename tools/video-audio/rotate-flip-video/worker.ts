import { defineWorker, ToolError } from "@networksinsights/tool-sdk/worker";
import {
  ALL_FORMATS,
  BlobSource,
  BufferSource,
  BufferTarget,
  CanvasSink,
  Conversion,
  ConversionCanceledError,
  Input,
  MkvOutputFormat,
  MovOutputFormat,
  Mp4OutputFormat,
  Output,
  QUALITY_HIGH,
  WebMOutputFormat,
} from "mediabunny";
import {
  asRotation,
  CONTAINERS,
  type Container,
  containerFor,
  type DecoderConfigLike,
  type Job,
  type JobResult,
  MESSAGES,
  type Probe,
  previewSize,
} from "./logic";

// The Web Worker of "Rotate and Flip Video" (ADR 0051, ADR 0061). Mediabunny reads the video in
// pieces from the visitor's file. A rotation of an MP4 or MOV is written as the file's rotation
// metadata, added to the rotation it already has, and every frame is copied as it is: no codec of
// the browser is needed and nothing is lost. A mirror, a WebM or MKV, or a visitor who asks for
// it, gets every frame decoded with WebCodecs, turned and encoded again at high quality, with the
// result's rotation metadata left at none. The sound and the other tracks are copied as they are.

const fresh = (file: Blob) => new Input({ source: new BlobSource(file), formats: ALL_FORMATS });

const formatFor = (container: Container) => {
  if (container === "webm") return new WebMOutputFormat();
  if (container === "mkv") return new MkvOutputFormat();
  if (container === "mov") return new MovOutputFormat({ fastStart: "in-memory" });
  return new Mp4OutputFormat({ fastStart: "in-memory" });
};

function plain(
  config: {
    codec: string;
    description?: unknown;
    codedWidth?: number;
    codedHeight?: number;
  } | null,
): DecoderConfigLike | null {
  if (!config) return null;
  return {
    codec: config.codec,
    ...(config.description ? { description: config.description } : {}),
    ...(config.codedWidth ? { codedWidth: config.codedWidth } : {}),
    ...(config.codedHeight ? { codedHeight: config.codedHeight } : {}),
  };
}

async function probe(file: Blob): Promise<Probe> {
  const input = fresh(file);
  try {
    if (!(await input.canRead())) throw new ToolError(MESSAGES.notVideo);
    const video = await input.getPrimaryVideoTrack();
    if (!video) throw new ToolError(MESSAGES.noVideo);
    return {
      container: containerFor((await input.getFormat()).name),
      durationSeconds: await input.computeDuration(),
      width: video.displayWidth,
      height: video.displayHeight,
      rotation: asRotation(await video.getRotation()),
      videoConfig: plain(await video.getDecoderConfig().catch(() => null)),
      hasAudio: (await input.getAudioTracks()).length > 0,
    };
  } catch (caught) {
    if (caught instanceof ToolError) throw caught;
    throw new ToolError(MESSAGES.unreadable);
  } finally {
    input.dispose();
  }
}

/** The first frame, upright as the file shows it, as a small PNG; null where it cannot decode. */
async function preview(file: Blob): Promise<Blob | null> {
  const input = fresh(file);
  try {
    const video = await input.getPrimaryVideoTrack();
    if (!video || !(await video.canDecode())) return null;
    const size = previewSize(video.displayWidth, video.displayHeight);
    const sink = new CanvasSink(video, { ...size, fit: "fill", poolSize: 1 });
    for await (const wrapped of sink.canvases()) {
      const canvas = wrapped.canvas;
      if ("convertToBlob" in canvas) return await canvas.convertToBlob({ type: "image/png" });
      return null;
    }
    return null;
  } catch {
    return null;
  } finally {
    input.dispose();
  }
}

defineWorker<Job, JobResult>(async (job, { progress, signal }) => {
  if (job.kind === "probe") return { kind: "probe", probe: await probe(job.file) };
  if (job.kind === "preview") return { kind: "preview", image: await preview(job.file) };

  progress({ done: 0, total: 1000, stage: "Reading the video" });
  const input = fresh(job.file);
  try {
    const container = containerFor((await input.getFormat()).name);
    const output = new Output({ format: formatFor(container), target: new BufferTarget() });
    const metadata = job.method === "metadata";
    const conversion = await Conversion.init({
      input,
      output,
      video: metadata
        ? { rotate: job.rotate, allowTransformationMetadata: true }
        : {
            rotate: job.rotate,
            flip: job.flip,
            allowTransformationMetadata: false,
            forceTranscode: true,
            ...(job.codec ? { codec: job.codec } : {}),
            bitrate: QUALITY_HIGH,
          },
      ...(metadata ? { copy: { mode: "forced" } } : {}),
      showWarnings: false,
    });
    const keepsVideo = conversion.utilizedTracks.some((track) => track.isVideoTrack());
    if (!conversion.isValid || !keepsVideo) {
      throw new ToolError(metadata ? MESSAGES.cannotCopy : MESSAGES.unavailable);
    }
    conversion.onProgress = (fraction) =>
      progress({
        done: Math.min(999, Math.round(fraction * 1000)),
        total: 1000,
        stage: metadata ? "Copying the video" : "Turning every frame",
      });
    const stop = () => void conversion.cancel();
    signal.addEventListener("abort", stop);
    signal.throwIfAborted();
    await conversion.execute();
    const buffer = output.target.buffer;
    if (!buffer) throw new ToolError(MESSAGES.failed);

    // Read the new file back, so the page shows what is really in it.
    const written = new Input({ source: new BufferSource(buffer), formats: ALL_FORMATS });
    try {
      const video = await written.getPrimaryVideoTrack();
      if (!video) throw new ToolError(MESSAGES.failed);
      const result = {
        kind: "turn" as const,
        blob: new Blob([buffer], { type: CONTAINERS[container].mime }),
        container,
        durationMs: Math.round((await written.computeDuration()) * 1000),
        width: video.displayWidth,
        height: video.displayHeight,
        rotation: asRotation(await video.getRotation()),
      };
      progress({ done: 1000, total: 1000, stage: "Done" });
      return result;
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
});
