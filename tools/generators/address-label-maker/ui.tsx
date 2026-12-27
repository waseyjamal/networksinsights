import { firstChoice, resolveSheet } from "@networksinsights/tool-sdk/label-sheets";
import { unknownNames } from "@networksinsights/tool-sdk/lists";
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
  Textarea,
  useListInput,
  useObjectUrl,
  usePreview,
  WorkerJobError,
} from "@ui";
import { useRef, useState } from "react";
import {
  firstTemplate,
  type Job,
  type JobResult,
  type LabelJob,
  LIMITS,
  MESSAGES,
  pastedAddresses,
  restOfSheet,
  SIZES,
  type Style,
} from "./logic";

// The workspace of Address Label Maker. The list and the options are kept here; worker.ts lays every
// address out after each change, so the preview, the counts and the addresses that do not fit are
// always those of the file that will be saved.

const client = createWorkerClient<Job, JobResult>(
  () => new Worker(new URL("./worker.ts", import.meta.url), { type: "module" }),
);

const openList = async (file: File) => {
  const result = await client.run({ kind: "open", file });
  return result.kind === "open" ? result.sheets : [];
};

/** Lays every address out, and draws the first sheet. */
const layOut = async (job: LabelJob) => {
  const result = await client.run({ kind: "preview", job });
  return result.kind === "preview" ? result : null;
};

const failure = (caught: unknown) =>
  caught instanceof WorkerJobError && caught.expected ? caught.message : MESSAGES.failed;

const plural = (count: number, one: string, many: string) =>
  `${count.toLocaleString("en")} ${count === 1 ? one : many}`;

const LISTED = 50;

