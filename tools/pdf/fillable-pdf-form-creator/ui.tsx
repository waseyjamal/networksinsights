import {
  Alert,
  Button,
  Checkbox,
  createWorkerClient,
  Dropzone,
  FileResult,
  FileResultList,
  Input,
  PageCanvas,
  type PageCanvasItem,
  Progress,
  Select,
  saveFile,
  Textarea,
  WorkerJobError,
} from "@ui";
import { useEffect, useRef, useState } from "react";
import {
  type Box,
  checkFile,
  checkItems,
  clampBox,
  copyItem,
  formatSize,
  fromMm,
  type Item,
  type Job,
  type JobResult,
  KIND_NAMES,
  KINDS,
  type Kind,
  LABEL_LINE,
  LIMITS,
  MESSAGES,
  newItem,
  optionsOf,
  outputName,
  PAPERS,
  type PageView,
  type Paper,
  toMm,
} from "./logic";

// The workspace of Fillable PDF Form Creator. The worker draws one page at a time as a picture; the
// visitor's fields lie over it with PageCanvas, as fractions of the page, and the worker writes them into
// the PDF on save (ADR 0094).

const ID = "fillable-pdf-form-creator";

const client = createWorkerClient<Job, JobResult>(
  () => new Worker(new URL("./worker.ts", import.meta.url), { type: "module" }),
);

const expected = (caught: unknown, fallback: string) =>
  caught instanceof WorkerJobError && caught.expected ? caught.message : fallback;

interface Source {
  blob: Blob;
  name: string;
  pages: number;
  /** Names of the fields the PDF had already. */
  names: string[];
  signed: boolean;
}

/** What stands on the page while the form is being made. */
function Shape({ item, pointsWide }: { item: Item; pointsWide: number }) {
  const size = (points: number) => `${(points / pointsWide) * 100}cqw`;
  if (item.kind === "label")
    return (
      <span
        style={{
          display: "block",
          fontSize: size(item.size),
          lineHeight: LABEL_LINE,
          fontWeight: item.bold ? 700 : 400,
          whiteSpace: "pre",
          color: "#000000",
          textAlign: "left",
        }}
      >
        {item.value || " "}
      </span>
    );
  const round = item.kind === "choice";
  return (
    <span
      style={{
        display: "flex",
        alignItems: item.kind === "sign" ? "flex-end" : "center",
        justifyContent: "space-between",
        width: "100%",
        height: "100%",
        overflow: "hidden",
        paddingInline: size(3),
        fontSize: size(9),
        lineHeight: 1.2,
        color: "#1e3a8a",
        background: "rgba(59, 130, 246, 0.14)",
        borderRadius: round ? "50%" : 0,
        ...(item.kind === "sign"
          ? { borderBottom: "2px solid #3b82f6" }
          : { border: "1px solid #3b82f6" }),
      }}
    >
      {item.kind === "check" || round ? null : (
        <>
          <span style={{ whiteSpace: "nowrap" }}>
            {item.name}
            {item.required ? " *" : ""}
          </span>
          {item.kind === "list" && <span aria-hidden="true">▾</span>}
        </>
      )}
    </span>
  );
}

