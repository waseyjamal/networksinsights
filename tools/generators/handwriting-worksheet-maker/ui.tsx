import {
  Alert,
  Button,
  Checkbox,
  createWorkerClient,
  DataTable,
  Input,
  Progress,
  Select,
  saveFile,
  Textarea,
  useObjectUrl,
  usePreview,
  WorkerJobError,
} from "@ui";
import { useRef, useState } from "react";
import {
  HANDS,
  type HandId,
  HEIGHTS,
  type Job,
  type JobResult,
  LIMITS,
  MESSAGES,
  PAPERS,
  type PaperId,
  PRESETS,
  type PresetId,
  RULINGS,
  type Ruling,
  type Settings,
  TRACES,
  type Trace,
} from "./logic";

// The workspace of Handwriting Worksheet Maker. The words and the options are kept here; worker.ts
// lays the pages out after each change, so the page on the screen is the page in the PDF.

const client = createWorkerClient<Job, JobResult>(
  () => new Worker(new URL("./worker.ts", import.meta.url), { type: "module" }),
);

const draw = async (input: { settings: Settings; page: number }) => {
  const result = await client.run({ kind: "preview", ...input });
  return result.kind === "preview" ? result : null;
};

const failure = (caught: unknown) =>
  caught instanceof WorkerJobError && caught.expected ? caught.message : MESSAGES.failed;

const plural = (count: number, one: string, many: string) =>
  `${count.toLocaleString("en")} ${count === 1 ? one : many}`;

const keysOf = <Key extends string>(record: Record<Key, unknown>) => Object.keys(record) as Key[];

const LISTED = 20;

