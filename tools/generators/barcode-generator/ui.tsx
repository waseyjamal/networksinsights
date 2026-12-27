import { firstChoice, resolveSheet } from "@networksinsights/tool-sdk/label-sheets";
import { pastedList } from "@networksinsights/tool-sdk/lists";
import {
  Alert,
  Button,
  Checkbox,
  createWorkerClient,
  DataTable,
  Input,
  LabelSheetFields,
  ListInput,
  Progress,
  Select,
  saveFile,
  useListInput,
  useObjectUrl,
  usePreview,
  WorkerJobError,
} from "@ui";
import { useMemo, useRef, useState } from "react";
import {
  type BarcodeType,
  barsPath,
  checkList,
  checkLook,
  drawCode,
  encode,
  type Format,
  type Item,
  type Job,
  type JobResult,
  type LabelOptions,
  LIMITS,
  type Look,
  lostZeros,
  MESSAGES,
  makeSeries,
  outsideRetail,
  type Problem,
  pixelModule,
  RESOLUTIONS,
  type Resolution,
  restOfSheet,
  TYPE_INFO,
  TYPES,
} from "./logic";

// The workspace of Barcode Generator: one barcode, a list or a series, drawn as it is typed. The
// bars are checked and previewed on the page; worker.ts makes the files.

const client = createWorkerClient<Job, JobResult>(
  () => new Worker(new URL("./worker.ts", import.meta.url), { type: "module" }),
);

const openList = async (file: File) => {
  const result = await client.run({ kind: "open", file });
  return result.kind === "open" ? result.sheets : [];
};

type Source = "one" | "list" | "series";
type Output = "png" | "svg" | "labels";

/** Lays every label out, and draws the first sheet. */
const drawSheet = async (input: { items: Item[]; options: LabelOptions }) => {
  const result = await client.run({ kind: "preview", ...input });
  return result.kind === "preview" ? result : null;
};

const failure = (caught: unknown) =>
  caught instanceof WorkerJobError && caught.expected ? caught.message : MESSAGES.failed;

const numberIn = (text: string) =>
  text.trim() === "" ? Number.NaN : Number(text.trim().replace(",", "."));

const plural = (count: number, one: string, many: string) =>
  `${count.toLocaleString("en")} ${count === 1 ? one : many}`;

/** Problems listed on the page; the rest are counted. */
const LISTED = 50;

/** The bars on the page: black on white in every theme, because scanners need that. */
function Preview({ type, item, look }: { type: BarcodeType; item: Item; look: Look }) {
  const result = encode(type, item.value);
  if (!result.ok) return null;
  const drawing = drawCode(result.code, look);
  const above = item.caption === "" ? 0 : 5;
  return (
    <svg
      id="barcode-generator-preview"
      role="img"
      aria-label={`Barcode of ${result.code.value}`}
      viewBox={`0 ${-above} ${drawing.width} ${drawing.height + above}`}
      className="h-auto max-h-64 w-full max-w-md rounded-sm border border-border bg-white"
    >
      {above > 0 && (
        <text x={drawing.width / 2} y={-1.2} fontSize={3.2} textAnchor="middle" fill="#000">
          {item.caption}
        </text>
      )}
      <path d={barsPath(drawing.bars)} fill="#000" />
      {drawing.texts.map((text) => (
        <text
          key={text.x}
          x={text.x}
          y={text.y}
          fontSize={text.size}
          textAnchor="middle"
          fill="#000"
        >
          {text.text}
        </text>
      ))}
    </svg>
  );
}

