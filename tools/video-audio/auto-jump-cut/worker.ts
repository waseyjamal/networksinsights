import { createPeakMeter } from "@networksinsights/tool-sdk/silence";
import {
  AUDIO_CHANNELS,
  AUDIO_RATE,
  CONTAINERS,
  planar,
  probeVideo,
  steadySound,
  VIDEO_MESSAGES,
} from "@networksinsights/tool-sdk/video";
import { defineWorker, ToolError } from "@networksinsights/tool-sdk/worker";
import {
  ALL_FORMATS,
  type AudioCodec,
  AudioSample,
  AudioSampleSink,
  AudioSampleSource,
  BlobSource,
  BufferSource,
  BufferTarget,
  Input,
  Mp4OutputFormat,
  Output,
  QUALITY_HIGH,
  type VideoCodec,
  VideoSample,
  VideoSampleSink,
  VideoSampleSource,
  WebMOutputFormat,
} from "mediabunny";
import { createPlacer, createSoundCutter, type Job, type JobResult, MESSAGES } from "./logic";

// The Web Worker of "Auto Jump Cut" (ADR 0051, ADR 0061, ADR 0091). Listening decodes the sound
// once, piece by piece, and keeps only the loudest sample of every 10 ms; the page finds the
// pauses in those. Cutting decodes pictures and sound side by side, leaves out what falls in a cut,
// and encodes the rest at its new time. Both follow the same list of kept parts, so they stay
// together. Sound is read from time 0, not from before it, which once stalled AAC in WebKit.

const fresh = (file: Blob) => new Input({ source: new BlobSource(file), formats: ALL_FORMATS });

type Signal = Parameters<Parameters<typeof defineWorker<Job, JobResult>>[0]>[1]["signal"];
type Report = (done: number) => void;

async function listen(input: Input, signal: Signal, report: Report): Promise<Float32Array> {
  const track = await input.getPrimaryAudioTrack();
  if (!track) throw new ToolError(MESSAGES.noSound);
  const seconds = (await track.computeDuration()) || 1;
  const meter = createPeakMeter(AUDIO_RATE);
  let made = 0;
  for await (const [left, right] of steadySound(new AudioSampleSink(track).samples(0))) {
    signal.throwIfAborted();
    meter.add([left, right]);
    made += left.length;
    report(made / AUDIO_RATE / seconds);
  }
  return meter.peaks();
}

async function cutPictures(
  input: Input,
  job: Extract<Job, { kind: "cut" }>,
  target: VideoSampleSource,
  signal: Signal,
  report: Report,
) {
  const track = await input.getPrimaryVideoTrack();
  if (!track) throw new ToolError(VIDEO_MESSAGES.noVideo);
  const { width, height, keep } = job;
  const canvas = new OffscreenCanvas(width, height);
  const context = canvas.getContext("2d", { alpha: false });
  if (!context) throw new ToolError(MESSAGES.noCanvas);
  const place = createPlacer(keep);
  const end = keep[keep.length - 1]?.end ?? 0;
  for await (const picture of new VideoSampleSink(track).samples()) {
    try {
      signal.throwIfAborted();
      if (picture.timestamp >= end) break;
      const from = Math.max(0, picture.timestamp);
      const places = place(from, picture.timestamp + (picture.duration || 1 / 30));
      if (places.length > 0) picture.draw(context, 0, 0, width, height);
      for (const { at, duration } of places) {
        const sample = new VideoSample(canvas, { timestamp: at, duration });
        await target.add(sample);
        sample.close();
      }
      report(from / end);
    } finally {
      picture.close();
    }
  }
  target.close();
}

async function cutSound(
  input: Input,
  job: Extract<Job, { kind: "cut" }>,
  target: AudioSampleSource,
  signal: Signal,
) {
  const track = await input.getPrimaryAudioTrack();
  if (!track) throw new ToolError(MESSAGES.noSound);
  const cut = createSoundCutter(job.keep);
  let written = 0;
  for await (const [left, right] of steadySound(new AudioSampleSink(track).samples(0))) {
    signal.throwIfAborted();
    for (const [keptLeft, keptRight] of cut(left, right)) {
      const sample = new AudioSample({
        data: planar(keptLeft, keptRight),
        format: "f32-planar",
        numberOfChannels: AUDIO_CHANNELS,
        sampleRate: AUDIO_RATE,
        timestamp: written / AUDIO_RATE,
      });
      await target.add(sample);
      sample.close();
      written += keptLeft.length;
    }
  }
  target.close();
}

defineWorker<Job, JobResult>(
  async (job, { progress, signal }) => {
    if (job.kind === "probe" || job.kind === "listen") {
      const input = fresh(job.file);
      try {
        if (job.kind === "listen") {
          const report = (done: number) =>
            progress({ done: Math.round(done * 100), total: 100, stage: "Listening for pauses" });
          return { kind: "listen", peaks: await listen(input, signal, report) };
        }
        const probe = await probeVideo(input);
        if (typeof probe === "string") throw new ToolError(VIDEO_MESSAGES[probe]);
        return { kind: "probe", probe };
      } finally {
        input.dispose();
      }
    }

    if (typeof OffscreenCanvas === "undefined") throw new ToolError(MESSAGES.noCanvas);
    const { offer } = job;
    if (!offer.audio) throw new ToolError(VIDEO_MESSAGES.cannotKeepSound);
    const output = new Output({
      format:
        offer.container === "mp4"
          ? new Mp4OutputFormat({ fastStart: "in-memory" })
          : new WebMOutputFormat(),
      target: new BufferTarget(),
    });
    const pictures = new VideoSampleSource({
      codec: offer.video as VideoCodec,
      quality: QUALITY_HIGH,
    });
    const sound = new AudioSampleSource({
      codec: offer.audio.codec as AudioCodec,
      quality: QUALITY_HIGH,
    });
    output.addVideoTrack(pictures);
    output.addAudioTrack(sound);
    // One reader for each, so neither waits for the other's place in the file.
    const forPictures = fresh(job.file);
    const forSound = fresh(job.file);
    try {
      await output.start();
      await Promise.all([
        cutPictures(forPictures, job, pictures, signal, (done) =>
          progress({
            done: Math.min(999, Math.round(done * 1000)),
            total: 1000,
            stage: "Cutting the pauses out",
          }),
        ),
        cutSound(forSound, job, sound, signal),
      ]);
      await output.finalize();
    } catch (caught) {
      await output.cancel().catch(() => {});
      if (signal.aborted || caught instanceof ToolError) throw caught;
      throw new ToolError(MESSAGES.failed);
    } finally {
      forPictures.dispose();
      forSound.dispose();
    }

    const buffer = output.target.buffer;
    if (!buffer) throw new ToolError(MESSAGES.failed);
    // Read the new file back, so the page says what is really in it.
    const written = new Input({ source: new BufferSource(buffer), formats: ALL_FORMATS });
    try {
      const made = await probeVideo(written);
      if (typeof made === "string") throw new ToolError(MESSAGES.failed);
      progress({ done: 1000, total: 1000, stage: "Done" });
      return {
        kind: "cut",
        blob: new Blob([buffer], { type: CONTAINERS[offer.container].mime }),
        durationSeconds: made.durationSeconds,
        width: made.width,
        height: made.height,
      };
    } finally {
      written.dispose();
    }
  },
  { transfer: (result) => (result.kind === "listen" ? [result.peaks.buffer] : []) },
);
