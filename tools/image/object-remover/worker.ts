import { defineWorker, ToolError } from "@networksinsights/tool-sdk/worker";
import * as ort from "onnxruntime-web/wasm";
import {
  checkMask,
  composite,
  ENGINE,
  GROW,
  grow,
  isOutOfMemory,
  type Job,
  type JobResult,
  joinParts,
  MESSAGES,
  MODEL,
  matches,
  modelBytes,
  modelInputs,
  toHex,
} from "./logic";

// The Web Worker of "Object Remover" (ADR 0057, ADR 0066, ADR 0084). On the first job it fetches
// MI-GAN's two parts from /models/, checks each one's SHA-256, joins them and checks the whole
// model too; nothing is kept unless every check passes. ONNX Runtime Web's plain WebAssembly
// backend runs it on one thread (the site is not cross-origin isolated). The page sends the
// picture's pixels and the mask; the mask is widened, MI-GAN fills it, and only the widened mask
// takes the model's colours, so every other pixel comes back as it was sent.

let session: Promise<ort.InferenceSession> | undefined;

type Progress = (progress: { done: number; total: number; stage?: string }) => void;

/** One part, read with progress, then checked; any mismatch refuses the whole download. */
async function fetchChecked(
  part: { url: string; sha256: string; bytes: number },
  onBytes: (count: number) => void,
): Promise<Uint8Array> {
  const response = await fetch(part.url);
  if (!response.ok || !response.body) throw new ToolError(MESSAGES.modelFailed);
  const reader = response.body.getReader();
  const bytes = new Uint8Array(part.bytes);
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
  if (!matches(part, at, hex)) throw new ToolError(MESSAGES.modelFailed);
  return bytes;
}

function load(progress: Progress): Promise<ort.InferenceSession> {
  session ??= (async () => {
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
    const parts: Uint8Array[] = [];
    for (const part of MODEL.parts) parts.push(await fetchChecked(part, onBytes));
    const bytes = joinParts(parts);
    parts.length = 0;
    const hex = toHex(await crypto.subtle.digest("SHA-256", bytes));
    if (!matches(MODEL.model, bytes.length, hex)) throw new ToolError(MESSAGES.modelFailed);
    progress({ done: total, total, stage: "Starting the model" });
    return ort.InferenceSession.create(bytes, {
      executionProviders: ["wasm"],
      graphOptimizationLevel: "all",
    });
  })().catch((caught) => {
    session = undefined;
    if (caught instanceof ToolError) throw caught;
    if (isOutOfMemory(caught)) throw new ToolError(MESSAGES.outOfMemory);
    throw new ToolError(MESSAGES.modelFailed);
  });
  return session;
}

defineWorker<Job, JobResult>(
  async (job, { progress, signal }) => {
    const { width, height } = job;
    if (job.pixels.length !== width * height * 4 || job.mask.length !== width * height) {
      throw new ToolError(MESSAGES.failed);
    }
    const refused = checkMask(job.mask);
    if (refused) throw new ToolError(refused);

    const model = await load(progress);
    signal.throwIfAborted();

    progress({ done: 0, total: 1, stage: "Filling the marked area" });
    try {
      const mask = grow(job.mask, width, height, GROW);
      const inputs = modelInputs(job.pixels, mask, width, height);
      const image = new ort.Tensor("uint8", inputs.image, [1, 3, height, width]);
      const keep = new ort.Tensor("uint8", inputs.mask, [1, 1, height, width]);
      const { result } = await model.run({ image, mask: keep });
      image.dispose();
      keep.dispose();
      if (!result || result.data.length !== 3 * width * height)
        throw new ToolError(MESSAGES.failed);
      const pixels = composite(job.pixels, result.data as Uint8Array, mask, width, height);
      result.dispose();
      signal.throwIfAborted();
      progress({ done: 1, total: 1, stage: "Done" });
      return { pixels };
    } catch (caught) {
      if (caught instanceof ToolError || signal.aborted) throw caught;
      if (isOutOfMemory(caught)) throw new ToolError(MESSAGES.outOfMemory);
      throw new ToolError(MESSAGES.failed);
    }
  },
  { transfer: (result) => [result.pixels.buffer] },
);