export default function ToolUi() {
  const [type, setType] = useState<BarcodeType>("ean13");
  const [source, setSource] = useState<Source>("one");
  const [value, setValue] = useState("");
  const [caption, setCaption] = useState("");
  const [first, setFirst] = useState("");
  const [count, setCount] = useState("50");
  const [step, setStep] = useState("1");
  const [codeColumn, setCodeColumn] = useState(0);
  const [captionColumn, setCaptionColumn] = useState(-1);
  const [restore, setRestore] = useState<boolean | null>(null);
  const [module, setModule] = useState(String(TYPE_INFO.ean13.module));
  const [height, setHeight] = useState(String(TYPE_INFO.ean13.height));
  const [showText, setShowText] = useState(true);
  const [output, setOutput] = useState<Output>("png");
  const [dpi, setDpi] = useState<Resolution>(600);
  const [sheet, setSheet] = useState(firstChoice);
  const [copies, setCopies] = useState("");
  const [busy, setBusy] = useState<"" | "making" | "test">("");
  const [done, setDone] = useState<{ value: number; label: string } | null>(null);
  const [message, setMessage] = useState<{ tone: "success" | "danger"; text: string } | null>(null);
  const controller = useRef<AbortController | null>(null);
  const list = useListInput({ open: openList, parse: pastedList });

  const look: Look = { module: numberIn(module), height: numberIn(height), text: showText };
  const lookError = checkLook(look);

  // A list of one column has its codes in it; one with more columns names them.
  const column = Math.min(codeColumn, Math.max(0, list.names.length - 1));
  const lost = useMemo(
    () =>
      source === "list"
        ? lostZeros(
            type,
            list.rows.map((row) => row[column] ?? ""),
          )
        : { count: 0, likely: false },
    [source, type, list.rows, column],
  );
  const restoring = lost.count > 0 && (restore ?? lost.likely);

  const made = useMemo<{
    items: Item[];
    problems: Problem[];
    notes: string[];
    error: string;
  }>(() => {
    if (source === "one") {
      if (value.trim() === "") return { items: [], problems: [], notes: [], error: "" };
      const result = encode(type, value);
      if (!result.ok) return { items: [], problems: [], notes: [], error: result.error };
      return {
        items: [{ value: result.code.value, caption: caption.trim() }],
        problems: [],
        notes: result.code.added ? [`Check digit ${result.code.value.at(-1)} added.`] : [],
        error: "",
      };
    }
    if (source === "series") {
      if (first.trim() === "") return { items: [], problems: [], notes: [], error: "" };
      const series = makeSeries(type, first, numberIn(count), numberIn(step));
      if (!series.ok) return { items: [], problems: [], notes: [], error: series.error };
      const items = series.values.map((one) => ({ value: one, caption: "" }));
      const last = encode(type, items.at(-1)?.value ?? "");
      return {
        items,
        problems: [],
        notes: last.ok ? [`The last one is ${last.code.value}.`] : [],
        error: "",
      };
    }
    const entries = list.rows.map((row) => ({
      value: row[column] ?? "",
      caption: captionColumn >= 0 ? (row[captionColumn] ?? "") : "",
    }));
    const checked = checkList(type, entries, restoring);
    const { repeated, added } = checked;
    return {
      items: checked.items,
      problems: checked.problems,
      notes: [
        ...(added > 0
          ? [`${plural(added, "code", "codes")} got the check digit that was missing.`]
          : []),
        ...(repeated > 0
          ? [
              `${plural(repeated, "code stands", "codes stand")} in the list more than once, and each is made again.`,
            ]
          : []),
      ],
      error:
        checked.items.length > LIMITS.maxCodes
          ? `This list has ${checked.items.length.toLocaleString("en")} barcodes. Make up to ${LIMITS.maxCodes.toLocaleString("en")} at a time.`
          : "",
    };
  }, [
    source,
    type,
    value,
    caption,
    first,
    count,
    step,
    list.rows,
    column,
    captionColumn,
    restoring,
  ]);

  const resolved = resolveSheet(sheet);
  const defaultCopies =
    source === "one" && resolved.ok ? restOfSheet(resolved.sheet, resolved.start) : 1;
  const wanted = copies.trim() === "" ? defaultCopies : numberIn(copies);
  const copiesError =
    !Number.isInteger(wanted) || wanted < 1
      ? "Type a whole number from 1."
      : wanted * made.items.length > LIMITS.maxLabels
        ? `That is more than ${LIMITS.maxLabels.toLocaleString("en")} labels. Make fewer at a time.`
        : "";
  const sample = made.items[0];
  const ready = made.items.length > 0 && made.error === "" && lookError === null;
  const labelsReady = ready && resolved.ok && copiesError === "";

  // What the sheet preview is made of: it is drawn again only when one of these changes.
  const previewKey =
    output === "labels" && labelsReady
      ? JSON.stringify([type, made.items, look, resolved, wanted])
      : "";
  const preview = usePreview(
    drawSheet,
    previewKey !== "" && resolved.ok
      ? {
          items: made.items,
          options: {
            type,
            look,
            sheet: resolved.sheet,
            start: resolved.start,
            nudge: resolved.nudge,
            copies: wanted,
          },
        }
      : null,
    [previewKey],
  );
  const page = preview.result;
  const picture = useObjectUrl(page?.picture);

  const chooseType = (next: BarcodeType) => {
    setType(next);
    setModule(String(TYPE_INFO[next].module));
    setHeight(String(TYPE_INFO[next].height));
    setRestore(null);
  };

  const run = async (job: Job, what: "making" | "test") => {
    const stop = new AbortController();
    controller.current = stop;
    setBusy(what);
    setMessage(null);
    setDone(null);
    try {
      const result = await client.run(job, {
        signal: stop.signal,
        onProgress: ({ done: at, total }) =>
          setDone({ value: (at / total) * 100, label: `${at} of ${total}` }),
      });
      if (result.kind === "images") {
        saveFile(result.bytes, result.name);
        setMessage({
          tone: "success",
          text: `${plural(made.items.length, "barcode", "barcodes")} saved in ${result.name}.`,
        });
      } else if (result.kind === "labels") {
        saveFile(result.bytes, "barcode-labels.pdf");
        setMessage({
          tone: "success",
          text: `${plural(result.labels, "label", "labels")} on ${plural(result.sheets, "sheet", "sheets")}. Print at 100%, not “fit to page”.`,
        });
      } else if (result.kind === "test") {
        saveFile(result.bytes, "label-test-page.pdf");
        setMessage({
          tone: "success",
          text: "Print the test page at 100% on plain paper and hold it against a label sheet in front of a light.",
        });
      }
    } catch (caught) {
      if (!stop.signal.aborted) setMessage({ tone: "danger", text: failure(caught) });
    } finally {
      controller.current = null;
      setBusy("");
      setDone(null);
    }
  };

  const make = () => {
    if (output !== "labels") {
      const format: Format = output;
      void run({ kind: "images", type, items: made.items, look, format, dpi }, "making");
      return;
    }
    if (!resolved.ok) return;
    const { sheet: layout, start, nudge } = resolved;
    const options = { type, look, sheet: layout, start, nudge, copies: wanted };
    void run({ kind: "labels", items: made.items, options }, "making");
  };

  const info = TYPE_INFO[type];
  const real = pixelModule(look.module, dpi).module;
  const several = made.items.length > 1;
  const button =
    output === "labels"
      ? "Download label sheet (PDF)"
      : `Download ${several ? `${made.items.length.toLocaleString("en")} ` : ""}${output.toUpperCase()}${several ? " files (ZIP)" : ""}`;

  return (
    <>
      <div className="grid items-start gap-4 sm:grid-cols-2">
        <Select
          id="barcode-generator-type"
          label="Type of barcode"
          hint={info.hint}
          value={type}
          onChange={(event) => chooseType(event.target.value as BarcodeType)}
        >
          {TYPES.map((one) => (
            <option key={one} value={one}>
              {TYPE_INFO[one].label}
            </option>
          ))}
        </Select>
        <Select
          id="barcode-generator-source"
          label="Make"
          value={source}
          onChange={(event) => setSource(event.target.value as Source)}
        >
          <option value="one">One barcode</option>
          <option value="list">Barcodes from a list or an Excel file</option>
          <option value="series">Numbers that follow each other</option>
        </Select>
      </div>

      {source === "one" && (
        <div className="grid items-start gap-4 sm:grid-cols-2">
          <Input
            id="barcode-generator-value"
            label="Number or text"
            placeholder={info.example}
            spellCheck={false}
            autoComplete="off"
            value={value}
            error={made.error || undefined}
            onChange={(event) => setValue(event.target.value)}
          />
          <Input
            id="barcode-generator-caption"
            label="Line above the bars (optional)"
            hint="Such as the name and price of the product"
            maxLength={LIMITS.maxCaption}
            value={caption}
            onChange={(event) => setCaption(event.target.value)}
          />
        </div>
      )}

      {source === "series" && (
        <div className="grid items-start gap-4 sm:grid-cols-3">
          <Input
            id="barcode-generator-first"
            label="First number"
            hint="The last group of digits goes up"
            placeholder={info.example}
            spellCheck={false}
            autoComplete="off"
            value={first}
            error={made.error || undefined}
            onChange={(event) => setFirst(event.target.value)}
          />
          <Input
            id="barcode-generator-count"
            label="How many"
            inputMode="numeric"
            value={count}
            onChange={(event) => setCount(event.target.value)}
          />
          <Input
            id="barcode-generator-step"
            label="Step"
            inputMode="numeric"
            value={step}
            onChange={(event) => setStep(event.target.value)}
          />
        </div>
      )}

      {source === "list" && (
        <>
          <ListInput
            id="barcode-generator-list"
            label="Codes, one a line"
            hint="Cells copied from a spreadsheet keep their columns."
            placeholder={`${info.example}\n…`}
            state={list.state}
          />
          {list.names.length > 1 && (
            <div className="grid gap-4 sm:grid-cols-2">
              <Select
                id="barcode-generator-code-column"
                label="Column with the codes"
                value={String(column)}
                onChange={(event) => {
                  setCodeColumn(Number(event.target.value));
                  setRestore(null);
                }}
              >
                {list.names.map((name, index) => (
                  <option key={name} value={index}>
                    {name}
                  </option>
                ))}
              </Select>
              <Select
                id="barcode-generator-caption-column"
                label="Line above the bars"
                value={String(captionColumn < list.names.length ? captionColumn : -1)}
                onChange={(event) => setCaptionColumn(Number(event.target.value))}
              >
                <option value="-1">None</option>
                {list.names.map((name, index) => (
                  <option key={name} value={index}>
                    {name}
                  </option>
                ))}
              </Select>
            </div>
          )}
          {lost.count > 0 && (
            <Checkbox
              id="barcode-generator-zeros"
              checked={restoring}
              onChange={(event) => setRestore(event.target.checked)}
              label={`Put back the zeros at the start of ${plural(lost.count, "number", "numbers")}: too short now, right with them. Spreadsheets drop such zeros.`}
            />
          )}
          {made.error !== "" && <Alert tone="warning">{made.error}</Alert>}
        </>
      )}

      {(made.notes.length > 0 || (source !== "one" && made.items.length > 0)) && (
        <p className="text-sm text-fg-muted" id="barcode-generator-notes">
          {[
            ...(source === "one"
              ? []
              : [`${plural(made.items.length, "barcode", "barcodes")} ready.`]),
            ...made.notes,
          ].join(" ")}
        </p>
      )}

      {made.problems.length > 0 && (
        <div className="grid gap-2">
          <Alert tone="warning" id="barcode-generator-problems">
            {`${plural(made.problems.length, "code", "codes")} cannot be made as ${TYPE_INFO[type].label.replace(/ \(.*/, "")} and will be left out${made.problems.length > LISTED ? `. The first ${LISTED} are listed` : ""}.`}
          </Alert>
          <DataTable
            id="barcode-generator-problem-table"
            label="Codes left out"
            columns={["Row", "Code", "Why"]}
            rows={made.problems
              .slice(0, LISTED)
              .map(({ row, value: code, error }) => [String(row), code.slice(0, 60), error])}
            align={["start", "start", "start"]}
          />
        </div>
      )}

      <div className="grid items-start gap-4 sm:grid-cols-3">
        <Input
          id="barcode-generator-module"
          label="Narrowest bar (mm)"
          inputMode="decimal"
          value={module}
          onChange={(event) => setModule(event.target.value)}
        />
        <Input
          id="barcode-generator-height"
          label="Height of the bars (mm)"
          inputMode="decimal"
          value={height}
          onChange={(event) => setHeight(event.target.value)}
        />
        <Select
          id="barcode-generator-output"
          label="Save as"
          value={output}
          onChange={(event) => setOutput(event.target.value as Output)}
        >
          <option value="png">PNG image</option>
          <option value="svg">SVG, sharp at any size</option>
          <option value="labels">Label sheet to print (PDF)</option>
        </Select>
        {output === "png" && (
          <Select
            id="barcode-generator-dpi"
            label="Sharpness of the PNG"
            hint={
              lookError === null
                ? `A bar takes whole pixels, so the narrowest will be ${Math.round(real * 1000) / 1000} mm.`
                : undefined
            }
            value={String(dpi)}
            onChange={(event) => setDpi(Number(event.target.value) as Resolution)}
          >
            {RESOLUTIONS.map((one) => (
              <option key={one} value={one}>
                {one} dots per inch
              </option>
            ))}
          </Select>
        )}
        <Checkbox
          id="barcode-generator-text"
          label="Write the number under the bars"
          checked={showText}
          onChange={(event) => setShowText(event.target.checked)}
        />
      </div>
      {lookError !== null && <Alert tone="warning">{lookError}</Alert>}
      {lookError === null && outsideRetail(type, look.module) && (
        <Alert tone="warning">
          Shops scan EAN and UPC codes whose narrowest bar is 0.264 to 0.66 mm. This one is outside
          that range.
        </Alert>
      )}

      {output === "labels" && (
        <>
          <LabelSheetFields id="barcode-generator-labels" value={sheet} onChange={setSheet} />
          {!resolved.ok && <Alert tone="warning">{resolved.error}</Alert>}
          <Input
            id="barcode-generator-copies"
            label={source === "one" ? "How many labels" : "Labels of each barcode"}
            hint={
              source === "one" ? "Empty fills the rest of the sheet" : "Empty makes one of each"
            }
            inputMode="numeric"
            placeholder={String(defaultCopies)}
            value={copies}
            error={copiesError || undefined}
            onChange={(event) => setCopies(event.target.value)}
          />
        </>
      )}

      {sample && lookError === null && output !== "labels" && (
        <Preview type={type} item={sample} look={look} />
      )}
      {output === "labels" && page && (
        <div className="grid gap-2" id="barcode-generator-sheet">
          {picture && (
            <img
              src={picture}
              alt="The first sheet of labels"
              className="h-auto w-full max-w-md rounded-sm border border-border"
            />
          )}
          {page.narrowest < look.module - 0.0005 && (
            <p className="text-sm text-fg-muted">
              {`Bars are drawn down to ${Math.round(page.narrowest * 1000) / 1000} mm wide to fit the label.`}
              {outsideRetail(type, page.narrowest) &&
                " Shops need 0.264 mm or more: choose a wider label."}
            </p>
          )}
          {page.problems.length > 0 && (
            <Alert tone="warning" title="Some barcodes do not fit this label">
              <ul>
                {page.problems.slice(0, 10).map((problem) => (
                  <li key={problem.value}>{`${problem.value}: ${problem.error}`}</li>
                ))}
              </ul>
              {page.problems.length > 10 && <p>{`And ${page.problems.length - 10} more.`}</p>}
            </Alert>
          )}
        </div>
      )}

      {preview.error !== null && <Alert tone="danger">{failure(preview.error)}</Alert>}

      <div className="ni-workspace__actions">
        <Button
          variant="primary"
          loading={busy === "making"}
          disabled={output === "labels" ? !labelsReady : !ready}
          onClick={make}
        >
          {button}
        </Button>
        {output === "labels" && (
          <Button
            loading={busy === "test"}
            disabled={!resolved.ok}
            onClick={() =>
              resolved.ok &&
              void run({ kind: "test", sheet: resolved.sheet, nudge: resolved.nudge }, "test")
            }
          >
            Download test page
          </Button>
        )}
        {busy === "making" && (
          <Button variant="ghost" onClick={() => controller.current?.abort()}>
            Cancel
          </Button>
        )}
      </div>
      {done && <Progress label={`Making barcodes: ${done.label}`} value={done.value} />}
      {message && (
        <Alert tone={message.tone} id="barcode-generator-message">
          {message.text}
        </Alert>
      )}
    </>
  );
}
