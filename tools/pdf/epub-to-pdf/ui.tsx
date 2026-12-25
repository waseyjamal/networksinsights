import {
  Alert,
  Button,
  Checkbox,
  createWorkerClient,
  Dropzone,
  Progress,
  Select,
  saveFile,
  useObjectUrl,
  usePreview,
  WorkerJobError,
} from "@ui";
import { useRef, useState } from "react";
import {
  checkFile,
  type Facts,
  FONTS,
  type Font,
  formatSize,
  type Job,
  type JobResult,
  LIMITS,
  MARGINS,
  type Margin,
  MESSAGES,
  type Options,
  outputName,
  PAPERS,
  type Paper,
  SIZES,
  scriptList,
} from "./logic";

// The workspace of EPUB to PDF. Choosing a book reads it in worker.ts; each change of the options draws
// one of its pages again there, and the button makes the whole PDF (ADR 0094).

const ID = "epub-to-pdf";

const client = createWorkerClient<Job, JobResult>(
  () => new Worker(new URL("./worker.ts", import.meta.url), { type: "module" }),
);

async function drawPreview(input: { file: File; options: Options }): Promise<Blob | null> {
  const result = await client.run({ kind: "preview", ...input });
  return result.kind === "preview" ? result.picture : null;
}

const failure = (caught: unknown) =>
  caught instanceof WorkerJobError && caught.expected ? caught.message : MESSAGES.failed;
const plural = (count: number, one: string) =>
  `${count.toLocaleString("en")} ${count === 1 ? one : `${one}s`}`;

