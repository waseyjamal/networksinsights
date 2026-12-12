import {
  byteDecoder,
  DECODER_SHAPE,
  decodeTokens,
  ENGINE,
  isOutOfMemory,
  isSilent,
  joinParts,
  logMel,
  MAX_TOKENS,
  MEL,
  MIN_TAIL_SAMPLES,
  MODEL,
  type ModelFile,
  matches,
  melContext,
  modelBytes,
  pickTimestampedToken,
  resample,
  SAMPLE_RATE,
  splitTimestamped,
  TOKENS,
  toHex,
  tokenTable,
  toMono,
  WINDOW_SAMPLES,
} from "@networksinsights/tool-sdk/whisper";
import { defineWorker, ToolError } from "@networksinsights/tool-sdk/worker";
import { ALL_FORMATS, AudioSampleSink, BlobSource, Input } from "mediabunny";
import * as ort from "onnxruntime-web/wasm";
import {
  buildCues,
  checkDuration,
  formatSeconds,
  type Job,
  type JobResult,
  MESSAGES,
  PROMPT,
  type Segment,
} from "./logic";

// The Web Worker of "Auto Subtitle Generator" (ADR 0057, ADR 0066, ADR 0068). It fetches Whisper
// tiny exactly as Speech to Text does: the encoder, the decoder's two parts and the vocabulary come
// from /models/, each checked against its SHA-256, then the joined decoder is checked too, and
// nothing is kept unless every check passes. Mediabunny reads the sound track of the video or
// recording, which becomes 16 kHz mono. Whisper then hears 30 seconds at a time with timestamps:
// when a sentence runs past the end of a window, the next window starts where the last whole
// sentence ended, as Whisper's own transcribe() does, so no sentence is cut. One thread: the site
// is not cross-origin isolated.

interface Model {
  encoder: ort.InferenceSession;
  decoder: ort.InferenceSession;
  table: string[];
}

let model: Model | undefined;

type Signal = { aborted: boolean; throwIfAborted(): void };
type Progress = (progress: { done: number; total: number; stage?: string }) => void;

