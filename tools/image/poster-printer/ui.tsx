import {
  Alert,
  Button,
  Checkbox,
  createWorkerClient,
  Dropzone,
  Input,
  Progress,
  Select,
  saveFile,
  WorkerJobError,
} from "@ui";
import { useEffect, useRef, useState } from "react";
import {
  checkFile,
  formatSize,
  type Job,
  type JobResult,
  LIMITS,
  MESSAGES,
  type Opened,
  PAPERS,
  type PaperId,
  type Plan,
  planPoster,
  posterName,
  type Settings,
  SHARP_FROM,
  SOFT_BELOW,
  sharpness,
  sheetName,
  sizeText,
  WAYS,
  type Way,
} from "./logic";

// The workspace of Poster Printer. The plan of the sheets is worked out here, as the visitor types;
// worker.ts reads the file and writes the PDF. The preview is the picture with the sheets over it.

const client = createWorkerClient<Job, JobResult>(
  () => new Worker(new URL("./worker.ts", import.meta.url), { type: "module" }),
);

const failure = (caught: unknown) =>
  caught instanceof WorkerJobError && caught.expected ? caught.message : MESSAGES.failed;

interface Source {
  file: File;
  page: number;
  opened: Opened;
  /** The picture as it is seen; null when this browser cannot draw a PDF page in a worker. */
  url: string | null;
}

/** The number a visitor typed, NaN when it is none; a comma counts as a point. */
const numberOf = (text: string) =>
  text.trim() === "" ? Number.NaN : Number(text.trim().replace(",", "."));

const UNITS = { cm: { label: "centimetres", mm: 10 }, in: { label: "inches", mm: 25.4 } } as const;
type Unit = keyof typeof UNITS;

const share = (part: number, whole: number) => `${(part / whole) * 100}%`;

/** The poster with its sheets drawn over it, as a wall would show it. */
function Sheets({ plan, url }: { plan: Plan; url: string | null }) {
  const { sheet, margin, step, columns, rows, poster } = plan;
  const whole = {
    width: sheet.width - 2 * margin + (columns - 1) * step.x,
    height: sheet.height - 2 * margin + (rows - 1) * step.y,
  };
  const cells = Array.from({ length: rows * columns }, (_, index) => {
    const row = Math.floor(index / columns);
    const column = index % columns;
    return {
      name: sheetName(row, column),
      left: column * step.x,
      top: row * step.y,
      width: column === columns - 1 ? whole.width - column * step.x : step.x,
      height: row === rows - 1 ? whole.height - row * step.y : step.y,
    };
  });
  return (
    <div
      id="poster-printer-preview"
      role="img"
      aria-label={`The poster on ${rows * columns} sheets, ${columns} across and ${rows} down`}
      className="relative mx-auto w-full overflow-hidden rounded-sm border border-border bg-white"
      style={{
        aspectRatio: String(whole.width / whole.height),
        maxWidth: `${Math.min(36, (32 * whole.width) / whole.height)}rem`,
      }}
    >
      {url && (
        <img
          src={url}
          alt=""
          className="absolute top-0 left-0 max-w-none"
          style={{
            width: share(poster.width, whole.width),
            height: share(poster.height, whole.height),
          }}
        />
      )}
      {cells.map((cell) => (
        <span
          key={cell.name}
          className="absolute grid place-items-center border border-border border-dashed"
          style={{
            left: share(cell.left, whole.width),
            top: share(cell.top, whole.height),
            width: share(cell.width, whole.width),
            height: share(cell.height, whole.height),
          }}
        >
          <span className="rounded-sm bg-surface px-1 text-fg text-xs">{cell.name}</span>
        </span>
      ))}
    </div>
  );
}

