import { pastedList, unknownNames } from "@networksinsights/tool-sdk/lists";
import {
  Alert,
  Button,
  Checkbox,
  createWorkerClient,
  DataTable,
  Dropzone,
  Input,
  ListInput,
  PageCanvas,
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
  ALIGNS,
  type Align,
  type CertificateJob,
  COLORS,
  checkPicture,
  DESIGN_NAMES,
  DESIGNS,
  type Design,
  FACES,
  type Face,
  firstItems,
  type Item,
  type Job,
  type JobResult,
  LIMITS,
  MESSAGES,
  nameColumn,
  PAGES,
  type PageId,
  type PictureId,
  type TextItem,
  withName,
} from "./logic";

// The workspace of Bulk Certificate Maker. The certificate is kept here as a list of items; worker.ts
// draws it for one person at a time, and what it draws is what is printed. The items lie over that
// picture as buttons to drag. Every person is checked after each change, so a name that does not fit
// is known before anything is saved.

const client = createWorkerClient<Job, JobResult>(
  () => new Worker(new URL("./worker.ts", import.meta.url), { type: "module" }),
);

const openList = async (file: File) => {
  const result = await client.run({ kind: "open", file });
  return result.kind === "open" ? result.sheets : [];
};

/** Draws the certificate of one person, and checks those of all. */
const draw = async (input: { job: CertificateJob; index: number }) => {
  const result = await client.run({ kind: "preview", ...input });
  return result.kind === "preview" ? result : null;
};

const failure = (caught: unknown) =>
  caught instanceof WorkerJobError && caught.expected ? caught.message : MESSAGES.failed;

const plural = (count: number, one: string, many: string) =>
  `${count.toLocaleString("en")} ${count === 1 ? one : many}`;

const LISTED = 50;
const FIRST_COLOR = COLORS[0].id;
const PICTURES = "image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp";
const percent = (value: number) => String(Math.round(value * 1000) / 10);

/** A number field that lets the visitor type freely and reports only what is in range. */
function NumberField({
  id,
  label,
  value,
  min,
  max,
  onValue,
}: {
  id: string;
  label: string;
  value: string;
  min: number;
  max: number;
  onValue: (value: number) => void;
}) {
  const [typed, setTyped] = useState<string | null>(null);
  const number = Number((typed ?? value).trim().replace(",", "."));
  const wrong = (typed ?? "x").trim() === "" || !(number >= min && number <= max);
  return (
    <Input
      id={id}
      label={label}
      inputMode="decimal"
      value={typed ?? value}
      error={typed !== null && wrong ? `Type ${min} to ${max}.` : undefined}
      onChange={(event) => {
        const text = event.target.value;
        setTyped(text);
        const next = Number(text.trim().replace(",", "."));
        if (text.trim() !== "" && next >= min && next <= max) onValue(next);
      }}
      onBlur={() => setTyped(null)}
    />
  );
}

