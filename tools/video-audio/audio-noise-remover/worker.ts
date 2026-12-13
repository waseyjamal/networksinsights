import { defineWorker, ToolError } from "@networksinsights/tool-sdk/worker";
import {
  ALL_FORMATS,
  AudioSample,
  AudioSampleSink,
  AudioSampleSource,
  BlobSource,
  BufferTarget,
  Input,
  Mp4OutputFormat,
  OggOutputFormat,
  Output,
} from "mediabunny";
import {
  checkLength,
  checkStrength,
  denoise,
  type FrameDenoiser,
  type Job,
  type JobResult,
  MESSAGES,
  OUTPUTS,
  type OutputId,
  type Probe,
  RNNOISE,
  resample,
  sameChannels,
  voicePercent,
  wavBytes,
} from "./logic";

// The Web Worker of "Audio Noise Remover" (ADR 0061, ADR 0083). Mediabunny reads the recording and
// the browser's WebCodecs decoder turns it into samples (raw PCM needs none), read from time 0.
// logic.ts brings each channel to 48 kHz and runs it through RNNoise, which this worker loads with
// a dynamic import() on the first recording: @shiguredo/rnnoise-wasm 2025.1.5 holds its
// WebAssembly inline, so it is one hashed file that only this tool's worker can reach. Two
// identical channels are cleaned once. WAV is written here; M4A (AAC) and OGG (Opus) are encoded
// by WebCodecs, offered only where the page found the browser can.

type Rnnoise = Awaited<ReturnType<typeof import("@shiguredo/rnnoise-wasm")["Rnnoise"]["load"]>>;

let engine: Promise<Rnnoise> | undefined;

/** RNNoise, loaded once per worker; a failed load is tried again on the next recording. */
function loadEngine(): Promise<Rnnoise> {
  engine ??= import("@shiguredo/rnnoise-wasm")
    .then(({ Rnnoise }) => Rnnoise.load())
    .catch((caught: unknown) => {
      engine = undefined;
      throw caught;
    });
  return engine;
}

const fresh = (file: Blob) => new Input({ source: new BlobSource(file), formats: ALL_FORMATS });

