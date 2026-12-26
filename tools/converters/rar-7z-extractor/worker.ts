import { cleanPath, uniqueName } from "@networksinsights/tool-sdk/archive-names";
import { defineWorker, ToolError, type WorkerContext } from "@networksinsights/tool-sdk/worker";
import SevenZip from "7z-wasm/7zz.umd.js";
import { Zip, ZipDeflate } from "fflate";
import {
  type Archive,
  type Ask,
  extractArguments,
  formatOf,
  inside,
  isLockedIndex,
  isTroubled,
  type Job,
  type JobResult,
  LIMITS,
  listArguments,
  listErrors,
  listingProblem,
  MESSAGES,
  readListing,
  readTroubles,
  SEVEN_ASSETS,
  SEVEN_HEAD,
  sevenIndex,
} from "./logic";
import { bytesOf, type CreateSeven, mountFiles, runSeven, type SevenFs, takeOut } from "./seven";

// The Web Worker of "RAR and 7Z Extractor" (ADR 0101): 7-Zip as WebAssembly, fetched unmodified from
// this site, lists an archive and takes files out in memory. The archive is read where it is on the
// disk, and neither it nor its password leaves the device.

const create = SevenZip as unknown as CreateSeven;
const options = {
  locateFile: (name: string) => new URL(`${SEVEN_ASSETS}${name}`, self.location.origin).href,
};

/** Bytes given to the ZIP writer at a time. */
const PIECE = 1024 * 1024;

async function prepare({ files, joined, password }: Archive) {
  const [first] = files;
  if (!first) throw new ToolError(MESSAGES.notArchive);
  const format = formatOf(new Uint8Array(await first.slice(0, 8).arrayBuffer()));
  if (format === null) throw new ToolError(MESSAGES.notArchive);
  // The parts of a split 7Z are one file cut into pieces; those of a RAR are archives of their own.
  const parts = joined
    ? [{ name: "archive.7z", data: new Blob(files) }]
    : files.map((file) => ({ name: file.name, data: file as Blob }));
  const ask: Ask = { format, archive: `/in/${inside(parts[0]?.name ?? "")}`, password };
  return { ask, mount: mountFiles(parts), data: parts[0]?.data ?? first };
}

/** Whether even the names in a 7Z are locked. */
async function namesLocked(data: Blob): Promise<boolean> {
  const bytes = async (from: number, to: number) =>
    new Uint8Array(await data.slice(from, to).arrayBuffer());
  const index = sevenIndex(await bytes(0, SEVEN_HEAD));
  return index !== null && isLockedIndex(await bytes(index.from, index.to), index.crc);
}

async function list(archive: Archive): Promise<JobResult> {
  const { ask, mount, data } = await prepare(archive);
  const run = await runSeven(create, options, mount, listArguments(ask), LIMITS.maxUnpackedBytes);
  const listing = readListing(run.out);
  const [trouble] = readTroubles([...listErrors(run.out), ...run.errors]);
  if (
    trouble?.message === MESSAGES.wrongPassword ||
    (!listing && ask.format === "7z" && (await namesLocked(data)))
  )
    return { kind: "locked", tried: archive.password !== "" };
  if (trouble?.message === MESSAGES.missingPart) throw new ToolError(MESSAGES.missingPart);
  if (!listing || (trouble && listing.files.length === 0))
    throw new ToolError(
      trouble && trouble.message !== MESSAGES.cut ? trouble.message : MESSAGES.damaged,
    );
  const problem = listingProblem(listing);
  if (problem) throw new ToolError(problem);
  return { kind: "list", listing };
}

const stopFor = (stopped: boolean) => {
  if (stopped) throw new ToolError(MESSAGES.bomb);
};