export default function ToolUi() {
  const list = useListInput({ open: openList, parse: pastedList });
  const [page, setPage] = useState<PageId>("a4-landscape");
  const [design, setDesign] = useState<Design | "own">("classic");
  const [color, setColor] = useState<string>(FIRST_COLOR);
  const [items, setItems] = useState<Item[]>(() => firstItems(FIRST_COLOR));
  const [selected, setSelected] = useState<string | null>("title");
  const [pictures, setPictures] = useState<CertificateJob["pictures"]>({});
  const [background, setBackground] = useState<{ width: number; height: number } | null>(null);
  const [pictureError, setPictureError] = useState("");
  const [picked, setPicked] = useState<{ for: string; column: number } | null>(null);
  const [person, setPerson] = useState(0);
  // The fonts are loaded once there is a name to set, or the visitor changes the design.
  const [touched, setTouched] = useState(false);
  const [output, setOutput] = useState<"pdf" | "zip">("pdf");
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const [message, setMessage] = useState<{ tone: "success" | "danger"; text: string } | null>(null);
  const controller = useRef<AbortController | null>(null);
  const counter = useRef(0);

  const { rows, names } = list;
  const columns = names.join("\n");
  const column = picked?.for === columns ? picked.column : nameColumn(names);
  const named = withName(names, column);
  const tooMany = rows.length > LIMITS.maxPeople;
  const index = Math.min(person, Math.max(0, rows.length - 1));
  // With no list yet, the preview shows the names of the columns in their places.
  const people = rows.length > 0 ? rows.map(named.row) : [named.names];

  const job: CertificateJob | null =
    tooMany || (design === "own" && !background)
      ? null
      : {
          certificate: { page, design, color, background, items },
          names: named.names,
          rows: people,
          column,
          pictures,
        };

  const preview = usePreview(draw, job && (rows.length > 0 || touched) ? { job, index } : null, [
    rows,
    columns,
    column,
    page,
    design,
    color,
    background,
    items,
    pictures,
    index,
  ]);
  const shown = preview.result;
  const picture = useObjectUrl(shown?.picture);

  const change = (id: string, part: Partial<TextItem>) => {
    setTouched(true);
    setItems((now) => now.map((item) => (item.id === id ? ({ ...item, ...part } as Item) : item)));
  };
  const remove = (id: string) => {
    setItems((now) => now.filter((item) => item.id !== id));
    setSelected(null);
  };
  const addText = () => {
    counter.current++;
    const id = `text-${counter.current}`;
    const [, plain] = firstItems(color);
    if (!plain) return;
    setItems((now) => [...now, { ...plain, id, text: "New text", y: 0.68 }]);
    setSelected(id);
  };
  const recolor = (next: string) => {
    // Texts in the colour of the design go with it; one the visitor coloured stays.
    setItems((now) =>
      now.map((item) =>
        item.kind === "text" && item.color === color ? { ...item, color: next } : item,
      ),
    );
    setColor(next);
    setTouched(true);
  };
  const addPicture = async (id: PictureId, file: File | undefined) => {
    if (!file) return;
    const wrong = checkPicture(file);
    setPictureError(wrong ?? "");
    if (wrong) return;
    try {
      const size = await client.run({ kind: "measure", file });
      if (size.kind !== "measure") return;
      const { width, height } = size;
      if (id === "background") setBackground({ width, height });
      else {
        const aspect = width / height;
        const sheet = PAGES[page];
        // A logo at the top, a signature above its line; neither taller than a seventh of the page.
        const wide = Math.min(0.2, (aspect * sheet.height * 0.14) / sheet.width);
        const high = (wide * sheet.width) / aspect / sheet.height;
        const place =
          id === "logo" ? { x: 0.5 - wide / 2, y: 0.045 } : { x: 0.76 - wide / 2, y: 0.785 - high };
        setItems((now) => [
          ...now.filter((item) => item.id !== id),
          { id, kind: "picture", picture: id, width: wide, aspect, ...place },
        ]);
        setSelected(id);
      }
      setPictures((now) => ({ ...now, [id]: file }));
    } catch (caught) {
      setPictureError(failure(caught));
    }
  };

  const make = async () => {
    if (!job) return;
    const stop = new AbortController();
    controller.current = stop;
    setBusy(true);
    setProgress(0);
    setMessage(null);
    try {
      const result = await client.run(
        { kind: "make", job, output },
        {
          signal: stop.signal,
          onProgress: ({ done, total }) => setProgress((done / total) * 100),
        },
      );
      if (result.kind !== "make") return;
      saveFile(result.bytes, result.name);
      setMessage({
        tone: "success",
        text:
          output === "pdf"
            ? `${plural(result.count, "certificate", "certificates")} in one PDF, a page for each person.`
            : `${plural(result.count, "certificate", "certificates")} in a ZIP file, a PDF for each person.`,
      });
    } catch (caught) {
      if (!stop.signal.aborted) setMessage({ tone: "danger", text: failure(caught) });
    } finally {
      controller.current = null;
      setBusy(false);
    }
  };

  const current = items.find((item) => item.id === selected) ?? null;
  const wrongNames = current?.kind === "text" ? unknownNames(current.text, named.names) : [];
  const sheet = PAGES[page];
  const problems = rows.length > 0 ? (shown?.problems ?? []) : [];
  const ready = rows.length - problems.length;
  const labelOf = (item: Item) =>
    item.kind === "text"
      ? `Text: ${item.text || "empty"}`
      : item.id === "logo"
        ? "Logo"
        : "Signature picture";

  return (
    <>
      <ListInput
        id="certificate-maker-list"
        label="Names"
        hint="One name a line, or copy columns from a spreadsheet: every column can be used on the certificate."
        placeholder={"Asha Rao\nImran Khan\n…"}
        rows={6}
        state={list.state}
      />
      {tooMany && (
        <Alert tone="warning">
          {`This list has ${rows.length.toLocaleString("en")} names. Make up to ${LIMITS.maxPeople} certificates at a time.`}
        </Alert>
      )}
      {names.length > 1 && (
        <Select
          id="certificate-maker-column"
          label="Column with the names"
          value={String(column)}
          onChange={(event) => setPicked({ for: columns, column: Number(event.target.value) })}
        >
          {names.map((name, at) => (
            <option key={name} value={at}>
              {name}
            </option>
          ))}
        </Select>
      )}

      <div className="grid items-start gap-4 sm:grid-cols-3">
        <Select
          id="certificate-maker-page"
          label="Page"
          value={page}
          onChange={(event) => {
            setPage(event.target.value as PageId);
            setTouched(true);
          }}
        >
          {(Object.keys(PAGES) as PageId[]).map((id) => (
            <option key={id} value={id}>
              {PAGES[id].label}
            </option>
          ))}
        </Select>
        <Select
          id="certificate-maker-design"
          label="Design"
          value={design}
          onChange={(event) => {
            setDesign(event.target.value as Design | "own");
            setTouched(true);
          }}
        >
          {DESIGNS.map((id) => (
            <option key={id} value={id}>
              {DESIGN_NAMES[id]}
            </option>
          ))}
          <option value="own">My own background</option>
        </Select>
        <Select
          id="certificate-maker-color"
          label="Colour"
          value={color}
          onChange={(event) => recolor(event.target.value)}
        >
          {COLORS.map(({ id, label }) => (
            <option key={id} value={id}>
              {label}
            </option>
          ))}
        </Select>
      </div>

      {design === "own" && (
        <Dropzone
          id="certificate-maker-background"
          accept={PICTURES}
          multiple={false}
          title={
            pictures.background ? `Background: ${pictures.background.name}` : "Your background"
          }
          hint="JPG, PNG or WebP with the frame and everything that stays the same, up to 25 MB"
          onFiles={([file]) => void addPicture("background", file)}
        />
      )}
      <div className="grid items-start gap-4 sm:grid-cols-2">
        <Dropzone
          id="certificate-maker-logo"
          accept={PICTURES}
          multiple={false}
          title={pictures.logo ? "Change the logo" : "Add a logo"}
          hint="A PNG keeps its see-through parts"
          onFiles={([file]) => void addPicture("logo", file)}
        />
        <Dropzone
          id="certificate-maker-signature"
          accept={PICTURES}
          multiple={false}
          title={pictures.signature ? "Change the signature" : "Add a signature"}
          hint="A picture of a signature you may use"
          onFiles={([file]) => void addPicture("signature", file)}
        />
      </div>
      {pictureError && <Alert tone="warning">{pictureError}</Alert>}

      {job && (
        <>
          <PageCanvas
            id="certificate-maker-canvas"
            label={
              rows.length > 0 ? `Certificate ${index + 1} of ${rows.length}` : "Your certificate"
            }
            hint="Drag a text or picture to move it, or select it and use the arrow keys. Delete removes it."
            src={picture ?? undefined}
            aspectRatio={sheet.width / sheet.height}
            items={items.map((item) => ({
              id: item.id,
              label: labelOf(item),
              x: item.x,
              y: item.y,
              width: item.width,
              height:
                shown?.boxes[item.id]?.height ??
                (item.kind === "text"
                  ? (item.size * 1.25) / sheet.height
                  : (item.width * sheet.width) / item.aspect / sheet.height),
              // Before the first preview, and in a browser that cannot draw in a worker, the words
              // stand here.
              content:
                item.kind === "text" && !shown?.picture ? (
                  <span
                    className="block"
                    style={{
                      fontSize: `${(item.size / sheet.width) * 100}cqw`,
                      lineHeight: 1.25,
                      color: `#${item.color}`,
                      textAlign: item.align,
                    }}
                  >
                    {item.text}
                  </span>
                ) : null,
            }))}
            selectedId={selected}
            onSelect={setSelected}
            onMove={(id, x, y) => change(id, { x, y })}
            onDelete={remove}
          />
          <Select
            id="certificate-maker-part"
            label="Text or picture to change"
            hint="Or tap it on the certificate."
            value={current?.id ?? ""}
            onChange={(event) => setSelected(event.target.value || null)}
          >
            <option value="">Choose one</option>
            {items.map((item) => (
              <option key={item.id} value={item.id}>
                {labelOf(item)}
              </option>
            ))}
          </Select>
          <div className="flex flex-wrap items-center gap-2">
            {rows.length > 1 && (
              <>
                <Button size="sm" disabled={index === 0} onClick={() => setPerson(index - 1)}>
                  Previous person
                </Button>
                <Button
                  size="sm"
                  disabled={index >= rows.length - 1}
                  onClick={() => setPerson(index + 1)}
                >
                  Next person
                </Button>
              </>
            )}
            <Button size="sm" disabled={items.length >= LIMITS.maxTexts} onClick={addText}>
              Add text
            </Button>
            {current && (
              <Button size="sm" variant="ghost" onClick={() => remove(current.id)}>
                Remove selected
              </Button>
            )}
          </div>

          {current && (
            <section aria-label="Selected part" className="grid gap-4">
              {current.kind === "text" && (
                <>
                  <Textarea
                    id="certificate-maker-text"
                    label="Text"
                    hint={`Filled in for each person: ${named.names.map((name) => `{${name}}`).join(" ")}`}
                    error={
                      wrongNames.length > 0
                        ? `No column is called ${wrongNames.join(", ")}.`
                        : undefined
                    }
                    rows={2}
                    maxLength={1000}
                    value={current.text}
                    onChange={(event) => change(current.id, { text: event.target.value })}
                  />
                  <div className="grid items-start gap-4 sm:grid-cols-3">
                    <Select
                      id="certificate-maker-face"
                      label="Letters"
                      value={current.face}
                      onChange={(event) => change(current.id, { face: event.target.value as Face })}
                    >
                      {(Object.keys(FACES) as Face[]).map((face) => (
                        <option key={face} value={face}>
                          {FACES[face]}
                        </option>
                      ))}
                    </Select>
                    <NumberField
                      key={`${current.id}-size`}
                      id="certificate-maker-size"
                      label="Size (points)"
                      value={String(current.size)}
                      min={6}
                      max={144}
                      onValue={(size) => change(current.id, { size })}
                    />
                    <Select
                      id="certificate-maker-align"
                      label="Lines start"
                      value={current.align}
                      onChange={(event) =>
                        change(current.id, { align: event.target.value as Align })
                      }
                    >
                      {(Object.keys(ALIGNS) as Align[]).map((align) => (
                        <option key={align} value={align}>
                          {ALIGNS[align]}
                        </option>
                      ))}
                    </Select>
                    <Input
                      id="certificate-maker-text-color"
                      label="Text colour"
                      type="color"
                      value={`#${current.color.toLowerCase()}`}
                      onChange={(event) =>
                        change(current.id, { color: event.target.value.slice(1).toUpperCase() })
                      }
                    />
                    <div className="grid gap-2 sm:col-span-2">
                      <Checkbox
                        id="certificate-maker-bold"
                        label="Bold"
                        disabled={current.face === "script"}
                        checked={current.bold && current.face !== "script"}
                        onChange={(event) => change(current.id, { bold: event.target.checked })}
                      />
                      <Checkbox
                        id="certificate-maker-one-line"
                        label="Keep on one line, with smaller letters for a long name"
                        checked={current.oneLine}
                        onChange={(event) => change(current.id, { oneLine: event.target.checked })}
                      />
                      <Checkbox
                        id="certificate-maker-rule"
                        label="A line above, to sign or write on"
                        checked={current.rule}
                        onChange={(event) => change(current.id, { rule: event.target.checked })}
                      />
                    </div>
                  </div>
                </>
              )}
              <div className="grid items-start gap-4 sm:grid-cols-3">
                <NumberField
                  key={`${current.id}-x`}
                  id="certificate-maker-x"
                  label="From the left (%)"
                  value={percent(current.x)}
                  min={0}
                  max={100}
                  onValue={(value) => change(current.id, { x: value / 100 })}
                />
                <NumberField
                  key={`${current.id}-y`}
                  id="certificate-maker-y"
                  label="From the top (%)"
                  value={percent(current.y)}
                  min={0}
                  max={100}
                  onValue={(value) => change(current.id, { y: value / 100 })}
                />
                <NumberField
                  key={`${current.id}-width`}
                  id="certificate-maker-width"
                  label="Width (%)"
                  value={percent(current.width)}
                  min={2}
                  max={100}
                  onValue={(value) => change(current.id, { width: value / 100 })}
                />
              </div>
            </section>
          )}
        </>
      )}

      {rows.length > 0 && shown && (
        <p className="text-sm text-fg-muted" id="certificate-maker-facts">
          {`${plural(ready, "certificate", "certificates")} ready.`}
          {shown.smaller > 0 &&
            ` ${plural(shown.smaller, "has", "have")} smaller letters, so that a long text fits on its line.`}
        </p>
      )}
      {problems.length > 0 && (
        <>
          <Alert tone="warning" id="certificate-maker-problems">
            {`${plural(problems.length, "certificate is", "certificates are")} left out${problems.length > LISTED ? `. The first ${LISTED} are listed` : ""}.`}
          </Alert>
          <DataTable
            id="certificate-maker-problem-table"
            label="Certificates left out"
            columns={["Row", "Name", "Why"]}
            rows={problems
              .slice(0, LISTED)
              .map(({ row, name, error }) => [String(row), name.slice(0, 80), error])}
            align={["start", "start", "start"]}
          />
        </>
      )}

      {preview.error !== null && <Alert tone="danger">{failure(preview.error)}</Alert>}

      <Select
        id="certificate-maker-output"
        label="Save as"
        value={output}
        onChange={(event) => setOutput(event.target.value as "pdf" | "zip")}
      >
        <option value="pdf">One PDF to print, a page for each person</option>
        <option value="zip">A ZIP file, a PDF for each person to send</option>
      </Select>
      <div className="ni-workspace__actions">
        <Button
          variant="primary"
          loading={busy}
          disabled={!job || rows.length === 0}
          onClick={() => void make()}
        >
          {output === "pdf" ? "Download certificates (PDF)" : "Download certificates (ZIP)"}
        </Button>
        {busy && (
          <Button variant="ghost" onClick={() => controller.current?.abort()}>
            Cancel
          </Button>
        )}
      </div>
      {busy && <Progress label="Making the certificates" value={progress} />}
      {message && (
        <Alert tone={message.tone} id="certificate-maker-message">
          {message.text}
        </Alert>
      )}
    </>
  );
}
