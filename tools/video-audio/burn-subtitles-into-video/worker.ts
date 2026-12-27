import { TEXT_FONT, TEXT_FONT_URL, textFont } from "@networksinsights/tool-sdk/canvas-text";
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
  ASCENT,
  boxColour,
  type Job,
  type JobResult,
  layoutText,
  MESSAGES,
  type Style,
  textAt,
} from "./logic";

// The Web Worker of "Burn Subtitles into Video" (ADR 0051, ADR 0061, ADR 0091). The browser decodes
// every frame, the lines of that moment are drawn on it with the site's own Noto Sans, and the
// browser encodes it again. The same drawing makes the preview, so the preview is what comes out.
// The sound is copied as it is where the new file can hold it.

const fresh = (file: Blob) => new Input({ source: new BlobSource(file), formats: ALL_FORMATS });

type Context = OffscreenCanvasRenderingContext2D;

function canvasOf(width: number, height: number): [OffscreenCanvas, Context] {
  const canvas = typeof OffscreenCanvas === "undefined" ? null : new OffscreenCanvas(width, height);
  const context = canvas?.getContext("2d");
  if (!canvas || !context) throw new ToolError(MESSAGES.noCanvas);
  return [canvas, context];
}

let font: Promise<void> | null = null;
/** Registers the font with this worker, once. A failed download is tried again next time. */
function loadFont(): Promise<void> {
  font ??= (async () => {
    try {
      const response = await fetch(TEXT_FONT_URL);
      if (!response.ok) throw new Error(String(response.status));
      const face = new FontFace(TEXT_FONT, await response.arrayBuffer());
      await face.load();
      (self as unknown as { fonts: { add(face: FontFace): void } }).fonts.add(face);
    } catch {
      font = null;
      throw new ToolError(MESSAGES.noFont);
    }
  })();
  return font;
}

function drawText(context: Context, text: string, style: Style, width: number, height: number) {
  if (text === "") return;
  const layout = layoutText(text, style, width, height, (line, size) => {
    context.font = textFont(size);
    return context.measureText(line).width;
  });
  context.save();
  context.font = textFont(layout.size);
  context.textAlign = "center";
  context.lineJoin = "round";
  if (style.look === "box") {
    context.fillStyle = boxColour(style.colour);
    context.globalAlpha = 0.72;
    // One shape for all lines, so see-through boxes that touch do not get darker there.
    context.beginPath();
    for (const line of layout.lines) {
      context.rect(
        line.x - line.width / 2 - layout.padding,
        line.y - layout.size * ASCENT - layout.padding * 0.1,
        line.width + layout.padding * 2,
        layout.lineHeight + 0.5,
      );
    }
    context.fill();
    context.globalAlpha = 1;
  } else {
    context.strokeStyle = boxColour(style.colour);
    context.lineWidth = layout.outline;
    for (const line of layout.lines) context.strokeText(line.text, line.x, line.y);
  }
  context.fillStyle = style.colour;
  for (const line of layout.lines) context.fillText(line.text, line.x, line.y);
  context.restore();
}

/** The last frame decoded for the preview, without any text, so a new look needs no decoding. */
let last: { key: string; canvas: OffscreenCanvas } | null = null;

async function frame(job: Extract<Job, { kind: "frame" }>): Promise<ImageBitmap> {
  const { width, height } = job;
  const key = [job.id, job.at, width, height].join(" ");
  if (last?.key !== key) {
    const [canvas, context] = canvasOf(width, height);
    const input = fresh(job.file);
    try {
      const track = await input.getPrimaryVideoTrack();
      if (!track) throw new ToolError(VIDEO_MESSAGES.noVideo);
      const sink = new CanvasSink(track, { width, height, fit: "fill", poolSize: 1 });
      const first = Math.max(0, await track.getFirstTimestamp());
      const found = await sink.getCanvas(Math.max(first, job.at));
      if (found) context.drawImage(found.canvas, 0, 0);
    } finally {
      input.dispose();
    }
    last = { key, canvas };
  }
  await loadFont();
  const [canvas, context] = canvasOf(width, height);
  context.drawImage(last.canvas, 0, 0);
  drawText(context, job.text, job.style, width, height);
  return canvas.transferToImageBitmap();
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

    const { cues, style, offer, width, height } = job;
    progress({ done: 0, total: 1000, stage: "Loading the font" });
    await loadFont();
    const [canvas, context] = canvasOf(width, height);
    // The lines are drawn once each time they change, then laid over every frame they are on.
    const [overlay, overlayContext] = canvasOf(width, height);
    let shown = "";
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
        // From the file's own zero, where the times of the subtitles count from.
        trim: { start: 0 },
        video: (track) =>
          track.id !== video?.id
            ? { discard: true }
            : {
                codec: offer.video as VideoCodec,
                quality: QUALITY_HIGH,
                forceTranscode: true,
                allowTransformationMetadata: false,
                processedWidth: width,
                processedHeight: height,
                process: (sample) => {
                  const text = textAt(cues, sample.timestamp);
                  if (text !== shown) {
                    overlayContext.clearRect(0, 0, width, height);
                    drawText(overlayContext, text, style, width, height);
                    shown = text;
                  }
                  sample.draw(context, 0, 0, width, height);
                  if (text !== "") context.drawImage(overlay, 0, 0);
                  return canvas;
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
        throw new ToolError(VIDEO_MESSAGES.cannotEncode);
      if (offer.audio && !kept.some((track) => track.isAudioTrack()))
        throw new ToolError(VIDEO_MESSAGES.cannotKeepSound);
      conversion.onProgress = (fraction) =>
        progress({
          done: Math.min(999, Math.round(fraction * 1000)),
          total: 1000,
          stage: "Drawing the subtitles into every frame",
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
          kind: "burn",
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