export default function ToolUi() {
  const [source, setSource] = useState<Source | null>(null);
  const [pageNo, setPageNo] = useState(1);
  const [shown, setShown] = useState<(PageView & { url: string }) | null>(null);
  const [opening, setOpening] = useState(false);
  const [fileError, setFileError] = useState("");
  const [paper, setPaper] = useState<Paper>("a4");
  const [items, setItems] = useState<Item[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<{ blob: Blob; name: string; fields: number } | null>(null);
  const counter = useRef(0);

  // Draws the page shown, and frees the picture of the page before.
  useEffect(() => {
    if (!source) return;
    let cancelled = false;
    void client
      .run({ kind: "render", page: pageNo })
      .then((answer) => {
        if (cancelled || answer.kind !== "render") return;
        setShown({ ...answer.view, url: URL.createObjectURL(answer.view.blob) });
      })
      .catch((caught) => {
        if (!cancelled) setError(expected(caught, MESSAGES.renderFailed));
      });
    return () => {
      cancelled = true;
    };
  }, [source, pageNo]);
  useEffect(
    () => () => {
      if (shown) URL.revokeObjectURL(shown.url);
    },
    [shown],
  );

  /** Opens a PDF in the worker; `keep` leaves the fields where they are. */
  const open = async (blob: Blob, name: string, keep = false) => {
    setOpening(true);
    setFileError("");
    setError("");
    setResult(null);
    if (!keep) {
      setSource(null);
      setShown(null);
      setItems([]);
      setSelectedId(null);
    }
    try {
      const answer = await client.run({ kind: "open", file: blob });
      if (answer.kind !== "open") return;
      setPageNo(keep ? answer.pages : 1);
      setSource({ blob, name, pages: answer.pages, names: answer.names, signed: answer.signed });
    } catch (caught) {
      setFileError(`${name}: ${expected(caught, MESSAGES.unreadable)}`);
    } finally {
      setOpening(false);
    }
  };

  const choose = (file: File) => {
    const refused = checkFile(file);
    if (refused) setFileError(`${file.name}: ${refused}`);
    else void open(file, file.name);
  };

  const addPage = async (from: Source | null) => {
    setError("");
    try {
      const made = await client.run({ kind: "blank", file: from?.blob ?? null, paper });
      if (made.kind === "blank") await open(made.blob, from?.name ?? "form.pdf", from !== null);
    } catch (caught) {
      setError(expected(caught, MESSAGES.failed));
    }
  };

  const change = (next: (current: Item[]) => Item[]) => {
    setItems(next);
    setResult(null);
  };
  const update = (id: string, part: Partial<Item>) =>
    change((current) => current.map((item) => (item.id === id ? { ...item, ...part } : item)));
  /** The name of a question and whether it must be answered belong to all its circles. */
  const updateField = (item: Item, part: Partial<Pick<Item, "name" | "required">>) =>
    change((current) =>
      current.map((one) =>
        one.id === item.id ||
        (item.kind === "choice" && one.kind === "choice" && one.name === item.name)
          ? { ...one, ...part }
          : one,
      ),
    );
  const resize = (id: string, part: Partial<Box>) =>
    change((current) =>
      current.map((item) =>
        item.id === id ? { ...item, box: clampBox({ ...item.box, ...part }) } : item,
      ),
    );
  const remove = (id: string) => {
    change((current) => current.filter((item) => item.id !== id));
    setSelectedId(null);
  };

  const selected = items.find((item) => item.id === selectedId && item.page === pageNo) ?? null;
  const placing = shown &&
    source && {
      id: `item-${counter.current + 1}`,
      page: pageNo,
      width: shown.width,
      height: shown.height,
      items,
      names: source.names,
      selected,
    };
  const add = (item: Item) => {
    counter.current++;
    change((current) => [...current, item]);
    setSelectedId(item.id);
  };

  const problems = source ? checkItems(items, source.names) : [];
  const fields = items.filter((item) => item.kind !== "label").length;

  const save = async () => {
    if (!source || problems.length > 0) return;
    setSaving(true);
    setError("");
    setResult(null);
    try {
      const answer = await client.run({
        kind: "save",
        file: source.blob,
        items,
        title: source.name.replace(/\.pdf$/i, ""),
      });
      if (answer.kind !== "save") return;
      setResult({ blob: answer.blob, name: outputName(source.name), fields: answer.fields });
    } catch (caught) {
      setError(expected(caught, MESSAGES.failed));
    } finally {
      setSaving(false);
    }
  };

  const canvasItems: PageCanvasItem[] = items
    .filter((item) => item.page === pageNo)
    .map((item) => ({
      id: item.id,
      label: `${KIND_NAMES[item.kind]}: ${
        item.kind === "label"
          ? item.value || "empty"
          : item.kind === "choice"
            ? `${item.name}, ${item.value}`
            : item.name
      }`,
      x: item.box.x,
      y: item.box.y,
      ...(item.kind === "label" ? {} : { width: item.box.width, height: item.box.height }),
      content: <Shape item={item} pointsWide={shown?.width ?? 595} />,
    }));

  const mm = (label: string, key: keyof Box) => {
    if (!selected || !shown) return null;
    const points = key === "x" || key === "width" ? shown.width : shown.height;
    return (
      <Input
        id={`${ID}-${key}`}
        label={label}
        type="number"
        min={key === "x" || key === "y" ? 0 : 2}
        step={0.5}
        value={String(toMm(selected.box[key], points))}
        onChange={(event) => {
          const value = event.target.valueAsNumber;
          if (Number.isFinite(value) && value >= 0)
            resize(selected.id, { [key]: fromMm(value, points) });
        }}
      />
    );
  };

  return (
    <>
      <Dropzone
        id={`${ID}-file`}
        accept="application/pdf,.pdf"
        multiple={false}
        title="Drop a PDF here"
        hint={`or click to choose. One PDF, up to ${formatSize(LIMITS.maxInputBytes)} and ${LIMITS.maxPages} pages`}
        onFiles={(files) => files[0] && choose(files[0])}
      />
      {!source && (
        <div className="flex flex-wrap items-end gap-3">
          <Select
            id={`${ID}-paper`}
            label="Or start with nothing on it"
            value={paper}
            onChange={(event) => setPaper(event.target.value as Paper)}
          >
            {(Object.keys(PAPERS) as Paper[]).map((key) => (
              <option key={key} value={key}>
                {PAPERS[key].name}
              </option>
            ))}
          </Select>
          <Button variant="secondary" disabled={opening} onClick={() => void addPage(null)}>
            Start with a blank page
          </Button>
        </div>
      )}
      {opening && <Progress label="Opening the PDF" />}
      {fileError && (
        <Alert tone="warning" title="This PDF was not opened">
          {fileError}
        </Alert>
      )}

      {source && (
        <>
          {source.signed && (
            <Alert tone="warning" title="This PDF is signed" id={`${ID}-signed`}>
              Adding fields changes the file, so its digital signature will no longer count as valid
              in the copy.
            </Alert>
          )}
          {source.names.length > 0 && (
            <p className="text-sm text-fg-muted" id={`${ID}-existing`}>
              This PDF has fields already. They stay as they are; new ones are added beside them.
            </p>
          )}
          <div className="ni-workspace__actions" id={`${ID}-pages`}>
            <Button
              variant="secondary"
              disabled={pageNo <= 1}
              onClick={() => setPageNo(pageNo - 1)}
            >
              Previous page
            </Button>
            <span className="self-center text-sm" aria-live="polite">
              Page {pageNo} of {source.pages}
            </span>
            <Button
              variant="secondary"
              disabled={pageNo >= source.pages}
              onClick={() => setPageNo(pageNo + 1)}
            >
              Next page
            </Button>
            <Button
              variant="ghost"
              disabled={opening || source.pages >= LIMITS.maxPages}
              onClick={() => void addPage(source)}
            >
              Add a blank page
            </Button>
          </div>

          <fieldset className="ni-workspace__actions" id={`${ID}-add`}>
            <legend className="mb-2 text-sm">Add to this page</legend>
            {KINDS.map((kind: Kind) => (
              <Button
                key={kind}
                variant="secondary"
                disabled={!placing || items.length >= LIMITS.maxItems}
                onClick={() => placing && add(newItem(kind, placing))}
              >
                {KIND_NAMES[kind]}
              </Button>
            ))}
          </fieldset>

          <PageCanvas
            id={`${ID}-page`}
            label={`Page ${pageNo}`}
            hint="Drag a field to move it and pull its corner to resize it. With the keyboard: arrow keys move, Shift moves further, Alt with an arrow resizes, Delete removes."
            src={shown?.page === pageNo ? shown.url : undefined}
            aspectRatio={shown ? shown.width / shown.height : undefined}
            items={canvasItems}
            selectedId={selectedId}
            onSelect={setSelectedId}
            onMove={(id, x, y) => resize(id, { x, y })}
            onResize={(id, width, height) => resize(id, { width, height })}
            onDelete={remove}
          />

          {selected && (
            <section
              className="grid gap-4"
              id={`${ID}-selected`}
              aria-label={`Selected: ${KIND_NAMES[selected.kind]}`}
            >
              <p className="font-medium text-sm">Selected: {KIND_NAMES[selected.kind]}</p>
              {selected.kind === "label" ? (
                <>
                  <Textarea
                    id={`${ID}-words`}
                    label="Words printed on the page"
                    hint="English, Hindi and other Latin, Greek, Cyrillic or Devanagari letters"
                    rows={2}
                    maxLength={LIMITS.maxText}
                    value={selected.value}
                    onChange={(event) => update(selected.id, { value: event.target.value })}
                  />
                  <Input
                    id={`${ID}-size`}
                    label="Letter size, pt"
                    type="number"
                    min={6}
                    max={72}
                    value={String(selected.size)}
                    onChange={(event) => {
                      const size = event.target.valueAsNumber;
                      if (size >= 6 && size <= 72) update(selected.id, { size });
                    }}
                  />
                  <Checkbox
                    id={`${ID}-bold`}
                    label="Bold"
                    checked={selected.bold}
                    onChange={(event) => update(selected.id, { bold: event.target.checked })}
                  />
                </>
              ) : (
                <>
                  <Input
                    id={`${ID}-name`}
                    label={selected.kind === "choice" ? "Question these circles answer" : "Name"}
                    hint="Shown as a hint while the form is filled in, and read aloud by screen readers"
                    maxLength={LIMITS.maxName}
                    value={selected.name}
                    onChange={(event) => updateField(selected, { name: event.target.value })}
                  />
                  {selected.kind === "choice" && (
                    <Input
                      id={`${ID}-answer`}
                      label="Answer this circle stands for"
                      hint="Press Single choice again to add one more answer to this question"
                      maxLength={LIMITS.maxName}
                      value={selected.value}
                      onChange={(event) => update(selected.id, { value: event.target.value })}
                    />
                  )}
                  {selected.kind === "list" && (
                    <Textarea
                      id={`${ID}-options`}
                      label="Answers to choose from, one on each line"
                      hint={`${optionsOf(selected).length} answers. Latin letters only: PDF readers show others as blanks`}
                      rows={4}
                      value={selected.options}
                      onChange={(event) => update(selected.id, { options: event.target.value })}
                    />
                  )}
                  {selected.kind === "text" && (
                    <>
                      <Checkbox
                        id={`${ID}-multiline`}
                        label="More than one line"
                        checked={selected.multiline}
                        onChange={(event) =>
                          update(selected.id, { multiline: event.target.checked })
                        }
                      />
                      <Input
                        id={`${ID}-max`}
                        label="Most letters allowed"
                        hint="0 for no limit"
                        type="number"
                        min={0}
                        max={10000}
                        value={String(selected.maxLength)}
                        onChange={(event) => {
                          const most = Math.round(event.target.valueAsNumber || 0);
                          if (most >= 0 && most <= 10000) update(selected.id, { maxLength: most });
                        }}
                      />
                    </>
                  )}
                  <Checkbox
                    id={`${ID}-required`}
                    label="Must be filled in"
                    checked={selected.required}
                    onChange={(event) => updateField(selected, { required: event.target.checked })}
                  />
                  {selected.kind !== "sign" && (
                    <Checkbox
                      id={`${ID}-outline`}
                      label="Draw an outline around it"
                      checked={selected.outline}
                      onChange={(event) => update(selected.id, { outline: event.target.checked })}
                    />
                  )}
                </>
              )}
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                {mm("From left, mm", "x")}
                {mm("From top, mm", "y")}
                {selected.kind !== "label" && mm("Width, mm", "width")}
                {selected.kind !== "label" && mm("Height, mm", "height")}
              </div>
              <div className="ni-workspace__actions">
                <Button
                  variant="secondary"
                  disabled={!placing || items.length >= LIMITS.maxItems}
                  onClick={() => placing && add(copyItem(selected, placing))}
                >
                  Copy
                </Button>
                <Button variant="danger" onClick={() => remove(selected.id)}>
                  Delete
                </Button>
              </div>
            </section>
          )}

          {problems.length > 0 && (
            <Alert tone="warning" title="To change before saving" id={`${ID}-problems`}>
              <ul className="grid gap-1">
                {problems.slice(0, 10).map((problem) => (
                  <li key={`${problem.id} ${problem.text}`}>
                    Page {problem.page}: {problem.text}{" "}
                    <button
                      type="button"
                      className="underline"
                      onClick={() => {
                        setPageNo(problem.page);
                        setSelectedId(problem.id);
                      }}
                    >
                      Show
                    </button>
                  </li>
                ))}
              </ul>
            </Alert>
          )}
          <div className="ni-workspace__actions">
            <Button
              variant="primary"
              loading={saving}
              disabled={fields === 0 || problems.length > 0}
              onClick={() => void save()}
            >
              Make the form
            </Button>
          </div>
          {result && (
            <FileResultList label="Finished form">
              <FileResult
                name={result.name}
                icon="pdf"
                meta={`${result.fields} ${result.fields === 1 ? "field" : "fields"} added, ${formatSize(result.blob.size)}`}
                state="done"
                actions={
                  <Button
                    size="sm"
                    aria-label={`Download ${result.name}`}
                    onClick={() => saveFile(result.blob, result.name, { type: "application/pdf" })}
                  >
                    Download
                  </Button>
                }
              />
            </FileResultList>
          )}
        </>
      )}
      {error && (
        <p className="text-sm text-danger-text" role="alert">
          {error}
        </p>
      )}
    </>
  );
}
