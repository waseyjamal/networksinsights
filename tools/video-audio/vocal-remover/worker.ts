import { pcm16, resample, wavHeader } from "@networksinsights/tool-sdk/sound";
import { plainConfig } from "@networksinsights/tool-sdk/video";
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
  Output,
} from "mediabunny";
import * as ort from "onnxruntime-web/wasm";
import { createEncoder } from "wasm-media-encoders";
import {
  BITRATE,
  checkLength,
  decibels,
  ENGINE,
  energy,
  findVoice,
  isOutOfMemory,
  isSilent,
  type Job,
  type JobResult,
  MESSAGES,
  MODEL,
  MP3_WASM_URL,
  matches,
  modelBytes,
  type Networks,
  OUTPUTS,
  type Probe,
  planesOf,
  SPECTRUM,
  toHex,
  without,
} from "./logic";

// The Web Worker of "Vocal Remover" (ADR 0102). Mediabunny reads the song and the browser's
// WebCodecs decoder turns it into samples (raw PCM needs none), read from time 0. On the first song
// it fetches Spleeter's two networks from /models/ and checks each one's SHA-256; nothing is kept
// unless every check passes. ONNX Runtime Web's plain WebAssembly backend runs them on one thread
// (ADR 0066). The stems come back as WAV files; a second job writes one as MP3, with LAME from its
// own unmodified file (ADR 0064), or as M4A with the browser's AAC encoder.

type Sessions = Record<keyof typeof MODEL, ort.InferenceSession>;
type Signal = { aborted: boolean; throwIfAborted(): void };
type Report = (progress: { done: number; total: number; stage?: string }) => void;

let sessions: Promise<Sessions> | undefined;

/** One network, read with progress, then checked; any mismatch refuses the download. */
async function fetchChecked(
  file: { url: string; sha256: string; bytes: number },
  onBytes: (count: number) => void,
): Promise<Uint8Array> {
  const response = await fetch(file.url);
  if (!response.ok || !response.body) throw new ToolError(MESSAGES.modelFailed);
  const reader = response.body.getReader();
  const bytes = new Uint8Array(file.bytes);
  let at = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (at + value.length > bytes.length) throw new ToolError(MESSAGES.modelFailed);
    bytes.set(value, at);
    at += value.length;
    onBytes(value.length);
  }
  const hex = toHex(await crypto.subtle.digest("SHA-256", bytes));
  if (!matches(file, at, hex)) throw new ToolError(MESSAGES.modelFailed);
  return bytes;
}

function load(progress: Report): Promise<Sessions> {
  sessions ??= (async () => {
    const origin = self.location.origin;
    ort.env.wasm.numThreads = 1;
    ort.env.wasm.proxy = false;
    ort.env.wasm.wasmPaths = {
      mjs: `${origin}${ENGINE.base}${ENGINE.mjs}`,
      wasm: `${origin}${ENGINE.base}${ENGINE.wasm}`,
    };
    const total = modelBytes();
    let received = 0;
    const onBytes = (count: number) => {
      received += count;
      progress({ done: received, total, stage: "Downloading the model" });
    };
    progress({ done: 0, total, stage: "Downloading the model" });
    const start = async (file: (typeof MODEL)[keyof typeof MODEL]) =>
      ort.InferenceSession.create(await fetchChecked(file, onBytes), {
        executionProviders: ["wasm"],
        graphOptimizationLevel: "all",
      });
    // One after the other, so only one file is held beside the engine's own copy.
    const voice = await start(MODEL.voice);
    return { voice, music: await start(MODEL.music) };
  })().catch((caught) => {
    sessions = undefined;
    if (caught instanceof ToolError) throw caught;
    if (isOutOfMemory(caught)) throw new ToolError(MESSAGES.outOfMemory);
    throw new ToolError(MESSAGES.modelFailed);
  });
  return sessions;
}

const networks = ({ voice, music }: Sessions): Networks => {
  const run = async (session: ort.InferenceSession, x: ort.Tensor) => {
    const { y } = await session.run({ x });
    if (!y) throw new ToolError(MESSAGES.failed);
    const data = (y.data as Float32Array).slice();
    y.dispose();
    return data;
  };
  return async (loudness) => {
    const x = new ort.Tensor("float32", loudness, [2, 1, SPECTRUM.frames, SPECTRUM.bins]);
    return { voice: await run(voice, x), music: await run(music, x) };
  };
};

