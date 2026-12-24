import { defineWorker, ToolError } from "@networksinsights/tool-sdk/worker";
import { quantize } from "gifenc/dist/gifenc.esm.js";
import { compressGif, survey } from "./compress";
import { readGif } from "./gif-read";
import {
  checkGif,
  checkInput,
  factsOf,
  gentlest,
  type Job,
  type JobResult,
  LADDER,
  MESSAGES,
  recipeFor,
  settingsFor,
} from "./logic";

// The Web Worker of "GIF Compressor" (ADR 0051, ADR 0091). The GIF is read and packed again by this
// tool's own code, in gif-read.ts, compress.ts and gif-write.ts; gifenc only chooses the colours of
// frames that have too many (ADR 0061). For a wanted size, gentler settings are tried before
// stronger ones, and a try that is already too large stops at once.

const choose = (rgba: Uint8ClampedArray, colours: number) => quantize(rgba, colours);

defineWorker<Job, JobResult>(async (job, { progress, signal }) => {
  const bytes = new Uint8Array(await job.file.arrayBuffer());
  const gif = readGif(bytes);
  const problem = checkGif(gif);
  if (problem || !gif) throw new ToolError(problem ?? MESSAGES.unreadable);
  const facts = factsOf(gif);
  if (job.kind === "read") return { kind: "read", facts };

  const wrong = Object.values(checkInput(job.input, facts))[0];
  if (wrong) throw new ToolError(wrong);
  const total = gif.frames.length;
  const found = survey(bytes, gif, (done) =>
    progress({ done: Math.round((done / total) * 100), total: 1000, stage: "Looking at the GIF" }),
  );
  // Lets a cancel message in: the work itself never waits for anything.
  const breathe = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
  await breathe();
  signal.throwIfAborted();

  const one = recipeFor(job.input, facts);
  const attempt = (recipe: (typeof LADDER)[number], limit: number, from: number, share: number) =>
    compressGif(
      bytes,
      gif,
      found,
      settingsFor(recipe, facts),
      choose,
      (done) =>
        progress({
          done: Math.min(999, Math.round(100 + 900 * (from + (share * done) / total))),
          total: 1000,
          stage: one ? "Packing the frames" : "Trying settings for this size",
        }),
      limit,
    );

  let recipe = one;
  let made: ReturnType<typeof compressGif> = null;
  let reached = true;
  if (recipe) made = attempt(recipe, bytes.length, 0, 1);
  else {
    const target = Math.min(job.input.targetKb * 1024, bytes.length - 1);
    let tries = 0;
    const best = gentlest(LADDER.length, (step) => {
      const rung = LADDER[step];
      return rung ? attempt(rung, target, tries++ / 5, 1 / 5) : null;
    });
    recipe = LADDER[best.step] ?? LADDER[LADDER.length - 1] ?? null;
    if (!recipe) throw new ToolError(MESSAGES.failed);
    made = best.value;
    reached = made !== null;
    if (!made) made = attempt(recipe, bytes.length, 0.8, 0.2);
  }
  const settings = settingsFor(recipe, facts);
  const smaller = made !== null && made.bytes.length < bytes.length;
  progress({ done: 1000, total: 1000, stage: "Done" });
  return {
    kind: "compress",
    blob: smaller && made ? new Blob([made.bytes as BlobPart], { type: "image/gif" }) : null,
    width: settings.width,
    height: settings.height,
    frames: made?.frames ?? 0,
    recipe,
    reached,
  };
});
