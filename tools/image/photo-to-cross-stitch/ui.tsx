import { safeFilename } from "@networksinsights/tool-sdk/download";
import { csvList } from "@networksinsights/tool-sdk/lists";
import {
  baseName,
  formatBytes,
  MAX_PICTURE_BYTES,
  PICTURE_ACCEPT,
  shrinkPixels,
} from "@networksinsights/tool-sdk/picture-input";
import {
  Alert,
  Button,
  Checkbox,
  createWorkerClient,
  Dropzone,
  Input,
  ListInput,
  openPicture,
  PictureError,
  Progress,
  pictureData,
  Select,
  StatGrid,
  saveFile,
  useListInput,
  usePreview,
  WorkerJobError,
} from "@ui";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  LOOKS,
  type LookId,
  PAPERS,
  type PaperId,
  SQUARES,
  type SquareId,
  SYMBOLS,
  sheetsFor,
} from "./chart";
import type { Job, JobResult } from "./jobs";
import {
  checkSettings,
  DEFAULTS,
  FABRICS,
  finishedSize,
  hexOf,
  LIMITS,
  MESSAGES,
  type Pattern,
  rowsFor,
  type Settings,
  threadsFrom,
} from "./logic";

// The workspace of Photo to Cross-Stitch Pattern: the photo, the size and the colours, the visitor's
// own list of threads if there is one, and the pattern on the page. worker.ts finds the colours and
// prints the chart.

const client = createWorkerClient<Job, JobResult>(
  () => new Worker(new URL("./worker.ts", import.meta.url), { type: "module" }),
);
const openList = async (file: File) => {
  const result = await client.run({ kind: "open", file });
  return result.kind === "open" ? result.sheets : [];
};
const findPattern = async (job: Job) => {
  const result = await client.run(job);
  if (result.kind !== "pattern") throw new Error("not a pattern");
  return result.pattern;
};

/** Four times the most stitches: enough to average from. */
const MOST_SIDE = 1200;

const wordsFor = (caught: unknown) =>
  caught instanceof WorkerJobError && caught.expected ? caught.message : MESSAGES.failed;

/** The pattern on a canvas, one small square for each stitch, with a line every ten. */
function drawPattern(canvas: HTMLCanvasElement, pattern: Pattern, square: number, grid: boolean) {
  canvas.width = pattern.width * square;
  canvas.height = pattern.height * square;
  const context = canvas.getContext("2d");
  if (!context) return;
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  const colors = pattern.colors.map(({ rgb }) => hexOf(rgb));
  pattern.cells.forEach((cell, index) => {
    const color = colors[cell];
    if (!color) return;
    context.fillStyle = color;
    context.fillRect(
      (index % pattern.width) * square,
      Math.floor(index / pattern.width) * square,
      square,
      square,
    );
  });
  if (!grid) return;
  context.fillStyle = "rgba(17, 24, 39, 0.45)";
  for (let x = 10; x < pattern.width; x += 10) context.fillRect(x * square, 0, 1, canvas.height);
  for (let y = 10; y < pattern.height; y += 10) context.fillRect(0, y * square, canvas.width, 1);
}

