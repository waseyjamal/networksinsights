import {
  Alert,
  Button,
  createWorkerClient,
  Dropzone,
  FileResult,
  FileResultList,
  Input,
  Progress,
  Select,
  saveFile,
  WorkerJobError,
} from "@ui";
import { useEffect, useRef, useState } from "react";
import {
  checkFile,
  checkInput,
  describeRecipe,
  formatSize,
  type GifFacts,
  type Job,
  type JobResult,
  LIMITS,
  MESSAGES,
  type Mode,
  outputName,
  saved,
} from "./logic";

// The workspace of GIF Compressor. Choosing a GIF starts worker.ts, which reads its size, frames
// and length; Compress sends the settings, and the new GIF is shown next to the original, both
// playing. The reader, the packer and gifenc load only with the worker (ADR 0061, ADR 0091).

const client = createWorkerClient<Job, JobResult>(
  () => new Worker(new URL("./worker.ts", import.meta.url), { type: "module" }),
);

const MODE_LABELS: Record<Mode, string> = {
  light: "Light: hardly visible",
  medium: "Medium: a little grain",
  strong: "Strong: visible grain",
  target: "Aim for a file size",
  custom: "My own settings",
};

interface Source {
  file: File;
  url: string;
  facts: GifFacts;
}

interface Output {
  blob: Blob;
  url: string;
  name: string;
  meta: string;
  note: string;
}

const failure = (caught: unknown, fallback: string) =>
  caught instanceof WorkerJobError && caught.expected ? caught.message : fallback;

const plural = (count: number, one: string) => `${count} ${one}${count === 1 ? "" : "s"}`;