export default function ToolUi() {
  const list = useListInput({
    open: openList,
    parse: pastedAddresses,
    hasColumns: (text) => text.includes("\t"),
  });
  const [typed, setTyped] = useState<{ for: string; text: string } | null>(null);
  const [style, setStyle] = useState<Style>({ font: "sans", size: 11, align: "left", bold: true });
  const [sheet, setSheet] = useState(firstChoice);
  const [copies, setCopies] = useState("");
  const [busy, setBusy] = useState<"" | "making" | "test">("");
  const [progress, setProgress] = useState<{ value: number; label: string } | null>(null);
  const [message, setMessage] = useState<{ tone: "success" | "danger"; text: string } | null>(null);
  const controller = useRef<AbortController | null>(null);

  const { rows, names } = list;
  // The lines the visitor typed belong to the columns they were typed for.
  const columns = names.join("\n");
  const template = typed?.for === columns ? typed.text : firstTemplate(names);
  const wrong = list.state.columns ? unknownNames(template, names) : [];
  const resolved = resolveSheet(sheet);
  const defaultCopies =
    rows.length === 1 && resolved.ok ? restOfSheet(resolved.sheet, resolved.start) : 1;
  const wanted = copies.trim() === "" ? defaultCopies : Number(copies.trim().replace(",", "."));
  const tooMany = rows.length > LIMITS.maxAddresses;
  const copiesError =
    !Number.isInteger(wanted) || wanted < 1
      ? "Type a whole number from 1."
      : !tooMany && wanted * rows.length > LIMITS.maxLabels
        ? `That is more than ${LIMITS.maxLabels.toLocaleString("en")} labels. Print fewer at a time.`
        : "";

  const job: LabelJob | null =
    rows.length > 0 && !tooMany && resolved.ok && copiesError === ""
      ? {
          template,
          names,
          rows,
          style,
          sheet: resolved.sheet,
          start: resolved.start,
          nudge: resolved.nudge,
          copies: wanted,
        }
      : null;

  const preview = usePreview(layOut, job, [rows, template, style, sheet, wanted]);
  const laid = preview.result;
  const picture = useObjectUrl(laid?.picture);

  const run = async (input: Job, what: "making" | "test") => {
    const stop = new AbortController();
    controller.current = stop;
    setBusy(what);
    setMessage(null);
    try {
      const result = await client.run(input, {
        signal: stop.signal,
        onProgress: ({ done, total }) =>
          setProgress({ value: (done / total) * 100, label: `sheet ${done + 1} of ${total}` }),
      });
      if (result.kind === "labels") {
        saveFile(result.bytes, "address-labels.pdf");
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
      setProgress(null);
    }
  };

  const look = (change: Partial<Style>) => setStyle((now) => ({ ...now, ...change }));

  return (
    <>
      <ListInput
        id="address-label-maker-list"
        label="Addresses"
        hint="Leave an empty line between two addresses, or copy the cells of a spreadsheet."
        placeholder={"Asha Rao\n12 MG Road\nPune 411001\n\nImran Khan\n…"}
        rows={8}
        state={list.state}
      />
      {tooMany && (
        <Alert tone="warning">
          {`This list has ${rows.length.toLocaleString("en")} addresses. Print up to ${LIMITS.maxAddresses.toLocaleString("en")} at a time.`}
        </Alert>
      )}

      {list.state.columns && names.length > 0 && (
        <Textarea
          id="address-label-maker-template"
          label="Lines of each label"
          hint={`A name in braces is a column of your list: ${names.map((name) => `{${name}}`).join(" ")}`}
          error={wrong.length > 0 ? `No column is called ${wrong.join(", ")}.` : undefined}
          rows={Math.min(8, template.split("\n").length + 1)}
          spellCheck={false}
          value={template}
          onChange={(event) => setTyped({ for: columns, text: event.target.value })}
        />
      )}

      <LabelSheetFields id="address-label-maker" value={sheet} onChange={setSheet} />
      {!resolved.ok && <Alert tone="warning">{resolved.error}</Alert>}

      <div className="grid items-start gap-4 sm:grid-cols-2">
        <Select
          id="address-label-maker-size"
          label="Largest letters"
          hint="A long address gets smaller ones, so that it fits"
          value={String(style.size)}
          onChange={(event) => look({ size: Number(event.target.value) })}
        >
          {SIZES.map((size) => (
            <option key={size} value={size}>
              {size} points
            </option>
          ))}
        </Select>
        <Input
          id="address-label-maker-copies"
          label="Labels of each address"
          hint={rows.length === 1 ? "Empty fills the rest of the sheet" : "Empty makes one of each"}
          inputMode="numeric"
          placeholder={String(defaultCopies)}
          value={copies}
          error={copiesError || undefined}
          onChange={(event) => setCopies(event.target.value)}
        />
        <Select
          id="address-label-maker-font"
          label="Letters"
          value={style.font}
          onChange={(event) => look({ font: event.target.value as Style["font"] })}
        >
          <option value="sans">Plain (Noto Sans)</option>
          <option value="serif">With serifs (Noto Serif)</option>
        </Select>
        <Select
          id="address-label-maker-align"
          label="Lines"
          value={style.align}
          onChange={(event) => look({ align: event.target.value as Style["align"] })}
        >
          <option value="left">Start at the left</option>
          <option value="center">In the middle</option>
        </Select>
        <Checkbox
          id="address-label-maker-bold"
          label="First line in bold"
          checked={style.bold}
          onChange={(event) => look({ bold: event.target.checked })}
        />
      </div>

      {laid && (
        <div className="grid gap-2">
          <p className="text-sm text-fg-muted" id="address-label-maker-facts">
            {`${plural(laid.labels, "label", "labels")} on ${plural(laid.sheets, "sheet", "sheets")}.`}
            {laid.smaller > 0 &&
              ` ${plural(laid.smaller, "address has", "addresses have")} smaller letters to fit.`}
          </p>
          {laid.problems.length > 0 && (
            <>
              <Alert tone="warning" id="address-label-maker-problems">
                {`${plural(laid.problems.length, "address is", "addresses are")} left out${laid.problems.length > LISTED ? `. The first ${LISTED} are listed` : ""}.`}
              </Alert>
              <DataTable
                id="address-label-maker-problem-table"
                label="Addresses left out"
                columns={["Row", "Address", "Why"]}
                rows={laid.problems
                  .slice(0, LISTED)
                  .map(({ row, address, error }) => [String(row), address.slice(0, 120), error])}
                align={["start", "start", "start"]}
              />
            </>
          )}
          {picture && (
            <img
              id="address-label-maker-preview"
              src={picture}
              alt="The first sheet of labels"
              className="h-auto w-full max-w-lg rounded-sm border border-border"
            />
          )}
        </div>
      )}

      {preview.error !== null && <Alert tone="danger">{failure(preview.error)}</Alert>}

      <div className="ni-workspace__actions">
        <Button
          variant="primary"
          loading={busy === "making"}
          disabled={!job}
          onClick={() => job && void run({ kind: "labels", job }, "making")}
        >
          Download labels (PDF)
        </Button>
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
        {busy === "making" && (
          <Button variant="ghost" onClick={() => controller.current?.abort()}>
            Cancel
          </Button>
        )}
      </div>
      {busy === "making" && progress && (
        <Progress label={`Making the labels: ${progress.label}`} value={progress.value} />
      )}
      {message && (
        <Alert tone={message.tone} id="address-label-maker-message">
          {message.text}
        </Alert>
      )}
    </>
  );
}
