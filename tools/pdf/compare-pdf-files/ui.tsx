import {
  Alert,
  Button,
  Checkbox,
  createWorkerClient,
  DataTable,
  Dropzone,
  MarkedPage,
  Progress,
  Select,
  StatGrid,
  saveFile,
  WorkerJobError,
} from "@ui";
import { useEffect, useRef, useState } from "react";
import {
  type Change,
  type Comparison,
  checkFile,
  describe,
  formatSize,
  type Input,
  type Job,
  type JobResult,
  KIND_NAMES,
  LIMITS,
  LISTED,
  MAX_CHANGES,
  MESSAGES,
  type Method,
  marksOf,
  outputName,
  type Side,
  type Source,
} from "./logic";

// The workspace of Compare Two PDFs. worker.ts reads each PDF as soon as it is chosen and compares
// the two as soon as both are there. The page steps through the changes and shows the two pages
// each one stands on; a page is drawn by the worker the first time it is looked at.

const client = createWorkerClient<Job, JobResult>(
  () => new Worker(new URL("./worker.ts", import.meta.url), { type: "module" }),
);

interface Slot {
  source: Source | null;
  pages: number;
  error: string;
}

interface Picture {
  url: string;
  aspectRatio: number;
}

const EMPTY: Slot = { source: null, pages: 0, error: "" };
const SIDES = ["left", "right"] as const;
const NAMES: Record<Side, string> = { left: "older", right: "newer" };

const failure = (caught: unknown) =>
  caught instanceof WorkerJobError && caught.expected ? caught.message : MESSAGES.failed;

const plural = (count: number, one: string, many: string) =>
  `${count.toLocaleString("en")} ${count === 1 ? one : many}`;

const shorten = (text: string, most: number) =>
  text.length > most ? `${text.slice(0, most)}…` : text;

let nextId = 1;

/** The picture of one page, drawn on demand and kept until another page takes its place. */
function usePicture(source: Source | null, page: number): Picture | null {
  const [shown, setShown] = useState<(Picture & { key: string }) | null>(null);
  const key = source && page > 0 ? `${source.id}:${page}` : "";
  // biome-ignore lint/correctness/useExhaustiveDependencies: the key names the file and the page
  useEffect(() => {
    if (!source || key === "") return;
    let url = "";
    let stale = false;
    client
      .run({ kind: "page", source, page })
      .then((result) => {
        if (stale || result.kind !== "page") return;
        url = URL.createObjectURL(result.picture);
        setShown({ key, url, aspectRatio: result.aspectRatio });
      })
      .catch(() => {});
    return () => {
      stale = true;
      // The same page can be asked for again: its released address must not come back with it.
      setShown(null);
      if (url) URL.revokeObjectURL(url);
    };
  }, [key]);
  return shown?.key === key ? shown : null;
}