export default function ToolUi() {
  const [source, setSource] = useState<Source | null>(null);
  const [opening, setOpening] = useState(false);
  const [fileError, setFileError] = useState("");
  const [pageText, setPageText] = useState("1");
  const [paper, setPaper] = useState<PaperId>("a4");
  const [way, setWay] = useState<Way>("auto");
  const [by, setBy] = useState<Settings["by"]>("sheets");
  const [across, setAcross] = useState("3");
  const [width, setWidth] = useState("60");
  const [unit, setUnit] = useState<Unit>("cm");
  const [margin, setMargin] = useState("10");
  const [overlap, setOverlap] = useState("10");
  const [marks, setMarks] = useState(true);
  const [names, setNames] = useState(true);
  const [map, setMap] = useState(true);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const [message, setMessage] = useState<{ tone: "success" | "danger"; text: string } | null>(null);
  const controller = useRef<AbortController | null>(null);
  const latest = useRef(0);

  useEffect(() => {
    const url = source?.url;
    return () => {
      if (url) URL.revokeObjectURL(url);
    };
  }, [source?.url]);

  const open = async (file: File, page: number) => {
    const ticket = ++latest.current;
    const wrong = checkFile(file);
    setFileError(wrong ?? "");
    setMessage(null);
    if (wrong) return;
    setOpening(true);
    try {
      const result = await client.run({ kind: "open", file, page });
      if (result.kind !== "open" || ticket !== latest.current) return;
      const picture = result.opened.kind === "pdf" ? result.picture : file;
      setSource({
        file,
        page,
        opened: result.opened,
        url: picture ? URL.createObjectURL(picture) : null,
      });
    } catch (caught) {
      if (ticket === latest.current) setFileError(failure(caught));
    } finally {
      if (ticket === latest.current) setOpening(false);
    }
  };
  const openPage = (text: string) => {
    setPageText(text);
    const page = numberOf(text);
    if (source && Number.isInteger(page) && page >= 1 && page <= source.opened.pages)
      void open(source.file, page);
  };

  const planned = source
    ? planPoster(
        {
          paper,
          way,
          by,
          across: numberOf(across),
          width: numberOf(width) * UNITS[unit].mm,
          margin: numberOf(margin),
          overlap: numberOf(overlap),
        },
        source.opened.width / source.opened.height,
      )
    : null;
  const plan = planned?.ok ? planned.plan : null;
  const sheets = plan ? plan.rows * plan.columns : 0;
  const dots =
    plan && source && source.opened.kind !== "pdf"
      ? sharpness(source.opened.width, plan.poster.width)
      : null;

  const make = async () => {
    if (!source || !plan) return;
    const stop = new AbortController();
    controller.current = stop;
    setBusy(true);
    setProgress(0);
    setMessage(null);
    try {
      const result = await client.run(
        { kind: "make", job: { file: source.file, page: source.page, plan, marks, names, map } },
        {
          signal: stop.signal,
          onProgress: ({ done, total }) => setProgress((done / total) * 100),
        },
      );
      if (result.kind !== "make") return;
      saveFile(result.bytes, posterName(source.file.name));
      setMessage({
        tone: "success",
        text: `${result.sheets === 1 ? "1 sheet" : `${result.sheets} sheets`}, ${formatSize(result.bytes.length)}. Print at 100%, not “fit to page”.`,
      });
    } catch (caught) {
      if (!stop.signal.aborted) setMessage({ tone: "danger", text: failure(caught) });
    } finally {
      controller.current = null;
      setBusy(false);
    }
  };

  return (
    <>
      <Dropzone
        id="poster-printer-file"
        accept="image/jpeg,image/png,image/webp,application/pdf,.jpg,.jpeg,.png,.webp,.pdf"
        multiple={false}
        title={source ? "Drop another picture or PDF" : "Drop a picture or a PDF here"}
        hint={`or click to choose. JPG, PNG, WebP or PDF, up to ${formatSize(LIMITS.maxInputBytes)}`}
        onFiles={([file]) => {
          if (!file) return;
          setPageText("1");
          void open(file, 1);
        }}
      />
      {opening && <p className="text-fg-muted text-sm">Opening the file…</p>}
      {fileError && (
        <Alert tone="warning" title="This file was not opened">
          {fileError}
        </Alert>
      )}
      {source && (
        <p className="text-fg-muted text-sm" id="poster-printer-source">
          {source.file.name}:{" "}
          {source.opened.kind === "pdf"
            ? `page ${source.page} of ${source.opened.pages}`
            : `${source.opened.width} × ${source.opened.height} pixels`}
        </p>
      )}

      <div className="grid items-start gap-4 sm:grid-cols-2">
        {source && source.opened.pages > 1 && (
          <Input
            id="poster-printer-page"
            label="Page of the PDF"
            hint={`1 to ${source.opened.pages}`}
            inputMode="numeric"
            value={pageText}
            onChange={(event) => openPage(event.target.value)}
          />
        )}
        <Select
          id="poster-printer-paper"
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
        <Select
          id="poster-printer-way"
          label="Turn the paper"
          value={way}
          onChange={(event) => setWay(event.target.value as Way)}
        >
          {(Object.keys(WAYS) as Way[]).map((id) => (
            <option key={id} value={id}>
              {WAYS[id]}
            </option>
          ))}
        </Select>
        <Select
          id="poster-printer-by"
          label="Size of the poster"
          value={by}
          onChange={(event) => setBy(event.target.value as Settings["by"])}
        >
          <option value="sheets">By the number of sheets</option>
          <option value="width">By its finished width</option>
        </Select>
        {by === "sheets" ? (
          <Input
            id="poster-printer-across"
            label="Sheets side by side"
            hint="The number of rows follows from the picture"
            inputMode="numeric"
            value={across}
            onChange={(event) => setAcross(event.target.value)}
          />
        ) : (
          <div className="grid grid-cols-2 items-start gap-4">
            <Input
              id="poster-printer-width"
              label="Width"
              inputMode="decimal"
              value={width}
              onChange={(event) => setWidth(event.target.value)}
            />
            <Select
              id="poster-printer-unit"
              label="In"
              value={unit}
              onChange={(event) => setUnit(event.target.value as Unit)}
            >
              {(Object.keys(UNITS) as Unit[]).map((id) => (
                <option key={id} value={id}>
                  {UNITS[id].label}
                </option>
              ))}
            </Select>
          </div>
        )}
        <Input
          id="poster-printer-margin"
          label="White edge of each sheet (mm)"
          hint="Most printers cannot print the outer 4 to 6 mm"
          inputMode="decimal"
          value={margin}
          onChange={(event) => setMargin(event.target.value)}
        />
        <Input
          id="poster-printer-overlap"
          label="Overlap to glue on (mm)"
          hint="0 joins the sheets edge to edge"
          inputMode="decimal"
          value={overlap}
          onChange={(event) => setOverlap(event.target.value)}
        />
        <div className="grid gap-2 sm:col-span-2">
          <Checkbox
            id="poster-printer-marks"
            label="Marks for cutting and joining"
            checked={marks}
            onChange={(event) => setMarks(event.target.checked)}
          />
          <Checkbox
            id="poster-printer-names"
            label="Name of each sheet in its lower edge"
            checked={names}
            onChange={(event) => setNames(event.target.checked)}
          />
          <Checkbox
            id="poster-printer-map"
            label="A first page that shows how the sheets join"
            checked={map}
            onChange={(event) => setMap(event.target.checked)}
          />
        </div>
      </div>

      {planned && !planned.ok && (
        <Alert tone="warning" id="poster-printer-problem">
          {planned.error}
        </Alert>
      )}
      {source && plan && (
        <div className="grid gap-3">
          <p id="poster-printer-facts">
            {`${sheets === 1 ? "1 sheet" : `${sheets} sheets`}, ${plan.columns} across and ${plan.rows} down. The poster is ${sizeText(plan.poster)}.`}
          </p>
          {dots !== null && dots < SHARP_FROM ? (
            <Alert tone={dots < SOFT_BELOW ? "warning" : "info"} id="poster-printer-sharpness">
              {dots < SOFT_BELOW
                ? `This picture is small for this size: ${dots} dots per inch. The print will look soft or show little squares. Use a larger picture or fewer sheets.`
                : `The print has ${dots} dots per inch: good from a step or two away, a little soft from close by.`}
            </Alert>
          ) : (
            <p className="text-fg-muted text-sm" id="poster-printer-sharpness">
              {dots === null
                ? "Letters and lines of a PDF stay sharp at every size. Pictures inside it get larger like any other picture."
                : `The print has ${dots} dots per inch, sharp from close by.`}
            </p>
          )}
          <Sheets plan={plan} url={source.url} />
        </div>
      )}

      <div className="ni-workspace__actions">
        <Button
          variant="primary"
          loading={busy}
          disabled={!source || !plan || opening}
          onClick={() => void make()}
        >
          Download poster (PDF)
        </Button>
        {busy && (
          <Button variant="ghost" onClick={() => controller.current?.abort()}>
            Cancel
          </Button>
        )}
      </div>
      {busy && <Progress label="Making the poster" value={progress} />}
      {message && (
        <Alert tone={message.tone} id="poster-printer-message">
          {message.text}
        </Alert>
      )}
    </>
  );
}
