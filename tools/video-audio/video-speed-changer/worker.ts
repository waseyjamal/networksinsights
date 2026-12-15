import { type AbortSignalLike, defineWorker, ToolError } from "@networksinsights/tool-sdk/worker";
import {
  ALL_FORMATS,
  type AudioCodec,
  AudioSample,
  AudioSampleSink,
  AudioSampleSource,
  BlobSource,
  BufferSource,
  BufferTarget,
  EncodedPacketSink,
  EncodedVideoPacketSource,
  Input,
  type InputAudioTrack,
  MkvOutputFormat,
  MovOutputFormat,
  Mp4OutputFormat,
  Output,
  type VideoCodec,
  WebMOutputFormat,
} from "mediabunny";
import {
  AUDIO_BITRATE,
  AUDIO_RATE,
  CONTAINERS,
  type Container,
  containerFor,
  type DecoderConfigLike,
  type Job,
  type JobResult,
  MESSAGES,
  outputChannels,
  type Probe,
  planar,
  processorFor,
  toOutputChannels,
} from "./logic";

// The Web Worker of "Video Speed Changer" (ADR 0051, ADR 0061). Mediabunny reads the video in
// pieces from the visitor's file. The picture's encoded packets are copied as they are into a new
// file of the same kind, with every time and length divided by the speed: no frame is decoded or
// encoded, so the picture keeps its quality and no video codec of the browser is needed. Its
// rotation is kept. The sound, when it is kept, is decoded with the browser's WebCodecs decoder
// (Mediabunny itself for PCM), changed in speed by logic.ts and encoded again as AAC or Opus at
// 48 kHz; the picture and the sound are written side by side so the file stays interleaved.

const fresh = (file: Blob) => new Input({ source: new BlobSource(file), formats: ALL_FORMATS });

const formatFor = (container: Container) => {
  if (container === "webm") return new WebMOutputFormat();
  if (container === "mkv") return new MkvOutputFormat();
  if (container === "mov") return new MovOutputFormat({ fastStart: "in-memory" });
  return new Mp4OutputFormat({ fastStart: "in-memory" });
};

/** A decoder config as plain data that survives postMessage. */
function plain(
  config: {
    codec: string;
    description?: unknown;
    sampleRate?: number;
    numberOfChannels?: number;
  } | null,
): DecoderConfigLike | null {
  if (!config) return null;
  return {
    codec: config.codec,
    ...(config.description ? { description: config.description } : {}),
    ...(config.sampleRate ? { sampleRate: config.sampleRate } : {}),
    ...(config.numberOfChannels ? { numberOfChannels: config.numberOfChannels } : {}),
  };
}

async function probe(file: Blob): Promise<Probe> {
  const input = fresh(file);
  try {
    if (!(await input.canRead())) throw new ToolError(MESSAGES.notVideo);
    const video = await input.getPrimaryVideoTrack();
    if (!video) throw new ToolError(MESSAGES.noVideo);
    const audio = await input.getPrimaryAudioTrack();
    return {
      container: containerFor((await input.getFormat()).name),
      durationSeconds: await input.computeDuration(),
      width: video.displayWidth,
      height: video.displayHeight,
      videoCodec: video.codec,
      audio: audio
        ? {
            codec: audio.codec,
            config: plain(await audio.getDecoderConfig().catch(() => null)),
            sampleRate: audio.sampleRate,
            channels: audio.numberOfChannels,
          }
        : null,
    };
  } catch (caught) {
    if (caught instanceof ToolError) throw caught;
    throw new ToolError(MESSAGES.unreadable);
  } finally {
    input.dispose();
  }
}

