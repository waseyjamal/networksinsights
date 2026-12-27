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
  useObjectUrl,
  usePreview,
  WorkerJobError,
} from "@ui";
import { useRef, useState } from "react";
import {
  checkFile,
  type DateOrder,
  dayName,
  type Facts,
  formatSize,
  type Job,
  type JobResult,
  LIMITS,
  MESSAGES,
  type Options,
  outputName,
  PAPERS,
  type Paper,
  scriptList,
} from "./logic";

// The workspace of WhatsApp Chat to PDF. Choosing an export reads it in worker.ts; each change of the
// options draws the first page again there, and the button makes the whole PDF (ADR 0093).

const ID = "whatsapp-chat-to-pdf";

const client = createWorkerClient<Job, JobResult>(
  () => new Worker(new URL("./worker.ts", import.meta.url), { type: "module" }),
);

type Preview = Extract<JobResult, { kind: "preview" }>;

async function drawPreview(input: { file: File; options: Options }): Promise<Preview | null> {
  const result = await client.run({ kind: "preview", ...input });
  return result.kind === "preview" ? result : null;
}

const failure = (caught: unknown) =>
  caught instanceof WorkerJobError && caught.expected ? caught.message : MESSAGES.failed;
const plural = (count: number, one: string) =>
  `${count.toLocaleString("en")} ${count === 1 ? one : `${one}s`}`;

