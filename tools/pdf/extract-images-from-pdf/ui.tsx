import {
  Alert,
  Button,
  Checkbox,
  createWorkerClient,
  Dropzone,
  FileResult,
  FileResultList,
  Progress,
  saveFile,
  WorkerJobError,
} from "@ui";
import { useEffect, useRef, useState } from "react";
import {
  checkFile,
  type Extracted,
  type Extraction,
  formatSize,
  imageNames,
  isTiny,
  type Job,
  type JobResult,
  LIMITS,
  MESSAGES,
  SHOWN,
  TINY,
  zipName,
} from "./logic";

// The workspace of Extract Images from PDF. worker.ts takes the pictures out as soon as a PDF is
// chosen; the page lists them with a preview, a few at a time, and saves one or a ZIP of all.

const client = createWorkerClient<Job, JobResult>(
  () => new Worker(new URL("./worker.ts", import.meta.url), { type: "module" }),
);

const failure = (caught: unknown) =>
  caught instanceof WorkerJobError && caught.expected ? caught.message : MESSAGES.failed;

const plural = (count: number, one: string, many: string) =>
  `${count.toLocaleString("en")} ${count === 1 ? one : many}`;

interface Row {
  image: Extracted;
  name: string;
  url: string;
}

export default function ToolUi() {
  const [file, setFile] = useState<File | null>(null);
  const [extraction, setExtraction] = useState<Extraction | null>(null);
  const [rows, setRows] = useState<Row[]>([]);
  const [hideTiny, setHideTiny] = useState(false);
  const [shown, setShown] = useState<number>(SHOWN);
  const [progress, setProgress] = useState<{ value: number; stage: string } | null>(null);
  const [zipping, setZipping] = useState(false);
  const [error, setError] = useState("");
  const running = useRef<AbortController | null>(null);

  useEffect(() => () => running.current?.abort(), []);
  useEffect(() => () => rows.forEach(({ url }) => void URL.revokeObjectURL(url)), [rows]);

  const choose = async ([chosen]: File[]) => {
    if (!chosen) return;
    running.current?.abort();
    const controller = new AbortController();
    running.current = controller;
    setFile(null);
    setExtraction(null);
    setRows([]);
    setShown(SHOWN);
    setProgress(null);
    const problem = checkFile(chosen);
    setError(problem ?? "");
    if (problem) return;
    setFile(chosen);
    setProgress({ value: 0, stage: "Opening the PDF" });
    try {
      const result = await client.run(
        { kind: "extract", file: chosen },
        {
          signal: controller.signal,
          onProgress: ({ done, total, stage }) =>
            setProgress({ value: Math.round((done / total) * 100), stage: stage ?? "Working" }),
        },
      );
      if (controller.signal.aborted || result.kind !== "extract") return;
      const { images } = result.extraction;
      const names = imageNames(chosen.name, images);
      setRows(
        images.map((image, index) => ({
          image,
          name: names[index] ?? "",
          url: URL.createObjectURL(image.blob),
        })),
      );
      setExtraction(result.extraction);
    } catch (caught) {
      if (controller.signal.aborted) return;
      setError(failure(caught));
    }
    setProgress(null);
  };

  const tiny = rows.filter(({ image }) => isTiny(image)).length;
  const wanted = hideTiny ? rows.filter(({ image }) => !isTiny(image)) : rows;
  const bytes = wanted.reduce((sum, { image }) => sum + image.blob.size, 0);

  const saveAll = async () => {
    if (!file) return;
    setZipping(true);
    setError("");
    try {
      const result = await client.run({
        kind: "zip",
        files: wanted.map(({ image, name }) => ({ name, blob: image.blob })),
      });
      if (result.kind === "zip")
        saveFile(new Blob([result.bytes], { type: "application/zip" }), zipName(file.name), {
          type: "application/zip",
          extension: "zip",
        });
    } catch (caught) {
      setError(failure(caught));
    }
    setZipping(false);
  };

  const saveOne = ({ image, name }: Row) =>
    saveFile(image.blob, name, { type: image.blob.type, extension: image.type });

  return (
    <>
      <Dropzone
        id="extract-images-from-pdf-file"
        accept="application/pdf,.pdf"
        multiple={false}
        title="Drop a PDF here"
        hint={`One PDF, up to ${formatSize(LIMITS.maxInputBytes)}`}
        onFiles={(files) => void choose(files)}
      />
      {progress && <Progress value={progress.value} label={progress.stage} />}
      {error && (
        <Alert tone="danger" title="It did not work">
          {error}
        </Alert>
      )}
      {extraction && file && (
        <>
          <p className="text-sm" role="status" id="extract-images-from-pdf-summary">
            {extraction.images.length === 0
              ? `No pictures in ${file.name}`
              : `${plural(wanted.length, "picture", "pictures")} from ${file.name}, ${formatSize(bytes)}`}
          </p>
          {extraction.images.length === 0 && extraction.tooLarge + extraction.failed === 0 && (
            <Alert tone="info" title="Nothing to extract">
              {MESSAGES.none}
            </Alert>
          )}
          {(extraction.tooLarge > 0 || extraction.failed > 0 || extraction.cut) && (
            <Alert tone="warning" title="Not everything is here">
              {extraction.tooLarge > 0 && (
                <p>
                  {plural(extraction.tooLarge, "picture has", "pictures have")} more than{" "}
                  {LIMITS.maxPixels / 1_000_000} megapixels, too large to convert here.
                </p>
              )}
              {extraction.failed > 0 && (
                <p>
                  {plural(extraction.failed, "picture or page", "pictures or pages")} could not be
                  read.
                </p>
              )}
              {extraction.cut && (
                <p>
                  The limit of {LIMITS.maxImages.toLocaleString("en")} pictures or{" "}
                  {formatSize(LIMITS.maxOutputBytes)} was reached. Split the PDF to get the rest.
                </p>
              )}
            </Alert>
          )}
        </>
      )}
      {rows.length > 0 && (
        <>
          {tiny > 0 && (
            <Checkbox
              id="extract-images-from-pdf-tiny"
              label={`Hide ${plural(tiny, "tiny picture", "tiny pictures")}, smaller than ${TINY} by ${TINY} pixels`}
              checked={hideTiny}
              onChange={(event) => setHideTiny(event.target.checked)}
            />
          )}
          <div className="ni-workspace__actions">
            <Button
              variant="primary"
              disabled={wanted.length === 0}
              loading={zipping}
              onClick={() => void saveAll()}
            >
              Download all as ZIP
            </Button>
          </div>
          <FileResultList label="Pictures">
            {wanted.slice(0, shown).map((row) => (
              <FileResult
                key={row.image.id}
                name={row.name}
                meta={[
                  `${row.image.width} × ${row.image.height}`,
                  row.image.type === "jpg" ? "JPG, original" : "PNG",
                  formatSize(row.image.blob.size),
                  `page ${row.image.page}`,
                  ...(row.image.uses > 1 ? [`used ${row.image.uses} times`] : []),
                ].join(", ")}
                previewSrc={row.url}
                previewAlt={`Picture from page ${row.image.page}`}
                state="done"
                actions={
                  <Button
                    size="sm"
                    aria-label={`Download ${row.name}`}
                    onClick={() => saveOne(row)}
                  >
                    Download
                  </Button>
                }
              />
            ))}
          </FileResultList>
          {wanted.length > shown && (
            <Button onClick={() => setShown(shown + SHOWN)}>
              {`Show ${Math.min(SHOWN, wanted.length - shown)} more`}
            </Button>
          )}
        </>
      )}
    </>
  );
}