/** Decodes the sound, changes its speed and encodes it, from time 0. */
async function writeSound(
  track: InputAudioTrack,
  source: AudioSampleSource,
  job: Extract<Job, { kind: "speed" }>,
  signal: AbortSignalLike,
  onTime: (seconds: number) => void,
) {
  const channels = outputChannels(track.numberOfChannels);
  const processor = processorFor(
    job.sound === "tape" ? "tape" : "keep",
    job.speed,
    track.sampleRate,
    channels,
  );
  let start: number | null = null;
  let written = 0;
  const write = async (planes: Float32Array[]) => {
    const length = planes[0]?.length ?? 0;
    if (length === 0) return;
    const sample = new AudioSample({
      data: planar(planes),
      format: "f32-planar",
      numberOfChannels: channels,
      sampleRate: AUDIO_RATE,
      timestamp: (start ?? 0) + written / AUDIO_RATE,
    });
    await source.add(sample);
    sample.close();
    written += length;
  };
  // From 0, as Mediabunny's own Conversion reads: from minus infinity the first decoded sample
  // never arrived for AAC in WebKit. Priming samples before 0 are not sound.
  for await (const piece of new AudioSampleSink(track).samples(0)) {
    try {
      signal.throwIfAborted();
      if (start === null) start = Math.max(0, piece.timestamp) / job.speed;
      const planes: Float32Array[] = [];
      for (let plane = 0; plane < piece.numberOfChannels; plane++) {
        const options = { planeIndex: plane, format: "f32-planar" } as const;
        const data = new Float32Array(piece.allocationSize(options) / 4);
        piece.copyTo(data, options);
        planes.push(data);
      }
      await write(processor.push(toOutputChannels(planes)));
      onTime(piece.timestamp);
    } finally {
      piece.close();
    }
  }
  await write(processor.flush());
}

defineWorker<Job, JobResult>(async (job, { progress, signal }) => {
  if (job.kind === "probe") return { kind: "probe", probe: await probe(job.file) };

  progress({ done: 0, total: 1000, stage: "Reading the video" });
  const input = fresh(job.file);
  try {
    const container = containerFor((await input.getFormat()).name);
    const video = await input.getPrimaryVideoTrack();
    if (!video) throw new ToolError(MESSAGES.noVideo);
    if (!video.codec) throw new ToolError(MESSAGES.unknownCodec);
    const audio = job.sound === "remove" ? null : await input.getPrimaryAudioTrack();
    if (audio && !job.codec) throw new ToolError(MESSAGES.soundUnavailable);
    const duration = Math.max(0.001, await input.computeDuration());

    const format = formatFor(container);
    if (!format.getSupportedVideoCodecs().includes(video.codec as VideoCodec)) {
      throw new ToolError(MESSAGES.unknownCodec);
    }
    const output = new Output({ format, target: new BufferTarget() });
    const pictures = new EncodedVideoPacketSource(video.codec as VideoCodec);
    output.addVideoTrack(pictures, {
      transformationMatrix: await video.getTransformationMatrix(),
    });
    const sound =
      audio && job.codec
        ? new AudioSampleSource({ codec: job.codec as AudioCodec, bitrate: AUDIO_BITRATE })
        : null;
    if (sound) output.addAudioTrack(sound);

    // Progress is the slower of the two, in the original's time.
    let pictureAt = 0;
    let soundAt = sound ? 0 : duration;
    const report = () =>
      progress({
        done: Math.min(999, Math.round((Math.min(pictureAt, soundAt) / duration) * 1000)),
        total: 1000,
        stage: "Changing the speed",
      });

    const decoderConfig = await video.getDecoderConfig();
    if (!decoderConfig) throw new ToolError(MESSAGES.unknownCodec);
    const copyPicture = async () => {
      let first = true;
      for await (const packet of new EncodedPacketSink(video).packets()) {
        signal.throwIfAborted();
        await pictures.add(
          packet.clone({
            timestamp: packet.timestamp / job.speed,
            duration: packet.duration / job.speed,
          }),
          first ? { decoderConfig } : undefined,
        );
        first = false;
        pictureAt = packet.timestamp;
        report();
      }
      pictures.close();
    };
    const copySound = async () => {
      if (!audio || !sound) return;
      await writeSound(audio, sound, job, signal, (seconds) => {
        soundAt = seconds;
        report();
      });
      sound.close();
    };

    await output.start();
    await Promise.all([copyPicture(), copySound()]);
    await output.finalize();
    const buffer = output.target.buffer;
    if (!buffer) throw new ToolError(MESSAGES.failed);

    // Read the new file back, so the page shows what is really in it.
    const written = new Input({ source: new BufferSource(buffer), formats: ALL_FORMATS });
    let length: number;
    let hasSound: boolean;
    try {
      length = await written.computeDuration();
      hasSound = (await written.getAudioTracks()).length > 0;
    } finally {
      written.dispose();
    }
    progress({ done: 1000, total: 1000, stage: "Done" });
    return {
      kind: "speed",
      blob: new Blob([buffer], { type: CONTAINERS[container].mime }),
      durationMs: Math.round(length * 1000),
      container,
      hasSound,
    };
  } catch (caught) {
    if (signal.aborted) throw caught;
    if (caught instanceof ToolError) throw caught;
    throw new ToolError(MESSAGES.failed);
  } finally {
    input.dispose();
  }
});