export default function ToolUi() {
  const [file, setFile] = useState<File | null>(null);
  const [facts, setFacts] = useState<Facts | null>(null);
  const [opening, setOpening] = useState(false);
  const [fileError, setFileError] = useState("");
  const [title, setTitle] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [me, setMe] = useState("");
  const [paper, setPaper] = useState<Paper>("a4");
  const [photos, setPhotos] = useState(true);
  const [progress, setProgress] = useState<{ value: number; label: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: "success" | "danger"; text: string } | null>(null);
  const controller = useRef<AbortController | null>(null);

  const open = async (chosen: File, order?: DateOrder) => {
    setMessage(null);
    const problem = checkFile(chosen);
    if (problem) {
      setFile(null);
      setFacts(null);
      setFileError(`${chosen.name}: ${problem}`);
      return;
    }
    setFileError("");
    setOpening(true);
    try {
      const result = await client.run({ kind: "open", file: chosen, order });
      if (result.kind !== "open") return;
      if (order === undefined) {
        setTitle(result.name ? `WhatsApp chat with ${result.name}` : "WhatsApp chat");
        setMe("");
      }
      setFrom(result.first);
      setTo(result.last);
      setFile(chosen);
      setFacts(result);
    } catch (caught) {
      setFile(null);
      setFacts(null);
      setFileError(`${chosen.name}: ${failure(caught)}`);
    } finally {
      setOpening(false);
    }
  };

  const backwards = from !== "" && to !== "" && from > to;
  const options: Options = { title, from, to, me, paper, photos, order: facts?.order };
  const input = file && facts && !backwards ? { file, options } : null;
  const preview = usePreview(drawPreview, input, [file, facts, title, from, to, me, paper, photos]);
  const shown = preview.result;
  const picture = useObjectUrl(shown?.picture);
  const missing = shown ? scriptList(shown.missing) : "";

  const make = async () => {
    if (!input) return;
    const stop = new AbortController();
    controller.current = stop;
    setBusy(true);
    setMessage(null);
    try {
      const result = await client.run(
        { kind: "pdf", ...input },
        {
          signal: stop.signal,
          onProgress: ({ done, total, stage }) =>
            setProgress({ value: (done / total) * 100, label: stage ?? "" }),
        },
      );
      if (result.kind === "pdf") {
        saveFile(result.bytes, outputName(title));
        setMessage({
          tone: "success",
          text: `${plural(result.messages, "message")} and ${plural(result.photos, "photo")} on ${plural(result.pages, "page")}, ${formatSize(result.bytes.length)}.`,
        });
      }
    } catch (caught) {
      if (!stop.signal.aborted) setMessage({ tone: "danger", text: failure(caught) });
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
        accept=".txt,.zip,text/plain,application/zip"
        multiple={false}
        title="Drop the exported chat here"
        hint={`or click to choose. The .zip or .txt file from WhatsApp's Export chat, up to ${formatSize(LIMITS.maxInputBytes)}`}
        onFiles={(files) => files[0] && void open(files[0])}
      />
      {opening && <p className="text-sm text-fg-muted">Reading the chat…</p>}
      {fileError && (
        <Alert tone="warning" title="This file was not opened">
          {fileError}
        </Alert>
      )}

      {facts && (
        <>
          <p className="text-sm text-fg-muted" id={`${ID}-facts`}>
            {`${plural(facts.messages, "message")} from ${plural(facts.people.length, "person").replace("persons", "people")}, ${dayName(facts.first)} to ${dayName(facts.last)}. ${facts.photos === 0 ? "No photos in this file." : `${plural(facts.photos, "photo")} and stickers.`}`}
          </p>
          <div className="grid items-start gap-4 sm:grid-cols-2">
            <Input
              id={`${ID}-heading`}
              label="Title"
              maxLength={120}
              value={title}
              onChange={(event) => setTitle(event.target.value)}
            />
            <Select
              id={`${ID}-me`}
              label="Messages on the right"
              hint="Choose your own name to see the chat as on your phone"
              value={me}
              onChange={(event) => setMe(event.target.value)}
            >
              <option value="">Nobody's</option>
              {facts.people.map(({ name, messages }) => (
                <option key={name} value={name}>
                  {name} ({messages.toLocaleString("en")})
                </option>
              ))}
            </Select>
            <Input
              id={`${ID}-from`}
              label="From"
              type="date"
              min={facts.first}
              max={facts.last}
              value={from}
              onChange={(event) => setFrom(event.target.value)}
            />
            <Input
              id={`${ID}-to`}
              label="To"
              type="date"
              min={facts.first}
              max={facts.last}
              value={to}
              error={backwards ? "This day is before the first one." : undefined}
              onChange={(event) => setTo(event.target.value)}
            />
            <Select
              id={`${ID}-paper`}
              label="Paper"
              value={paper}
              onChange={(event) => setPaper(event.target.value as Paper)}
            >
              {(Object.keys(PAPERS) as Paper[]).map((key) => (
                <option key={key} value={key}>
                  {PAPERS[key].name}
                </option>
              ))}
            </Select>
            {facts.order !== "ymd" && (
              <Select
                id={`${ID}-order`}
                label="Dates in the file"
                hint={
                  facts.certain
                    ? undefined
                    : "These dates can be read both ways. Check one you remember."
                }
                value={facts.order}
                onChange={(event) => file && void open(file, event.target.value as DateOrder)}
              >
                <option value="dmy">Day first (31/12)</option>
                <option value="mdy">Month first (12/31)</option>
              </Select>
            )}
          </div>
          {facts.photos > 0 && (
            <Checkbox
              id={`${ID}-photos`}
              label="Show photos and stickers"
              checked={photos}
              onChange={(event) => setPhotos(event.target.checked)}
            />
          )}

          {missing && (
            <Alert
              tone="warning"
              title={`Some letters cannot be drawn: ${missing}`}
              id={`${ID}-missing`}
            >
              They would be empty boxes in the PDF. This tool writes English and other European
              languages, Hindi, Marathi and Nepali, and emoji.
            </Alert>
          )}
          {preview.error !== null && <Alert tone="warning">{failure(preview.error)}</Alert>}
          {picture && (
            <img
              id={`${ID}-preview`}
              src={picture}
              alt="The first page of the chat"
              className="h-auto w-full max-w-lg rounded-sm border border-border"
            />
          )}

          <div className="ni-workspace__actions">
            <Button
              variant="primary"
              loading={busy}
              disabled={!input || preview.error !== null}
              onClick={() => void make()}
            >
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
          {message && (
            <Alert tone={message.tone} id={`${ID}-message`}>
              {message.text}
            </Alert>
          )}
        </>
      )}
    </>
  );
}
