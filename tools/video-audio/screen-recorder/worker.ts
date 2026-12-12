import { defineWorker, ToolError } from "@networksinsights/tool-sdk/worker";
import {
  ALL_FORMATS,
  BlobSource,
  BufferSource,
  BufferTarget,
  Conversion,
  ConversionCanceledError,
  Input,
  Mp4OutputFormat,
  Output,
  WebMOutputFormat,
} from "mediabunny";
import { CONTAINERS, type Job, type JobResult, MESSAGES } from "./logic";

// The Web Worker of "Screen Recorder" (ADR 0061). A browser's MediaRecorder writes its file as it
// goes, so the file says nothing of its length and has no index to seek with: many players show no
// duration and cannot jump. Mediabunny reads that recording and copies every encoded packet as it
// is into a new file of the same kind, which gets its length, an index, and for MP4 its index at
// the front. Nothing is re-encoded, so the picture and sound do not change. If the copy fails, the
// page keeps the browser's own file.

defineWorker<Job, JobResult>(async (job, { progress, signal }) => {
  progress({ done: 0, total: 1000, stage: "Finishing the recording" });
  const input = new Input({ source: new BlobSource(job.blob), formats: ALL_FORMATS });
  try {
    if (!(await input.canRead())) throw new ToolError(MESSAGES.notTidied);
    if (!(await input.getPrimaryVideoTrack())) throw new ToolError(MESSAGES.empty);
    const output = new Output({
      format:
        job.container === "webm"
          ? new WebMOutputFormat()
          : new Mp4OutputFormat({ fastStart: "in-memory" }),
      target: new BufferTarget(),
    });
    const conversion = await Conversion.init({
      input,
      output,
      tracks: "primary",
      copy: { mode: "forced" },
      showWarnings: false,
    });
    const keepsVideo = conversion.utilizedTracks.some((track) => track.isVideoTrack());
    if (!conversion.isValid || !keepsVideo) throw new ToolError(MESSAGES.notTidied);
    conversion.onProgress = (fraction) =>
      progress({
        done: Math.round(fraction * 1000),
        total: 1000,
        stage: "Finishing the recording",
      });
    const stop = () => void conversion.cancel();
    signal.addEventListener("abort", stop);
    signal.throwIfAborted();
    await conversion.execute();
    const buffer = output.target.buffer;
    if (!buffer) throw new ToolError(MESSAGES.notTidied);
    const written = new Input({ source: new BufferSource(buffer), formats: ALL_FORMATS });
    let durationMs: number;
    let hasAudio: boolean;
    try {
      durationMs = Math.round((await written.computeDuration()) * 1000);
      hasAudio = (await written.getAudioTracks()).length > 0;
    } finally {
      written.dispose();
    }
    progress({ done: 1000, total: 1000, stage: "Done" });
    return {
      kind: "tidy",
      blob: new Blob([buffer], { type: CONTAINERS[job.container].mime }),
      durationMs,
      hasAudio,
    };
  } catch (caught) {
    if (caught instanceof ConversionCanceledError || signal.aborted) throw caught;
    if (caught instanceof ToolError) throw caught;
    throw new ToolError(MESSAGES.notTidied);
  } finally {
    input.dispose();
  }
});