/** One file, read with progress, then checked; any mismatch refuses the whole download. */
async function fetchChecked(
  file: ModelFile,
  signal: AbortSignal,
  onBytes: (count: number) => void,
): Promise<Uint8Array> {
  const response = await fetch(file.url, { signal });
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

async function load(signal: AbortSignal, progress: Progress): Promise<Model> {
  if (model) return model;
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
  const encoderBytes = await fetchChecked(MODEL.encoder, signal, onBytes);
  const parts: Uint8Array[] = [];
  for (const part of MODEL.decoderParts) parts.push(await fetchChecked(part, signal, onBytes));
  const vocabBytes = await fetchChecked(MODEL.vocab, signal, onBytes);
  const decoderBytes = joinParts(parts);
  parts.length = 0;
  const joined = toHex(await crypto.subtle.digest("SHA-256", decoderBytes));
  if (!matches(MODEL.decoder, decoderBytes.length, joined))
    throw new ToolError(MESSAGES.modelFailed);
  signal.throwIfAborted();

  progress({ done: total, total, stage: "Starting the model" });
  const options: ort.InferenceSession.SessionOptions = {
    executionProviders: ["wasm"],
    graphOptimizationLevel: "all",
  };
  const encoder = await ort.InferenceSession.create(encoderBytes, options);
  const decoder = await ort.InferenceSession.create(decoderBytes, options);
  const vocab = JSON.parse(new TextDecoder().decode(vocabBytes)) as Record<string, number>;
  model = { encoder, decoder, table: tokenTable(vocab) };
  return model;
}

const open = (file: Blob) => new Input({ source: new BlobSource(file), formats: ALL_FORMATS });

async function probe(file: Blob): Promise<number> {
  const input = open(file);
  try {
    if (!(await input.canRead())) throw new ToolError(MESSAGES.notMedia);
    const track = await input.getPrimaryAudioTrack();
    if (!track) throw new ToolError(MESSAGES.noAudio);
    const seconds = await input.computeDuration();
    const refused = checkDuration(seconds);
    if (refused) throw new ToolError(refused);
    if (!(await track.canDecode())) throw new ToolError(MESSAGES.cannotDecode);
    return seconds;
  } catch (caught) {
    if (caught instanceof ToolError) throw caught;
    throw new ToolError(MESSAGES.unreadable);
  } finally {
    input.dispose();
  }
}

/** The whole sound track as 16 kHz mono. */
async function decode(file: Blob, signal: Signal): Promise<Float32Array> {
  const input = open(file);
  try {
    const track = await input.getPrimaryAudioTrack();
    if (!track) throw new ToolError(MESSAGES.noAudio);
    const channels = track.numberOfChannels;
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
    return resample(toMono(planes), track.sampleRate, SAMPLE_RATE);
  } finally {
    input.dispose();
  }
}

/** One window through the encoder, then the decoder greedily with timestamps and its cache. */
async function hearWindow(loaded: Model, features: Float32Array, signal: Signal) {
  const { encoder, decoder } = loaded;
  const encoded = await encoder.run({
    input_features: new ort.Tensor("float32", features, [1, MEL.bins, MEL.frames]),
  });
  const { last_hidden_state: hidden } = encoded;
  if (!hidden) throw new ToolError(MESSAGES.failed);
  signal.throwIfAborted();

  const empty = () =>
    new ort.Tensor("float32", new Float32Array(0), [
      1,
      DECODER_SHAPE.heads,
      0,
      DECODER_SHAPE.headSize,
    ]);
  let past: Record<string, ort.Tensor> = {};
  for (const name of decoder.inputNames)
    if (name.startsWith("past_key_values")) past[name] = empty();
  const tokens: number[] = [...PROMPT];
  try {
    for (let step = 0; step < MAX_TOKENS; step++) {
      signal.throwIfAborted();
      const first = step === 0;
      const ids = first ? tokens : tokens.slice(-1);
      const output = await decoder.run({
        input_ids: new ort.Tensor("int64", BigInt64Array.from(ids, BigInt), [1, ids.length]),
        encoder_hidden_states: hidden,
        use_cache_branch: new ort.Tensor("bool", [!first], [1]),
        ...past,
      });
      const { logits } = output;
      if (!logits) throw new ToolError(MESSAGES.failed);
      const vocabulary = logits.dims[2] ?? 0;
      const next = pickTimestampedToken(
        logits.data as Float32Array,
        ((logits.dims[1] ?? 1) - 1) * vocabulary,
        vocabulary,
        tokens.slice(PROMPT.length),
      );
      logits.dispose();
      const kept: Record<string, ort.Tensor> = {};
      for (const name of decoder.outputNames) {
        if (!name.startsWith("present")) continue;
        const key = name.replace("present", "past_key_values");
        const tensor = output[name];
        if (!tensor) continue;
        // After the first step the decoder hands back an empty cross-attention cache: keep the old.
        const old = past[key];
        if (!first && name.includes(".encoder.") && old) {
          tensor.dispose();
          kept[key] = old;
        } else {
          old?.dispose();
          kept[key] = tensor;
        }
      }
      past = kept;
      if (next === TOKENS.endOfText) break;
      tokens.push(next);
    }
  } finally {
    for (const tensor of Object.values(past)) tensor.dispose();
    hidden.dispose();
  }
  return tokens.slice(PROMPT.length);
}

/** Below this, a window that ended mid-sentence moves on by the whole window, never stalling. */
const MIN_ADVANCE_SECONDS = 1;

defineWorker<Job, JobResult>(async (job, { progress, signal }) => {
  if (job.kind === "status") return { kind: "status", loaded: model !== undefined };
  if (job.kind === "probe")
    return { kind: "probe", probe: { durationSeconds: await probe(job.file) } };

  try {
    const seconds = await probe(job.file);
    const loaded = await load(signal as unknown as AbortSignal, progress);
    signal.throwIfAborted();

    progress({ done: 0, total: 1, stage: "Decoding the sound" });
    let samples: Float32Array;
    try {
      samples = await decode(job.file, signal);
    } catch (caught) {
      if (caught instanceof ToolError || signal.aborted) throw caught;
      if (isOutOfMemory(caught)) throw new ToolError(MESSAGES.outOfMemory);
      throw new ToolError(MESSAGES.cannotDecode);
    }
    const context = melContext();
    const bytes = byteDecoder();
    const segments: Segment[] = [];
    const total = samples.length;
    let seek = 0;
    while (seek < total && (seek === 0 || total - seek >= MIN_TAIL_SAMPLES)) {
      signal.throwIfAborted();
      const end = Math.min(total, seek + WINDOW_SAMPLES);
      const offset = seek / SAMPLE_RATE;
      progress({
        done: seek,
        total,
        stage: `Listening from ${formatSeconds(offset)} of ${formatSeconds(seconds)}`,
      });
      const slice = samples.subarray(seek, end);
      const windowSeconds = (end - seek) / SAMPLE_RATE;
      if (isSilent(slice)) {
        seek = end;
        continue;
      }
      const tokens = await hearWindow(loaded, logMel(context, slice), signal);
      const heard = splitTimestamped(tokens, windowSeconds);
      for (const part of heard.segments) {
        segments.push({
          start: offset + part.start,
          end: offset + part.end,
          text: decodeTokens(part.tokens, loaded.table, bytes),
        });
      }
      const advance = heard.advance < MIN_ADVANCE_SECONDS ? windowSeconds : heard.advance;
      seek = Math.min(end, seek + Math.round(advance * SAMPLE_RATE));
    }
    const cues = buildCues(segments, seconds);
    if (cues.length === 0) throw new ToolError(MESSAGES.silent);
    progress({ done: total, total, stage: "Done" });
    return { kind: "subtitle", cues, durationSeconds: seconds };
  } catch (caught) {
    if (caught instanceof ToolError || signal.aborted) throw caught;
    if (isOutOfMemory(caught)) throw new ToolError(MESSAGES.outOfMemory);
    if (model === undefined) throw new ToolError(MESSAGES.modelFailed);
    throw new ToolError(MESSAGES.failed);
  }
});