export default function ToolUi() {
  const [settings, setSettings] = useState<Settings>({
    text: "",
    hand: "print",
    trace: "dots",
    ruling: "four",
    height: 12,
    model: true,
    repeat: true,
    traces: 1,
    blanks: 1,
    paper: "a4",
    landscape: false,
    title: "",
    nameLine: true,
  });
  const [page, setPage] = useState(0);
  const [progress, setProgress] = useState<number | null>(null);
  const [message, setMessage] = useState<{ tone: "success" | "danger"; text: string } | null>(null);
  const controller = useRef<AbortController | null>(null);

  const change = (part: Partial<Settings>) => {
    setSettings((now) => ({ ...now, ...part }));
    setMessage(null);
  };
  const empty = settings.text.trim() === "";
  const preview = usePreview(draw, empty ? null : { settings, page }, [settings, page]);
  const shown = preview.result;
  const picture = useObjectUrl(shown?.picture);
  const at = shown ? Math.min(page, Math.max(0, shown.pages - 1)) : 0;
  const tooMany = shown !== null && shown.needed > LIMITS.maxPages;

  const addPreset = (id: PresetId) => {
    const lines = PRESETS[id].text();
    change({ text: empty ? lines : `${settings.text.trimEnd()}\n${lines}` });
  };

  const make = async () => {
    const stop = new AbortController();
    controller.current = stop;
    setProgress(0);
    setMessage(null);
    try {
      const result = await client.run(
        { kind: "make", settings },
        {
          signal: stop.signal,
          onProgress: ({ done, total }) => setProgress((done / total) * 100),
        },
      );
      if (result.kind !== "make") return;
      saveFile(result.bytes, "handwriting-worksheet.pdf");
      setMessage({
        tone: "success",
        text: `${plural(result.pages, "page", "pages")} saved. Print at 100% to keep the letters at ${settings.height} mm.`,
      });
    } catch (caught) {
      if (!stop.signal.aborted) setMessage({ tone: "danger", text: failure(caught) });
    } finally {
      controller.current = null;
      setProgress(null);
    }
  };

  return (
    <>
      <Textarea
        id="handwriting-worksheet-maker-words"
        label="Words to practise"
        hint="Each line gets its own rows. English and Hindi can be mixed."
        rows={6}
        maxLength={LIMITS.maxText}
        value={settings.text}
        onChange={(event) => change({ text: event.target.value })}
      />

      <div className="grid items-start gap-4 sm:grid-cols-2">
        <Select
          id="handwriting-worksheet-maker-preset"
          label="Add ready-made lines"
          value=""
          onChange={(event) => {
            if (event.target.value !== "") addPreset(event.target.value as PresetId);
          }}
        >
          <option value="">Choose a set…</option>
          {keysOf(PRESETS).map((id) => (
            <option key={id} value={id}>
              {PRESETS[id].label}
            </option>
          ))}
        </Select>
        <Select
          id="handwriting-worksheet-maker-hand"
          label="English letters"
          value={settings.hand}
          onChange={(event) => change({ hand: event.target.value as HandId })}
        >
          {keysOf(HANDS).map((id) => (
            <option key={id} value={id}>
              {HANDS[id]}
            </option>
          ))}
        </Select>
        <Select
          id="handwriting-worksheet-maker-trace"
          label="Letters to trace"
          value={settings.trace}
          onChange={(event) => change({ trace: event.target.value as Trace })}
        >
          {keysOf(TRACES).map((id) => (
            <option key={id} value={id}>
              {TRACES[id]}
            </option>
          ))}
        </Select>
        <Select
          id="handwriting-worksheet-maker-ruling"
          label="Ruled lines"
          hint="Hindi rows get a head line and a base line."
          value={settings.ruling}
          onChange={(event) => change({ ruling: event.target.value as Ruling })}
        >
          {keysOf(RULINGS).map((id) => (
            <option key={id} value={id}>
              {RULINGS[id]}
            </option>
          ))}
        </Select>
        <Select
          id="handwriting-worksheet-maker-height"
          label="Height of the letters"
          hint="From the base line to the top of a tall letter."
          value={String(settings.height)}
          onChange={(event) => change({ height: Number(event.target.value) })}
        >
          {HEIGHTS.map((height) => (
            <option key={height} value={height}>
              {`${height} mm`}
            </option>
          ))}
        </Select>
        <div className="grid grid-cols-2 items-start gap-4">
          <Select
            id="handwriting-worksheet-maker-traces"
            label="Rows to trace"
            value={String(settings.traces)}
            onChange={(event) => change({ traces: Number(event.target.value) })}
          >
            {[1, 2, 3, 4, 5].map((count) => (
              <option key={count} value={count}>
                {count}
              </option>
            ))}
          </Select>
          <Select
            id="handwriting-worksheet-maker-blanks"
            label="Empty rows"
            value={String(settings.blanks)}
            onChange={(event) => change({ blanks: Number(event.target.value) })}
          >
            {[0, 1, 2, 3, 4, 5].map((count) => (
              <option key={count} value={count}>
                {count}
              </option>
            ))}
          </Select>
        </div>
        <Input
          id="handwriting-worksheet-maker-heading"
          label="Heading (optional)"
          maxLength={LIMITS.maxTitle}
          value={settings.title}
          onChange={(event) => change({ title: event.target.value })}
        />
        <div className="grid grid-cols-2 items-start gap-4">
          <Select
            id="handwriting-worksheet-maker-paper"
            label="Paper"
            value={settings.paper}
            onChange={(event) => change({ paper: event.target.value as PaperId })}
          >
            {keysOf(PAPERS).map((id) => (
              <option key={id} value={id}>
                {PAPERS[id].label}
              </option>
            ))}
          </Select>
          <Select
            id="handwriting-worksheet-maker-way"
            label="Direction"
            value={settings.landscape ? "landscape" : "portrait"}
            onChange={(event) => change({ landscape: event.target.value === "landscape" })}
          >
            <option value="portrait">Upright</option>
            <option value="landscape">Sideways</option>
          </Select>
        </div>
        <div className="grid gap-2 sm:col-span-2">
          <Checkbox
            id="handwriting-worksheet-maker-model"
            label="Show the first word in full"
            checked={settings.model}
            onChange={(event) => change({ model: event.target.checked })}
          />
          <Checkbox
            id="handwriting-worksheet-maker-repeat"
            label="Repeat the words across the row"
            checked={settings.repeat}
            onChange={(event) => change({ repeat: event.target.checked })}
          />
          <Checkbox
            id="handwriting-worksheet-maker-name"
            label="Lines for the name and the date"
            checked={settings.nameLine}
            onChange={(event) => change({ nameLine: event.target.checked })}
          />
        </div>
      </div>

      {shown && (
        <div className="grid gap-3">
          {shown.problems.length > 0 && (
            <>
              <Alert tone="warning" id="handwriting-worksheet-maker-problems">
                {`${plural(shown.problems.length, "text is", "texts are")} left out${shown.problems.length > LISTED ? `. The first ${LISTED} are listed` : ""}.`}
              </Alert>
              <DataTable
                id="handwriting-worksheet-maker-problem-table"
                label="Texts left out"
                columns={["Text", "Why"]}
                rows={shown.problems
                  .slice(0, LISTED)
                  .map(({ text, error }) => [text.slice(0, 60), error])}
                align={["start", "start"]}
              />
            </>
          )}
          {tooMany ? (
            <Alert tone="warning" id="handwriting-worksheet-maker-many">
              {`These words need ${shown.needed.toLocaleString("en")} pages; ${LIMITS.maxPages} can be made at a time. Use fewer words, fewer rows or lower letters.`}
            </Alert>
          ) : (
            shown.pages > 0 && (
              <p className="text-fg-muted text-sm" id="handwriting-worksheet-maker-facts">
                {`${plural(shown.pages, "page", "pages")}, letters ${settings.height} mm high.`}
              </p>
            )
          )}
          {picture && (
            <img
              id="handwriting-worksheet-maker-preview"
              src={picture}
              alt={`Page ${at + 1} of the worksheet`}
              className="h-auto w-full max-w-lg rounded-sm border border-border"
            />
          )}
          {shown.pages > 1 && (
            <div className="flex flex-wrap items-center gap-3">
              <Button size="sm" disabled={at === 0} onClick={() => setPage(at - 1)}>
                Previous page
              </Button>
              <span className="text-sm tabular-nums">{`Page ${at + 1} of ${shown.pages}`}</span>
              <Button size="sm" disabled={at >= shown.pages - 1} onClick={() => setPage(at + 1)}>
                Next page
              </Button>
            </div>
          )}
        </div>
      )}

      {preview.error !== null && <Alert tone="danger">{failure(preview.error)}</Alert>}

      <div className="ni-workspace__actions">
        <Button
          variant="primary"
          loading={progress !== null}
          disabled={empty || tooMany || shown?.pages === 0}
          onClick={() => void make()}
        >
          Download worksheet (PDF)
        </Button>
        {progress !== null && (
          <Button variant="ghost" onClick={() => controller.current?.abort()}>
            Cancel
          </Button>
        )}
      </div>
      {progress !== null && <Progress label="Making the worksheet" value={progress} />}
      {message && (
        <Alert tone={message.tone} id="handwriting-worksheet-maker-message">
          {message.text}
        </Alert>
      )}
    </>
  );
}