export default function ToolUi() {
  const [source, setSource] = useState<Source | null>(null);
  const [fileError, setFileError] = useState("");
  const [mode, setMode] = useState<Mode>("medium");
  const [fields, setFields] = useState({
    loss: "16",
    colours: "128",
    width: "",
    step: "1",
    targetKb: "1000",
  });
  const [progress, setProgress] = useState<{ value: number; stage: string } | null>(null);
  const [output, setOutput] = useState<Output | null>(null);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const job = useRef<AbortController | null>(null);
  const urls = useRef<string[]>([]);

  useEffect(
    () => () => {
      job.current?.abort();
      for (const url of urls.current) URL.revokeObjectURL(url);
    },
    [],
  );

  const show = (blob: Blob) => {
    const url = URL.createObjectURL(blob);
    urls.current.push(url);
    return url;
  };

  const clear = () => {
    setOutput(null);
    setError("");
    setNote("");
  };

  const open = async (files: File[]) => {
    const file = files[0];
    if (!file) return;
    job.current?.abort();
    clear();
    setSource(null);
    setProgress(null);
    setFileError("");
    for (const url of urls.current.splice(0)) URL.revokeObjectURL(url);
    const problem = checkFile(file);
    if (problem) {
      setFileError(`${file.name}: ${problem}`);
      return;
    }
    const controller = new AbortController();
    job.current = controller;
    try {
      const result = await client.run({ kind: "read", file }, { signal: controller.signal });
      if (result.kind !== "read") return;
      setSource({ file, url: show(file), facts: result.facts });
      setFields((now) => ({ ...now, width: String(result.facts.width) }));
    } catch (caught) {
      if (!controller.signal.aborted)
        setFileError(`${file.name}: ${failure(caught, MESSAGES.unreadable)}`);
    }
  };

  const input = {
    mode,
    loss: Number(fields.loss || Number.NaN),
    colours: Number(fields.colours || Number.NaN),
    width: Number(fields.width || Number.NaN),
    step: Number(fields.step),
    targetKb: Number(fields.targetKb || Number.NaN),
  };
  const problems = source ? checkInput(input, source.facts) : {};
  const set = (key: keyof typeof fields) => (event: { target: { value: string } }) => {
    clear();
    setFields((now) => ({ ...now, [key]: event.target.value }));
  };

  const compress = async () => {
    if (!source || Object.keys(problems).length > 0) return;
    clear();
    const controller = new AbortController();
    job.current = controller;
    setProgress({ value: 0, stage: "Reading" });
    try {
      const result = await client.run(
        { kind: "compress", file: source.file, input },
        {
          signal: controller.signal,
          onProgress: ({ done, total, stage }) =>
            setProgress({ value: Math.round((done / total) * 100), stage: stage ?? "Working" }),
        },
      );
      if (result.kind !== "compress") return;
      if (!result.blob) {
        setNote(MESSAGES.notSmaller);
        return;
      }
      setOutput({
        blob: result.blob,
        url: show(result.blob),
        name: outputName(source.file.name),
        meta: `${formatSize(source.file.size)} → ${formatSize(result.blob.size)}, smaller by ${saved(source.file.size, result.blob.size)}. ${result.width} × ${result.height}, ${plural(result.frames, "frame")}`,
        note: `Done with ${describeRecipe(result.recipe)}.`,
      });
      if (!result.reached) setNote(MESSAGES.notReached(`${fields.targetKb} KB`));
    } catch (caught) {
      if (!controller.signal.aborted) setError(failure(caught, MESSAGES.failed));
    } finally {
      if (job.current === controller) setProgress(null);
    }
  };

  const facts = source?.facts;
  return (
    <>
      <Dropzone
        id="gif-compressor-file"
        accept="image/gif,.gif"
        multiple={false}
        title="Drop a GIF here"
        hint={`or click to choose, up to ${formatSize(LIMITS.maxInputBytes)}`}
        onFiles={(files) => void open(files)}
      />
      {fileError && (
        <Alert tone="warning" title="This file was not opened">
          {fileError}
        </Alert>
      )}

      {source && facts && (
        <>
          <p className="text-sm text-fg-muted" id="gif-compressor-facts">
            {`${source.file.name}: ${formatSize(source.file.size)}, ${facts.width} × ${facts.height}, ${plural(facts.frames, "frame")}, ${facts.seconds.toFixed(1)} s`}
          </p>
          {facts.cut && (
            <Alert tone="warning" title="The file is incomplete">
              {MESSAGES.cut}
            </Alert>
          )}
          <div className="grid items-start gap-4 sm:grid-cols-2">
            <Select
              id="gif-compressor-mode"
              label="How much smaller"
              value={mode}
              onChange={(event) => {
                clear();
                setMode(event.target.value as Mode);
              }}
            >
              {(Object.keys(MODE_LABELS) as Mode[]).map((one) => (
                <option key={one} value={one}>
                  {MODE_LABELS[one]}
                </option>
              ))}
            </Select>
            {mode === "target" && (
              <Input
                id="gif-compressor-target"
                label="Largest size in KB"
                hint="1 MB is 1,024 KB. The gentlest settings that fit are used."
                inputMode="numeric"
                value={fields.targetKb}
                error={problems.targetKb}
                onChange={set("targetKb")}
              />
            )}
            {mode === "custom" && (
              <>
                <Input
                  id="gif-compressor-loss"
                  label="Loss"
                  hint={`0 keeps every colour exact, ${LIMITS.maxLoss} is the most`}
                  inputMode="numeric"
                  value={fields.loss}
                  error={problems.loss}
                  onChange={set("loss")}
                />
                <Input
                  id="gif-compressor-colours"
                  label="Colours in a frame"
                  hint={`${LIMITS.minColours} to ${LIMITS.maxColours}`}
                  inputMode="numeric"
                  value={fields.colours}
                  error={problems.colours}
                  onChange={set("colours")}
                />
                <Input
                  id="gif-compressor-width"
                  label="Width in pixels"
                  hint={`The original is ${facts.width}. The height follows.`}
                  inputMode="numeric"
                  value={fields.width}
                  error={problems.width}
                  onChange={set("width")}
                />
                <Select
                  id="gif-compressor-step"
                  label="Frames"
                  hint="The GIF lasts as long as before"
                  value={fields.step}
                  onChange={set("step")}
                >
                  <option value="1">Keep every frame</option>
                  <option value="2">Keep every 2nd frame</option>
                  <option value="3">Keep every 3rd frame</option>
                  <option value="4">Keep every 4th frame</option>
                </Select>
              </>
            )}
          </div>
          <div className="ni-workspace__actions">
            <Button
              variant="primary"
              loading={progress !== null}
              disabled={Object.keys(problems).length > 0}
              onClick={() => void compress()}
            >
              Compress GIF
            </Button>
            {progress && (
              <Button
                variant="ghost"
                onClick={() => {
                  job.current?.abort();
                  setProgress(null);
                }}
              >
                Cancel
              </Button>
            )}
          </div>
        </>
      )}

      {progress && (
        <div className="grid gap-2">
          <Progress value={progress.value} label="Compressing the GIF" />
          <p className="text-sm text-fg-muted">{progress.stage}</p>
        </div>
      )}
      {error && (
        <p className="text-sm text-danger-text" role="alert">
          {error}
        </p>
      )}
      {note && (
        <Alert tone="info" title={output ? "Not as small as you asked" : "No smaller file"}>
          {note}
        </Alert>
      )}

      {source && (
        <div className="grid items-start gap-4 sm:grid-cols-2">
          <figure className="grid justify-items-center gap-2">
            <img
              src={source.url}
              alt="The original GIF, playing"
              className="max-h-80 w-auto max-w-full rounded-xl border border-border"
            />
            <figcaption className="text-sm text-fg-muted">
              Before: {formatSize(source.file.size)}
            </figcaption>
          </figure>
          {output && (
            <figure className="grid justify-items-center gap-2">
              <img
                id="gif-compressor-after"
                src={output.url}
                alt="The compressed GIF, playing"
                className="max-h-80 w-auto max-w-full rounded-xl border border-border"
              />
              <figcaption className="text-sm text-fg-muted">
                After: {formatSize(output.blob.size)}
              </figcaption>
            </figure>
          )}
        </div>
      )}

      {output && (
        <FileResultList label="Compressed GIF">
          <FileResult
            name={output.name}
            meta={output.meta}
            state="done"
            icon="image"
            actions={
              <Button
                size="sm"
                aria-label={`Download ${output.name}`}
                onClick={() => saveFile(output.blob, output.name, { type: "image/gif" })}
              >
                Download
              </Button>
            }
          >
            <span className="text-sm text-fg-muted">{output.note}</span>
          </FileResult>
        </FileResultList>
      )}
    </>
  );
}