const open = (file: Blob) => new Input({ source: new BlobSource(file), formats: ALL_FORMATS });

async function probe(file: Blob): Promise<Probe> {
  const input = open(file);
  try {
    if (!(await input.canRead())) throw new ToolError(MESSAGES.notAudio);
    const audio = await input.getPrimaryAudioTrack();
    if (!audio) throw new ToolError(MESSAGES.noAudio);
    return {
      durationSeconds: await input.computeDuration(),
      codec: audio.codec,
      sampleRate: audio.sampleRate,
      channels: audio.numberOfChannels,
      decoderConfig: plainConfig(await audio.getDecoderConfig()),
    };
  } catch (caught) {
    if (caught instanceof ToolError) throw caught;
    throw new ToolError(MESSAGES.unreadable);
  } finally {
    input.dispose();
  }
}

/** Every sample of the first two channels, one Float32Array a channel. */
async function decode(file: Blob, signal: Signal) {
  const input = open(file);
  try {
    const track = await input.getPrimaryAudioTrack();
    if (!track) throw new ToolError(MESSAGES.noAudio);
    const problem = checkLength(await input.computeDuration());
    if (problem) throw new ToolError(problem);
    const pieces: Float32Array[][] = Array.from(
      { length: Math.min(2, track.numberOfChannels) },
      () => [],
    );
    let frames = 0;
    for await (const sample of new AudioSampleSink(track).samples(0)) {
      try {
        signal.throwIfAborted();
        for (const [planeIndex, list] of pieces.entries()) {
          const options = { planeIndex, format: "f32-planar" } as const;
          const data = new Float32Array(sample.allocationSize(options) / 4);
          sample.copyTo(data, options);
          list.push(data);
          if (planeIndex === 0) frames += data.length;
        }
      } finally {
        sample.close();
      }
    }
    const planes = pieces.map((list) => {
      const plane = new Float32Array(frames);
      let at = 0;
      for (const piece of list) {
        plane.set(piece.subarray(0, frames - at), at);
        at += piece.length;
      }
      return plane;
    });
    return { planes, sampleRate: track.sampleRate };
  } finally {
    input.dispose();
  }
}

/** Lets the worker read Cancel: a loop over samples never yields on its own. */
const breathe = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

async function separate(file: Blob, progress: Report, signal: Signal): Promise<JobResult> {
  const pause = async () => {
    signal.throwIfAborted();
    await breathe();
    signal.throwIfAborted();
  };
  progress({ done: 0, total: 1, stage: "Decoding the song" });
  let decoded: Awaited<ReturnType<typeof decode>>;
  try {
    decoded = await decode(file, signal);
  } catch (caught) {
    if (caught instanceof ToolError || signal.aborted) throw caught;
    if (isOutOfMemory(caught)) throw new ToolError(MESSAGES.outOfMemory);
    throw new ToolError(MESSAGES.cannotDecode);
  }
  if (isSilent(decoded.planes)) throw new ToolError(MESSAGES.silent);
  const song: Float32Array[] = [];
  for (const plane of decoded.planes.splice(0)) {
    song.push(await resample(plane, decoded.sampleRate, SPECTRUM.sampleRate, pause));
  }
  const left = song[0] ?? new Float32Array(0);
  const right = song[1] ?? left;

  const model = networks(await load(progress));
  await pause();

  const parts: Record<"voice" | "music", Blob[]> = { voice: [], music: [] };
  const stage = "Separating the voice";
  let voiceEnergy = 0;
  progress({ done: 0, total: 1, stage });
  await findVoice(
    [left, right],
    model,
    (voice, start) => {
      const stretch = song.map((_, side) => voice[side] ?? voice[0]);
      const rest = stretch.map((plane, side) => without(song[side] ?? left, plane, start));
      voiceEnergy += energy(stretch);
      parts.voice.push(new Blob([pcm16(stretch) as BlobPart]));
      parts.music.push(new Blob([pcm16(rest) as BlobPart]));
    },
    async (done, total) => {
      progress({ done, total, stage });
      await pause();
    },
  );
  const wav = (list: Blob[]) =>
    new Blob([wavHeader(left.length, song.length, SPECTRUM.sampleRate) as BlobPart, ...list], {
      type: OUTPUTS.wav.mime,
    });
  return {
    kind: "separate",
    music: wav(parts.music),
    voice: wav(parts.voice),
    seconds: left.length / SPECTRUM.sampleRate,
    channels: song.length,
    voiceDb: decibels(voiceEnergy, energy(song)),
  };
}