async function one(
  archive: Archive,
  entry: Extract<Job, { kind: "one" }>["entry"],
): Promise<JobResult> {
  const { ask, mount } = await prepare(archive);
  const parts = extractArguments(ask, entry.path);
  const run = await runSeven(create, options, mount, parts, LIMITS.maxUnpackedBytes);
  stopFor(run.stopped);
  // The files before the place where an archive is cut are whole; 7-Zip names the one that is not.
  const troubles = readTroubles(run.errors, true);
  const trouble = troubles.find(({ message }) => message !== MESSAGES.cut);
  if (trouble) throw new ToolError(trouble.message);
  if (run.code === null || (run.code > 1 && troubles.length === 0))
    throw new ToolError(entry.locked ? MESSAGES.wrongForFile : MESSAGES.damagedFile);
  const taken = takeOut(run.fs).files[entry.turn];
  if (!taken) throw new ToolError(MESSAGES.notFound);
  return { kind: "one", blob: new Blob([bytesOf(run.fs, taken.full)]) };
}

/** A date a ZIP can hold. */
const zipDate = (date: Date) => {
  const year = date.getFullYear();
  return year >= 1980 && year < 2100 ? date : new Date(1980, 0, 1);
};

function zipped(
  fs: SevenFs,
  files: ReturnType<typeof takeOut>["files"],
  step: (done: number) => void,
): Blob {
  const parts: Uint8Array[] = [];
  let failure: Error | null = null;
  const zip = new Zip((error, data) => {
    if (error) failure = error;
    else parts.push(data);
  });
  const taken = new Set<string>();
  files.forEach(({ path, full, modified }, index) => {
    const entry = new ZipDeflate(uniqueName(cleanPath(path).path || `file-${index + 1}`, taken), {
      level: 6,
    });
    entry.mtime = zipDate(modified);
    zip.add(entry);
    const bytes = bytesOf(fs, full);
    for (let at = 0; at < bytes.length; at += PIECE) entry.push(bytes.subarray(at, at + PIECE));
    entry.push(new Uint8Array(0), true);
    // Its memory is free again before the next one is packed.
    fs.unlink(full);
    step(index + 1);
  });
  zip.end();
  if (failure) throw failure;
  return new Blob(parts as BlobPart[], { type: "application/zip" });
}

async function all(
  archive: Archive,
  { bytes: declared, locked }: Extract<Job, { kind: "all" }>,
  { progress }: Pick<WorkerContext, "progress">,
): Promise<JobResult> {
  if (declared > LIMITS.maxUnpackedBytes) throw new ToolError(MESSAGES.tooBig);
  const { ask, mount } = await prepare(archive);
  const total = Math.max(declared, 1);
  let told = 0;
  const run = await runSeven(
    create,
    options,
    mount,
    extractArguments(ask),
    LIMITS.maxUnpackedBytes,
    (bytes) => {
      if (bytes - told < total / 100) return;
      told = bytes;
      progress({ done: Math.min(bytes, total), total, stage: "Unpacking" });
    },
  );
  stopFor(run.stopped);
  const left = readTroubles(run.errors).filter(({ message }) => message !== MESSAGES.cut);
  const { files } = takeOut(run.fs);
  // 7-Zip leaves the beginning of a damaged file behind: that is not given as if it were whole.
  const whole = files.filter(({ path }) => !isTroubled(path, left));
  const fatal = left.find((trouble) => trouble.path === null);
  if (run.code === null && !fatal)
    throw new ToolError(locked ? MESSAGES.wrongPassword : MESSAGES.damaged);
  if (whole.length === 0) throw new ToolError((fatal ?? left[0])?.message ?? MESSAGES.nothing);
  if (fatal) throw new ToolError(fatal.message);
  const blob = zipped(run.fs, whole, (done) =>
    progress({ done, total: whole.length, stage: "Making the ZIP" }),
  );
  return { kind: "all", blob, saved: whole.length, left };
}

defineWorker<Job, JobResult>(async (job, context) => {
  switch (job.kind) {
    case "list":
      return list(job.archive);
    case "one":
      return one(job.archive, job.entry);
    case "all":
      return all(job.archive, job, context);
  }
});