export default function ToolUi() {
  const [book, setBook] = useState<{ file: File; facts: Facts } | null>(null);
  const [opening, setOpening] = useState(false);
  const [fileError, setFileError] = useState("");
  const [paper, setPaper] = useState<Paper>("a5");
  const [margin, setMargin] = useState<Margin>("normal");
  const [size, setSize] = useState(11);
  const [font, setFont] = useState<Font>("book");
  const [contents, setContents] = useState(true);
  const [numbers, setNumbers] = useState(true);
  const [progress, setProgress] = useState<{ value: number; label: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<{ text: string; notes: string[] } | null>(null);
  const controller = useRef<AbortController | null>(null);

  const open = async (chosen: File) => {
    setResult(null);
    setError("");
    setBook(null);
    const problem = checkFile(chosen);
    if (problem) {
      setFileError(`${chosen.name}: ${problem}`);
      return;
    }
    setFileError("");
    setOpening(true);
    try {
      const facts = await client.run({ kind: "open", file: chosen });
      if (facts.kind !== "open") return;
      // A book that shows its own contents page needs no second one.
      setContents(!facts.showsContents);
      setBook({ file: chosen, facts });
    } catch (caught) {
      setFileError(`${chosen.name}: ${failure(caught)}`);
    } finally {
      setOpening(false);
    }
  };

  const options: Options = { paper, margin, size, font, contents, numbers };
  const input = book && { file: book.file, options };
  const preview = usePreview(drawPreview, input, [book, paper, margin, size, font, numbers]);
  const picture = useObjectUrl(preview.result);
  const missing = book ? scriptList(book.facts.missing) : "";

  const make = async () => {
    if (!input) return;
    const stop = new AbortController();
    controller.current = stop;
    setBusy(true);
    setError("");
    setResult(null);
    try {
      const made = await client.run(
        { kind: "pdf", ...input },
        {
          signal: stop.signal,
          onProgress: ({ done, total, stage }) =>
            setProgress({ value: (done / Math.max(1, total)) * 100, label: stage ?? "" }),
        },
      );
      if (made.kind !== "pdf") return;
      const name = outputName(input.file.name);
      saveFile(new Blob([made.bytes], { type: "application/pdf" }), name, {
        type: "application/pdf",
        extension: "pdf",
      });
      setResult({
        text: `${name}: ${plural(made.pages, "page")}, ${formatSize(made.bytes.length)}.`,
        notes: made.notes,
      });
    } catch (caught) {
      if (!stop.signal.aborted) setError(failure(caught));
    } finally {
      controller.current = null;
      setBusy(false);
      setProgress(null);
    }
  };

  return (
    <>
      <Dropzone
        id={`${ID}-file`}
        accept=".epub,application/epub+zip"
        multiple={false}
        title="Drop an EPUB book here"
        hint={`or click to choose. One .epub file, up to ${formatSize(LIMITS.maxInputBytes)}`}
        onFiles={(files) => files[0] && void open(files[0])}
      />
      {opening && <p className="text-sm text-fg-muted">Reading the book…</p>}
      {fileError && (
        <Alert tone="warning" title="This book was not opened">
          {fileError}
        </Alert>
      )}

      {book && (
        <>
          <p className="text-sm" id={`${ID}-facts`}>
            <strong>{book.facts.title || book.file.name}</strong>
            {book.facts.author && ` by ${book.facts.author}`}
            {`. ${plural(book.facts.entries, "contents entry").replace("entrys", "entries")}, ${plural(book.facts.pictures, "picture")}.`}
          </p>
          {missing && (
            <Alert
              tone="warning"
              title={`Some letters cannot be drawn: ${missing}`}
              id={`${ID}-missing`}
            >
              They would be empty boxes in the PDF. This tool writes English and other European
              languages, Greek, Russian and other Cyrillic, Hindi, Marathi and Nepali.
            </Alert>
          )}
          {book.facts.fixed && (
            <Alert tone="warning" title="This book has pages of a fixed design" id={`${ID}-fixed`}>
              Its words and pictures are placed one after another here, so the pages will look
              different from the ones in a reading app.
            </Alert>
          )}
          <div className="grid items-start gap-4 sm:grid-cols-2">
            <Select
              id={`${ID}-paper`}
              label="Page size"
              value={paper}
              onChange={(event) => setPaper(event.target.value as Paper)}
            >
              {(Object.keys(PAPERS) as Paper[]).map((key) => (
                <option key={key} value={key}>
                  {PAPERS[key].name}
                </option>
              ))}
            </Select>
            <Select
              id={`${ID}-size`}
              label="Text size"
              value={String(size)}
              onChange={(event) => setSize(Number(event.target.value))}
            >
              {SIZES.map((points) => (
                <option key={points} value={points}>
                  {points} pt
                </option>
              ))}
            </Select>
            <Select
              id={`${ID}-margin`}
              label="Margins"
              value={margin}
              onChange={(event) => setMargin(event.target.value as Margin)}
            >
              {(Object.keys(MARGINS) as Margin[]).map((key) => (
                <option key={key} value={key}>
                  {MARGINS[key].name}
                </option>
              ))}
            </Select>
            <Select
              id={`${ID}-font`}
              label="Font"
              value={font}
              onChange={(event) => setFont(event.target.value as Font)}
            >
              {(Object.keys(FONTS) as Font[]).map((key) => (
                <option key={key} value={key}>
                  {FONTS[key]}
                </option>
              ))}
            </Select>
          </div>
          {book.facts.entries > 0 && (
            <Checkbox
              id={`${ID}-contents`}
              label="Add a contents page with links"
              checked={contents}
              onChange={(event) => setContents(event.target.checked)}
            />
          )}
          <Checkbox
            id={`${ID}-numbers`}
            label="Number the pages"
            checked={numbers}
            onChange={(event) => setNumbers(event.target.checked)}
          />

          {preview.error !== null && <Alert tone="warning">{failure(preview.error)}</Alert>}
          {picture && (
            <img
              id={`${ID}-preview`}
              src={picture}
              alt="One page of the book with these settings"
              className="h-auto w-full max-w-md rounded-sm border border-border"
            />
          )}

          <div className="ni-workspace__actions">
            <Button variant="primary" loading={busy} onClick={() => void make()}>
              Download PDF
            </Button>
            {busy && (
              <Button variant="ghost" onClick={() => controller.current?.abort()}>
                Cancel
              </Button>
            )}
          </div>
          {busy && progress && (
            <Progress label={`Making the PDF: ${progress.label}`} value={progress.value} />
          )}
          {error && <Alert tone="danger">{error}</Alert>}
          {result && (
            <Alert tone="success" id={`${ID}-result`}>
              {result.text}
            </Alert>
          )}
          {result && result.notes.length > 0 && (
            <Alert tone="warning" title="Some parts are different in the PDF" id={`${ID}-notes`}>
              <ul className="grid list-disc gap-1 pl-5">
                {result.notes.map((note) => (
                  <li key={note}>{note}</li>
                ))}
              </ul>
            </Alert>
          )}
        </>
      )}
    </>
  );
}