async function probe(file: Blob): Promise<Probe> {
  const input = fresh(file);
  try {
    if (!(await input.canRead())) throw new ToolError(MESSAGES.notAudio);
    const audio = await input.getPrimaryAudioTrack();
    if (!audio) throw new ToolError(MESSAGES.noAudio);
    const config = await audio.getDecoderConfig();
    return {
      durationSeconds: await input.computeDuration(),
      codec: audio.codec,
      sampleRate: audio.sampleRate,
      channels: audio.numberOfChannels,
      decoderConfig: config
        ? {
            codec: config.codec,
            sampleRate: config.sampleRate,
            numberOfChannels: config.numberOfChannels,
            ...(config.description ? { description: config.description } : {}),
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

/** Every sample of the first two channels, one Float32Array a channel. */
async function decode(file: Blob, signal: { throwIfAborted(): void }) {
  const input = fresh(file);
  try {
    const track = await input.getPrimaryAudioTrack();
    if (!track) throw new ToolError(MESSAGES.noAudio);
    const problem = checkLength(await input.computeDuration());
    if (problem) throw new ToolError(problem);
    const channels = Math.min(2, track.numberOfChannels);
    const pieces: Float32Array[][] = Array.from({ length: channels }, () => []);
    let frames = 0;
    for await (const sample of new AudioSampleSink(track).samples(0)) {
      try {
        signal.throwIfAborted();
        for (let plane = 0; plane < channels; plane++) {
          const options = { planeIndex: plane, format: "f32-planar" } as const;
          const data = new Float32Array(sample.allocationSize(options) / 4);
          sample.copyTo(data, options);
          pieces[plane]?.push(data);
          if (plane === 0) frames += data.length;
        }
      } finally {
        sample.close();
      }
    }
    const planes = pieces.map((list) => {
      const out = new Float32Array(frames);
      let at = 0;
      for (const piece of list) {
        out.set(piece.subarray(0, frames - at), at);
        at += piece.length;
      }
      return out;
    });
    return { planes, sampleRate: track.sampleRate };
  } finally {
    input.dispose();
  }
}

async function encode(planes: Float32Array[], sampleRate: number, output: OutputId) {
  if (output === "wav") return wavBytes(planes, sampleRate);
  const target = new Output({
    format: output === "m4a" ? new Mp4OutputFormat() : new OggOutputFormat(),
    target: new BufferTarget(),
  });
  const source = new AudioSampleSource({
    codec: output === "m4a" ? "aac" : "opus",
    bitrate: 128_000,
  });
  target.addAudioTrack(source);
  await target.start();
  const frames = planes[0]?.length ?? 0;
  const step = sampleRate; // one second at a time
  for (let start = 0; start < frames; start += step) {
    const end = Math.min(frames, start + step);
    const data = new Float32Array((end - start) * planes.length);
    for (const [index, plane] of planes.entries()) {
      data.set(plane.subarray(start, end), index * (end - start));
    }
    const sample = new AudioSample({
      data,
      format: "f32-planar",
      numberOfChannels: planes.length,
      sampleRate,
      timestamp: start / sampleRate,
    });
    await source.add(sample);
    sample.close();
  }
  source.close();
  await target.finalize();
  const buffer = target.target.buffer;
  if (!buffer) throw new ToolError(MESSAGES.failed);
  return new Uint8Array(buffer);
}

/** Lets the worker read Cancel between frames: a frame loop never yields on its own. */
const breathe = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

/** Progress in thousandths: decoding to 50, noise removal to 950, writing to 1000. */
const SCALE = { decoded: 50, cleaned: 950, total: 1000 } as const;

defineWorker<Job, JobResult>(async (job, { progress, signal }) => {
  if (job.kind === "probe") return { kind: "probe", probe: await probe(job.file) };

  const refused = checkStrength(job.strength);
  if (refused) throw new ToolError(refused);
  progress({ done: 0, total: SCALE.total, stage: "Decoding" });
  const loading = loadEngine();
  loading.catch(() => {}); // a failed load is reported below, after decoding
  let decoded: Awaited<ReturnType<typeof decode>>;
  try {
    decoded = await decode(job.file, signal);
  } catch (caught) {
    if (caught instanceof ToolError || signal.aborted) throw caught;
    throw new ToolError(MESSAGES.cannotDecode);
  }
  let rnnoise: Rnnoise;
  try {
    rnnoise = await loading;
  } catch {
    throw new ToolError(MESSAGES.engine);
  }
  signal.throwIfAborted();

  const { planes, sampleRate } = decoded;
  const shared = sameChannels(planes);
  const toClean = shared ? planes.slice(0, 1) : planes;
  const cleaned: Float32Array[] = [];
  let voice = { frames: 0, voiceFrames: 0 };
  for (const [index, plane] of toClean.entries()) {
    const at48k = await resample(plane, sampleRate, RNNOISE.sampleRate, async () => {
      signal.throwIfAborted();
      await breathe();
      signal.throwIfAborted();
    });
    const state = rnnoise.createDenoiseState();
    try {
      const share = (SCALE.cleaned - SCALE.decoded) / toClean.length;
      const result = await denoise(
        at48k,
        state satisfies FrameDenoiser,
        job.strength,
        async (done, total) => {
          signal.throwIfAborted();
          progress({
            done: Math.round(SCALE.decoded + share * (index + done / total)),
            total: SCALE.total,
            stage: "Removing noise",
          });
          await breathe();
          signal.throwIfAborted();
        },
      );
      cleaned.push(result.samples);
      if (index === 0) voice = result;
    } finally {
      state.destroy();
    }
  }
  const out = shared && cleaned[0] ? [cleaned[0], cleaned[0]] : cleaned;

  progress({ done: SCALE.cleaned, total: SCALE.total, stage: "Writing" });
  let bytes: Uint8Array;
  try {
    bytes = await encode(out, RNNOISE.sampleRate, job.output);
  } catch (caught) {
    if (caught instanceof ToolError) throw caught;
    throw new ToolError(MESSAGES.failed);
  }
  progress({ done: SCALE.total, total: SCALE.total });
  return {
    kind: "clean",
    blob: new Blob([bytes as BlobPart], { type: OUTPUTS[job.output].mime }),
    seconds: (out[0]?.length ?? 0) / RNNOISE.sampleRate,
    channels: out.length,
    voicePercent: voicePercent(voice.voiceFrames, voice.frames),
  };
});