export default function ToolUi() {
  const [photo, setPhoto] = useState<{ name: string; pixels: ImageData } | null>(null);
  const [error, setError] = useState("");
  const [width, setWidth] = useState(String(DEFAULTS.width));
  const [colors, setColors] = useState(String(DEFAULTS.colors));
  const [dither, setDither] = useState(DEFAULTS.dither);
  const [tidy, setTidy] = useState(DEFAULTS.tidy);
  const [skipWhite, setSkipWhite] = useState(DEFAULTS.skipWhite);
  const [ownList, setOwnList] = useState(false);
  const [fabric, setFabric] = useState("14");
  const [paper, setPaper] = useState<PaperId>("a4");
  const [look, setLook] = useState<LookId>("both");
  const [square, setSquare] = useState<SquareId>("normal");
  /** What was typed beside each colour, by its code. */
  const [labels, setLabels] = useState<Readonly<Record<string, string>>>({});
  const [progress, setProgress] = useState<number | null>(null);
  const [message, setMessage] = useState("");
  const canvas = useRef<HTMLCanvasElement | null>(null);
  const turn = useRef(0);

  const list = useListInput({ open: openList, parse: csvList });
  const read = useMemo(() => (list.rows.length > 0 ? threadsFrom(list.rows) : null), [list.rows]);
  const threads = ownList && read?.ok ? read.threads : null;

  const settings = useMemo(
    (): Settings => ({
      width: width.trim() === "" ? Number.NaN : Number(width),
      colors: colors.trim() === "" ? Number.NaN : Number(colors),
      dither,
      tidy,
      skipWhite,
    }),
    [width, colors, dither, tidy, skipWhite],
  );
  const problems = checkSettings(settings, photo?.pixels ?? null);
  const usable = photo !== null && !problems.width && !problems.colors;

  const job = useMemo((): Job | null => {
    if (!usable || !photo) return null;
    const { pixels } = photo;
    const across = settings.width;
    const down = rowsFor(across, pixels);
    return {
      kind: "pattern",
      photo: {
        data: shrinkPixels(pixels.data, pixels.width, pixels.height, across, down),
        width: across,
        height: down,
      },
      settings,
      threads,
    };
  }, [usable, photo, settings, threads]);
  const preview = usePreview(findPattern, job, [job]);
  const pattern = job ? preview.result : null;

  useEffect(() => {
    if (!canvas.current || !pattern) return;
    drawPattern(canvas.current, pattern, Math.max(3, Math.floor(900 / pattern.width)), true);
    canvas.current.setAttribute(
      "data-drawn",
      `${pattern.width}x${pattern.height}x${pattern.colors.length}`,
    );
  }, [pattern]);

  const choose = async (file: File | undefined) => {
    if (!file) return;
    const own = ++turn.current;
    setMessage("");
    try {
      const bitmap = await openPicture(file);
      const pixels = pictureData(bitmap, MOST_SIDE);
      bitmap.close();
      if (own !== turn.current) return;
      setPhoto({ name: file.name, pixels });
      setLabels({});
      setError("");
    } catch (caught) {
      if (own === turn.current)
        setError(
          caught instanceof PictureError ? `${file.name}: ${caught.message}` : MESSAGES.failed,
        );
    }
  };

  const nameWith = (ending: string) =>
    safeFilename(`${baseName(photo?.name ?? "")}-cross-stitch.${ending}`, { extension: ending });

  const savePdf = async () => {
    if (!pattern) return;
    setProgress(0);
    setMessage("");
    try {
      const made = await client.run(
        {
          kind: "pdf",
          pattern,
          options: {
            paper,
            look,
            square,
            fabric: Number(fabric),
            labels: pattern.colors.map(({ rgb }) => labels[hexOf(rgb)] ?? ""),
          },
        },
        { onProgress: ({ done, total }) => setProgress((done / total) * 100) },
      );
      if (made.kind !== "pdf") return;
      const name = nameWith("pdf");
      saveFile(made.bytes, name);
      const lost = Object.keys(made.missing);
      setMessage(
        `Saved ${name}, ${made.pages} pages.${
          lost.length > 0 ? ` These letters could not be printed: ${lost.join(", ")}.` : ""
        }`,
      );
    } catch (caught) {
      setMessage(wordsFor(caught));
    } finally {
      setProgress(null);
    }
  };

  const savePicture = () => {
    if (!pattern) return;
    const target = document.createElement("canvas");
    drawPattern(target, pattern, 10, true);
    target.toBlob((blob) => {
      if (!blob) return setMessage(MESSAGES.failed);
      const { filename } = saveFile(blob, nameWith("png"));
      setMessage(`Saved ${filename}.`);
    }, "image/png");
  };

  const sheets = pattern && sheetsFor(pattern, { paper, square });
  const size = pattern && finishedSize(pattern.width, pattern.height, Number(fabric));

  return (
    <>
      <Dropzone
        id="stitch-photo"
        accept={PICTURE_ACCEPT}
        multiple={false}
        title={photo ? "Choose another photo" : "Drop one photo here"}
        hint={`or click to choose. JPG, PNG or WebP, up to ${formatBytes(MAX_PICTURE_BYTES)}`}
        onFiles={(files) => void choose(files[0])}
      />
      {error && (
        <p className="text-sm text-danger-text" role="alert">
          {error}
        </p>
      )}
      <div className="grid items-start gap-4 sm:grid-cols-3">
        <Input
          id="stitch-width"
          label="Stitches across"
          type="number"
          inputMode="numeric"
          min={LIMITS.minStitches}
          max={LIMITS.maxStitches}
          value={width}
          error={problems.width}
          onChange={(event) => setWidth(event.target.value)}
        />
        <Input
          id="stitch-colors"
          label="Colours at most"
          type="number"
          inputMode="numeric"
          min={LIMITS.minColors}
          max={LIMITS.maxColors}
          value={colors}
          error={problems.colors}
          onChange={(event) => setColors(event.target.value)}
        />
        <Select
          id="stitch-fabric"
          label="Fabric, stitches to the inch"
          value={fabric}
          onChange={(event) => setFabric(event.target.value)}
        >
          {FABRICS.map((count) => (
            <option key={count} value={count}>
              {count}
            </option>
          ))}
        </Select>
      </div>
      <div className="flex flex-wrap gap-x-6 gap-y-3">
        <Checkbox
          label="No single stitches"
          checked={tidy}
          onChange={(event) => setTidy(event.target.checked)}
        />
        <Checkbox
          label="Mix colours for soft shades"
          checked={dither}
          onChange={(event) => setDither(event.target.checked)}
        />
        <Checkbox
          label="Leave out white"
          checked={skipWhite}
          onChange={(event) => setSkipWhite(event.target.checked)}
        />
        <Checkbox
          label="Use my own list of threads"
          checked={ownList}
          onChange={(event) => setOwnList(event.target.checked)}
        />
      </div>
      {ownList && (
        <div className="grid gap-3">
          <ListInput
            id="stitch-threads"
            label="Your threads"
            hint="One thread in a line: its number, its name and its colour code, with commas between."
            placeholder="17, Brick red, #B5402F"
            state={list.state}
          />
          {read &&
            (read.ok ? (
              <p className="text-sm" id="stitch-thread-count">
                {read.threads.length.toLocaleString("en")} threads with a colour
                {read.skipped > 0 &&
                  `; ${read.skipped.toLocaleString("en")} ${read.skipped === 1 ? "row" : "rows"} left out`}
              </p>
            ) : (
              <p className="text-sm text-danger-text" role="alert">
                {read.error}
              </p>
            ))}
        </div>
      )}
      {preview.error !== null && usable && <Alert tone="warning">{wordsFor(preview.error)}</Alert>}
      {pattern && sheets && size && (
        <>
          <canvas
            ref={canvas}
            role="img"
            aria-label={`The pattern, ${pattern.width} by ${pattern.height} stitches in ${pattern.colors.length} colours`}
            className="h-auto max-h-160 w-auto max-w-full justify-self-center rounded-lg border border-border"
          />
          <StatGrid
            items={[
              { id: "size", label: "Stitches", value: `${pattern.width} × ${pattern.height}` },
              { id: "sewn", label: "To sew", value: pattern.stitches.toLocaleString("en") },
              { id: "colors", label: "Colours", value: String(pattern.colors.length) },
              { id: "finished", label: "Finished", value: size.cm },
            ]}
          />
          <details>
            <summary>Colours and thread numbers ({pattern.colors.length})</summary>
            <div className="mt-3 grid gap-3">
              <p className="text-sm text-fg-muted">
                Write the number of the thread you will use beside each colour. It is printed in the
                list of colours.
              </p>
              <ul className="grid gap-3 sm:grid-cols-2" aria-label="Colours">
                {pattern.colors.map(({ rgb, thread, count }, index) => {
                  const code = hexOf(rgb);
                  return (
                    <li key={code + (thread?.number ?? "")} className="flex items-center gap-3">
                      <span className="w-5 text-center font-mono font-bold" aria-hidden="true">
                        {SYMBOLS[index]}
                      </span>
                      <svg width="32" height="32" aria-hidden="true" className="shrink-0">
                        <rect width="32" height="32" rx="4" fill={code} stroke="currentColor" />
                      </svg>
                      <Input
                        id={`stitch-label-${index}`}
                        aria-label={`Thread for ${code}, ${count} stitches`}
                        maxLength={LIMITS.maxLabel}
                        placeholder={
                          thread ? `${thread.number} ${thread.name}`.trim() : `Thread for ${code}`
                        }
                        value={labels[code] ?? ""}
                        onChange={(event) => setLabels({ ...labels, [code]: event.target.value })}
                      />
                    </li>
                  );
                })}
              </ul>
            </div>
          </details>
          <div className="grid items-start gap-4 sm:grid-cols-3">
            <Select
              id="stitch-look"
              label="Chart"
              value={look}
              onChange={(event) => setLook(event.target.value as LookId)}
            >
              {(Object.keys(LOOKS) as LookId[]).map((id) => (
                <option key={id} value={id}>
                  {LOOKS[id]}
                </option>
              ))}
            </Select>
            <Select
              id="stitch-square"
              label="Squares"
              value={square}
              onChange={(event) => setSquare(event.target.value as SquareId)}
            >
              {(Object.keys(SQUARES) as SquareId[]).map((id) => (
                <option key={id} value={id}>
                  {SQUARES[id].label}
                </option>
              ))}
            </Select>
            <Select
              id="stitch-paper"
              label="Paper"
              value={paper}
              onChange={(event) => setPaper(event.target.value as PaperId)}
            >
              {(Object.keys(PAPERS) as PaperId[]).map((id) => (
                <option key={id} value={id}>
                  {PAPERS[id].label}
                </option>
              ))}
            </Select>
          </div>
          <p className="text-sm" id="stitch-sheets">
            The pattern takes {sheets.columns * sheets.rows}{" "}
            {sheets.columns * sheets.rows === 1 ? "sheet" : "sheets"}, after a first page and the
            list of colours.
          </p>
        </>
      )}
      <div className="ni-workspace__actions">
        <Button
          variant="primary"
          loading={progress !== null}
          disabled={!pattern}
          onClick={() => void savePdf()}
        >
          Save PDF
        </Button>
        <Button disabled={!pattern} onClick={savePicture}>
          Save picture (PNG)
        </Button>
      </div>
      {progress !== null && <Progress value={progress} label="Printing the chart" />}
      <p className="text-sm" role="status">
        {message}
      </p>
    </>
  );
}