/** The samples of this tool's own WAV, a second at a time. */
async function* seconds(wav: Blob, signal: Signal) {
  const channels = new DataView(await wav.slice(0, 44).arrayBuffer()).getUint16(22, true);
  const step = SPECTRUM.sampleRate * channels * 2;
  for (let at = 44; at < wav.size; at += step) {
    signal.throwIfAborted();
    const data = new Uint8Array(await wav.slice(at, at + step).arrayBuffer());
    yield { planes: planesOf(data, channels), done: Math.min(at + step, wav.size) / wav.size };
  }
}

const channelsOf = async (wav: Blob): Promise<1 | 2> =>
  new DataView(await wav.slice(0, 44).arrayBuffer()).getUint16(22, true) === 1 ? 1 : 2;

async function writeMp3(wav: Blob, onDone: (share: number) => void, signal: Signal) {
  const encoder = await createEncoder(
    "audio/mpeg",
    new URL(MP3_WASM_URL, self.location.origin).href,
  ).catch(() => {
    throw new ToolError(MESSAGES.encoderMissing);
  });
  encoder.configure({
    channels: await channelsOf(wav),
    sampleRate: SPECTRUM.sampleRate,
    bitrate: BITRATE,
  });
  // The encoder owns the bytes it returns until its next call, so each piece is copied.
  const chunks: Uint8Array[] = [];
  for await (const { planes, done } of seconds(wav, signal)) {
    chunks.push(encoder.encode(planes).slice());
    onDone(done);
  }
  chunks.push(encoder.finalize().slice());
  return new Blob(chunks as BlobPart[], { type: OUTPUTS.mp3.mime });
}

async function writeM4a(wav: Blob, onDone: (share: number) => void, signal: Signal) {
  const output = new Output({ format: new Mp4OutputFormat(), target: new BufferTarget() });
  const source = new AudioSampleSource({ codec: "aac", bitrate: BITRATE * 1000 });
  output.addAudioTrack(source);
  await output.start();
  let frames = 0;
  for await (const { planes, done } of seconds(wav, signal)) {
    const length = planes[0]?.length ?? 0;
    const data = new Float32Array(length * planes.length);
    for (const [side, plane] of planes.entries()) data.set(plane, side * length);
    const sample = new AudioSample({
      data,
      format: "f32-planar",
      numberOfChannels: planes.length,
      sampleRate: SPECTRUM.sampleRate,
      timestamp: frames / SPECTRUM.sampleRate,
    });
    await source.add(sample);
    sample.close();
    frames += length;
    onDone(done);
  }
  source.close();
  await output.finalize();
  if (!output.target.buffer) throw new ToolError(MESSAGES.encodeFailed);
  return new Blob([output.target.buffer], { type: OUTPUTS.m4a.mime });
}

defineWorker<Job, JobResult>(async (job, { progress, signal }) => {
  if (job.kind === "probe") return { kind: "probe", probe: await probe(job.file) };
  const failed = job.kind === "encode" ? MESSAGES.encodeFailed : MESSAGES.failed;
  try {
    if (job.kind === "separate") return await separate(job.file, progress, signal);
    const stage = `Writing the ${job.output.toUpperCase()}`;
    const onDone = (done: number) =>
      progress({ done: Math.round(done * 1000), total: 1000, stage });
    const write = job.output === "mp3" ? writeMp3 : writeM4a;
    return { kind: "encode", blob: await write(job.wav, onDone, signal) };
  } catch (caught) {
    if (caught instanceof ToolError || signal.aborted) throw caught;
    if (isOutOfMemory(caught)) throw new ToolError(MESSAGES.outOfMemory);
    throw new ToolError(failed);
  }
});