export default function ToolUi() {
  const [slots, setSlots] = useState<Record<Side, Slot>>({ left: EMPTY, right: EMPTY });
  const [options, setOptions] = useState<Input>({ method: "auto", skipRepeats: true });
  const [wide, setWide] = useState(false);
  const [comparison, setComparison] = useState<Comparison | null>(null);
  const [at, setAt] = useState(0);
  const [progress, setProgress] = useState<{ value: number; stage: string } | null>(null);
  const [saving, setSaving] = useState<Side | null>(null);
  const [error, setError] = useState("");
  const latest = useRef<Record<Side, number>>({ left: 0, right: 0 });

  const choose = async (side: Side, files: File[]) => {
    const file = files[0];
    if (!file) return;
    const id = nextId++;
    latest.current[side] = id;
    const set = (slot: Slot) => {
      // A file chosen since then has the place now.
      if (latest.current[side] === id) setSlots((all) => ({ ...all, [side]: slot }));
    };
    setComparison(null);
    setError("");
    const problem = checkFile(file);
    if (problem) return set({ ...EMPTY, error: `${file.name}: ${problem}` });
    const source = { id, file };
    set({ source, pages: 0, error: "" });
    try {
      const result = await client.run({ kind: "open", source });
      if (result.kind === "open") set({ source, pages: result.pages, error: "" });
    } catch (caught) {
      set({ ...EMPTY, error: `${file.name}: ${failure(caught)}` });
    }
  };

  const { left, right } = slots;
  const ready = left.pages > 0 && right.pages > 0;

  useEffect(() => {
    if (!left.source || !right.source || !ready) return;
    const controller = new AbortController();
    setComparison(null);
    setError("");
    setProgress({ value: 0, stage: "Comparing" });
    client
      .run(
        { kind: "compare", left: left.source, right: right.source, options },
        {
          signal: controller.signal,
          onProgress: ({ done, total, stage }) =>
            setProgress({ value: Math.round((done / total) * 100), stage: stage ?? "Comparing" }),
        },
      )
      .then((result) => {
        if (controller.signal.aborted || result.kind !== "compare") return;
        setComparison(result.comparison);
        setAt(0);
        setProgress(null);
      })
      .catch((caught) => {
        if (controller.signal.aborted) return;
        setError(failure(caught));
        setProgress(null);
      });
    return () => controller.abort();
  }, [left.source, right.source, ready, options]);

  const changes = comparison?.changes ?? [];
  const change: Change | undefined = changes[at];
  const pageOf = (side: Side) =>
    change ? (side === "left" ? change.leftPage : change.rightPage) : 0;
  const pictures: Record<Side, Picture | null> = {
    left: usePicture(left.source, pageOf("left")),
    right: usePicture(right.source, pageOf("right")),
  };

  const save = async (side: Side) => {
    const { source } = slots[side];
    if (!source) return;
    setSaving(side);
    setError("");
    try {
      const result = await client.run({ kind: "mark", source, marks: marksOf(changes, side) });
      if (result.kind === "mark")
        saveFile(
          new Blob([result.bytes], { type: "application/pdf" }),
          outputName(source.file.name),
          {
            type: "application/pdf",
            extension: "pdf",
          },
        );
    } catch (caught) {
      setError(failure(caught));
    } finally {
      setSaving(null);
    }
  };

  return (
    <>
      <div className="grid gap-4 sm:grid-cols-2">
        {SIDES.map((side) => (
          <div className="grid content-start gap-2" key={side}>
            <Dropzone
              id={`compare-pdf-files-${side}`}
              accept="application/pdf,.pdf"
              multiple={false}
              title={`The ${NAMES[side]} PDF`}
              hint={`Up to ${formatSize(LIMITS.maxInputBytes)}`}
              onFiles={(files) => void choose(side, files)}
            />
            {slots[side].source && (
              <p className="text-sm text-fg-muted" id={`compare-pdf-files-${side}-name`}>
                <span className="font-semibold break-all">{slots[side].source?.file.name}</span>
                {slots[side].pages > 0
                  ? `: ${plural(slots[side].pages, "page", "pages")}`
                  : ": reading…"}
              </p>
            )}
            {slots[side].error && (
              <p className="text-sm text-danger-text" role="alert">
                {slots[side].error}
              </p>
            )}
          </div>
        ))}
      </div>

      {ready && (
        <div className="grid items-start gap-4 sm:grid-cols-2">
          <Select
            id="compare-pdf-files-method"
            label="Compare"
            hint="Scans are always compared by their looks"
            value={options.method}
            onChange={(event) => setOptions({ ...options, method: event.target.value as Method })}
          >
            <option value="auto">The words</option>
            <option value="looks">How the pages look</option>
          </Select>
          <Select
            id="compare-pdf-files-view"
            label="Show the pages"
            value={wide ? "wide" : "side"}
            onChange={(event) => setWide(event.target.value === "wide")}
          >
            <option value="side">Side by side</option>
            <option value="wide">Larger, one above the other</option>
          </Select>
          {options.method === "auto" && (
            <Checkbox
              id="compare-pdf-files-repeats"
              label="Leave out page numbers and repeated headers and footers"
              checked={options.skipRepeats}
              onChange={(event) => setOptions({ ...options, skipRepeats: event.target.checked })}
            />
          )}
        </div>
      )}

      {progress && <Progress value={progress.value} label={progress.stage} />}
      {error && (
        <Alert tone="danger" title="It did not work">
          {error}
        </Alert>
      )}

      {comparison && (
        <>
          <StatGrid
            items={[
              { id: "changed", label: "Changed", value: String(comparison.counts.changed) },
              { id: "added", label: "Added", value: String(comparison.counts.added) },
              { id: "removed", label: "Removed", value: String(comparison.counts.removed) },
              { id: "same", label: "Words the same", value: comparison.same.toLocaleString("en") },
            ]}
          />
          {comparison.total === 0 && (
            <Alert tone="success" id="compare-pdf-files-result" title="No differences found">
              {comparison.looked.length === 0
                ? "Every word is the same in both PDFs, in the same order. Pictures and formatting were not compared."
                : "Nothing that matters looks different."}
            </Alert>
          )}
          {(comparison.approximate ||
            comparison.unlooked > 0 ||
            comparison.total > MAX_CHANGES ||
            (options.method === "auto" && comparison.looked.length > 0)) && (
            <Alert tone="info" id="compare-pdf-files-notes" title="Good to know">
              {options.method === "auto" && comparison.looked.length > 0 && (
                <p>
                  {plural(comparison.looked.length, "page has", "pages have")} no text, so{" "}
                  {comparison.looked.length === 1 ? "it was" : "they were"} compared by looks.
                </p>
              )}
              {comparison.unlooked > 0 && (
                <p>
                  {plural(comparison.unlooked, "page was", "pages were")} not compared: by looks,{" "}
                  {LIMITS.maxLooks} pages are the most in one go.
                </p>
              )}
              {comparison.approximate && (
                <p>
                  These PDFs differ so much that some words that match may be marked as removed and
                  added.
                </p>
              )}
              {comparison.total > MAX_CHANGES && (
                <p>
                  Only the first {MAX_CHANGES.toLocaleString("en")} of{" "}
                  {comparison.total.toLocaleString("en")} changes are shown and marked.
                </p>
              )}
            </Alert>
          )}
        </>
      )}

      {change && (
        <>
          <div className="flex flex-wrap items-center gap-3">
            <Button disabled={at === 0} onClick={() => setAt(at - 1)}>
              Previous
            </Button>
            <Button
              variant="primary"
              disabled={at === changes.length - 1}
              onClick={() => setAt(at + 1)}
            >
              Next change
            </Button>
            <p className="text-sm" role="status" id="compare-pdf-files-step">
              {`Change ${at + 1} of ${changes.length}: ${KIND_NAMES[change.kind].toLowerCase()}`}
            </p>
          </div>
          <div className={wide ? "grid gap-4" : "grid items-start gap-4 sm:grid-cols-2"}>
            {SIDES.map((side) => (
              <div className="grid min-w-0 content-start gap-3" key={side}>
                <p className="text-sm" id={`compare-pdf-files-${side}-text`}>
                  <span className="text-fg-muted">{side === "left" ? "Before: " : "After: "}</span>
                  <span className="wrap-anywhere">{shorten(describe(change, side), 400)}</span>
                </p>
                <MarkedPage
                  id={`compare-pdf-files-${side}-page`}
                  label={`Page ${pageOf(side)} of ${slots[side].pages}`}
                  alt={`Page ${pageOf(side)} of the ${NAMES[side]} PDF, with its changes marked`}
                  src={pictures[side]?.url}
                  aspectRatio={pictures[side]?.aspectRatio}
                  marks={changes.flatMap((other, index) =>
                    other[side]
                      .filter((box) => box.page === pageOf(side))
                      .map((box) => ({ ...box, tone: other.kind, active: index === at })),
                  )}
                />
              </div>
            ))}
          </div>
          <div className="ni-workspace__actions">
            {SIDES.map((side) => (
              <Button key={side} loading={saving === side} onClick={() => void save(side)}>
                {`Download the ${NAMES[side]} PDF, marked`}
              </Button>
            ))}
          </div>
          <DataTable
            id="compare-pdf-files-table"
            label={changes.length > LISTED ? `The first ${LISTED} changes` : "All changes"}
            columns={["Number", "Change", "Pages", "Before", "After"]}
            rows={changes
              .slice(0, LISTED)
              .map((entry, index) => [
                String(index + 1),
                KIND_NAMES[entry.kind],
                entry.leftPage === entry.rightPage
                  ? String(entry.leftPage)
                  : `${entry.leftPage} → ${entry.rightPage}`,
                shorten(describe(entry, "left"), 120),
                shorten(describe(entry, "right"), 120),
              ])}
            align={["start", "start", "start", "start", "start"]}
          />
        </>
      )}
    </>
  );
}
