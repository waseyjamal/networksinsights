import {
  Alert,
  Button,
  createWorkerClient,
  Dropzone,
  FileResult,
  FileResultList,
  Progress,
  Select,
  saveFile,
  WorkerJobError,
} from "@ui";
import { useState } from "react";
import {
  canRun,
  checkFiles,
  formatSize,
  isEmailFile,
  type Job,
  type JobResult,
  LIMITS,
  MESSAGES,
  PAPERS,
  type Paper,
  type Person,
  pdfName,
  personText,
  type Shown,
  type ShownFile,
} from "./logic";
import { Message } from "./Message";

// The workspace of Outlook MSG and EML Viewer. Each file is read in worker.ts, which gives back a view
// with nothing in it that could run or call out; Message.tsx draws it (ADR 0094).

const ID = "msg-eml-viewer";

const client = createWorkerClient<Job, JobResult>(
  () => new Worker(new URL("./worker.ts", import.meta.url), { type: "module" }),
);

interface Opened {
  file: File;
  email: Shown;
}

const failure = (caught: unknown, fallback: string) =>
  caught instanceof WorkerJobError && caught.expected ? caught.message : fallback;

/** A date and time as this device shows them, with its time zone. */
const whenText = (iso: string) =>
  new Intl.DateTimeFormat("en-GB", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZoneName: "short",
  }).format(new Date(iso));
const detailText = (value: string) =>
  /^\d{4}-\d\d-\d\dT[\d:.]+Z$/.test(value) ? whenText(value) : value;
const people = (list: readonly Person[]) => list.map(personText).join(", ");

/** The email that a path of attachments leads to. */
const emailAt = (email: Shown, path: readonly number[]): Shown =>
  path.reduce((found, index) => found.files[index]?.message ?? found, email);

export default function ToolUi() {
  const [opened, setOpened] = useState<Opened[]>([]);
  const [current, setCurrent] = useState(0);
  const [path, setPath] = useState<number[]>([]);
  const [reading, setReading] = useState(false);
  const [refused, setRefused] = useState<string[]>([]);
  const [paper, setPaper] = useState<Paper>("a4");
  const [progress, setProgress] = useState<{ value: number; label: string } | null>(null);
  const [saved, setSaved] = useState<{ text: string; notes: string[] } | null>(null);
  const [error, setError] = useState("");

  const show = (index: number, inside: number[] = []) => {
    setCurrent(index);
    setPath(inside);
    setSaved(null);
    setError("");
  };

  const open = async (files: File[]) => {
    const problem = checkFiles(files);
    if (problem) {
      setRefused([problem]);
      return;
    }
    setReading(true);
    setRefused([]);
    const found: Opened[] = [];
    const failed: string[] = [];
    for (const file of files) {
      try {
        const result = await client.run({ kind: "read", file });
        if (result.kind === "read") found.push({ file, email: result.email });
      } catch (caught) {
        const said = failure(caught, isEmailFile(file.name) ? MESSAGES.failed : MESSAGES.notEmail);
        failed.push(`${file.name}: ${said}`);
      }
    }
    setRefused(failed);
    if (found.length > 0) {
      setOpened(found);
      show(0);
    }
    setReading(false);
  };

  const chosen = opened[current];
  const email = chosen && emailAt(chosen.email, path);

  const savePdf = async () => {
    if (!chosen || !email) return;
    setSaved(null);
    setError("");
    setProgress({ value: 0, label: "Reading the email" });
    try {
      const made = await client.run(
        {
          kind: "pdf",
          file: chosen.file,
          path,
          paper,
          when: email.date ? whenText(email.date) : "",
          details: email.details.map(([label, value]) => [label, detailText(value)]),
        },
        {
          onProgress: ({ done, total, stage }) =>
            setProgress({ value: (done / Math.max(1, total)) * 100, label: stage ?? "" }),
        },
      );
      if (made.kind !== "pdf") return;
      const name = pdfName(email.subject);
      saveFile(new Blob([made.bytes], { type: "application/pdf" }), name, {
        type: "application/pdf",
        extension: "pdf",
      });
      setSaved({
        text: `${name}: ${made.pages} ${made.pages === 1 ? "page" : "pages"}, ${formatSize(made.bytes.length)}.`,
        notes: made.notes,
      });
    } catch (caught) {
      setError(failure(caught, MESSAGES.pdfFailed));
    } finally {
      setProgress(null);
    }
  };

  const saveAttachment = (file: ShownFile) =>
    saveFile(
      new Blob([file.bytes], { type: "application/octet-stream" }),
      file.message && !/\.(?:eml|msg)$/i.test(file.name) ? `${file.name}.eml` : file.name,
      { type: "application/octet-stream" },
    );

  const facts: [string, string][] = email
    ? (
        [
          ["From", email.from ? personText(email.from) : ""],
          ["To", people(email.to)],
          ["Cc", people(email.cc)],
          ["Bcc", people(email.bcc)],
          ["Date", email.date ? whenText(email.date) : ""],
          ...email.details.map(([label, value]) => [label, detailText(value)]),
        ] as [string, string][]
      ).filter(([, value]) => value !== "")
    : [];
  const files = (email?.files ?? [])
    .map((file, index) => ({ file, index }))
    .filter(({ file }) => !file.inline);
  const misleading = email?.view.links.filter((link) => link.misleading) ?? [];

  return (
    <>
      <Dropzone
        id={`${ID}-file`}
        accept=".msg,.eml,.oft,application/vnd.ms-outlook,message/rfc822"
        multiple
        title="Drop .msg or .eml emails here"
        hint={`or click to choose. Up to ${LIMITS.maxFiles} files, ${formatSize(LIMITS.maxInputBytes)} together`}
        onFiles={(chosenFiles) => chosenFiles.length > 0 && void open(chosenFiles)}
      />
      {reading && <p className="text-sm text-fg-muted">Opening…</p>}
      {refused.length > 0 && (
        <Alert tone="warning" title="Not opened" id={`${ID}-refused`}>
          <ul className="grid gap-1">
            {refused.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </Alert>
      )}

      {opened.length > 1 && (
        <Select
          id={`${ID}-which`}
          label={`Email (${opened.length} opened)`}
          value={String(current)}
          onChange={(event) => show(Number(event.target.value))}
        >
          {opened.map(({ file, email: one }, index) => (
            <option key={`${file.name}/${file.size}/${file.lastModified}`} value={index}>
              {`${one.subject || "No subject"} (${file.name})`}
            </option>
          ))}
        </Select>
      )}

      {chosen && email && (
        <>
          {path.length > 0 && (
            <div className="ni-workspace__actions">
              <Button variant="secondary" onClick={() => show(current, path.slice(0, -1))}>
                Back to the email around it
              </Button>
            </div>
          )}
          <h2 className="font-semibold text-lg" id={`${ID}-subject`}>
            {email.subject || "No subject"}
          </h2>
          <dl className="grid gap-x-4 gap-y-1 text-sm sm:grid-cols-[auto_1fr]" id={`${ID}-facts`}>
            {facts.map(([label, value]) => (
              <div key={label} className="contents">
                <dt className="text-fg-muted">{label}</dt>
                <dd className="min-w-0 break-words">
                  {value.length > 600 ? (
                    <details>
                      <summary className="cursor-pointer">{`${value.slice(0, 200)}… show all`}</summary>
                      {value}
                    </details>
                  ) : (
                    value
                  )}
                </dd>
              </div>
            ))}
          </dl>

          {email.view.blocked > 0 && (
            <Alert tone="info" id={`${ID}-blocked`}>
              {email.view.blocked === 1
                ? "1 picture was not loaded, because it is kept on the internet: loading it can tell the sender that you opened the email."
                : `${email.view.blocked} pictures were not loaded, because they are kept on the internet: loading them can tell the sender that you opened the email.`}
            </Alert>
          )}
          {misleading.length > 0 && (
            <Alert tone="danger" title="A link does not lead where it says" id={`${ID}-misleading`}>
              <ul className="grid gap-1">
                {misleading.map((link) => (
                  <li key={`${link.text} ${link.address}`} className="break-all">
                    “{link.text}” opens {link.address}
                  </li>
                ))}
              </ul>
            </Alert>
          )}

          {email.sealed ? (
            <Alert tone="warning" id={`${ID}-sealed`}>
              {MESSAGES[email.sealed]}
            </Alert>
          ) : (
            // A message is written for white paper, so it is shown on it in both themes.
            <section
              aria-label="Message"
              id={`${ID}-message`}
              // biome-ignore lint/a11y/noNoninteractiveTabindex: a wide message scrolls sideways, and a keyboard must reach it
              tabIndex={0}
              className="overflow-x-auto break-words rounded-md border border-border bg-paper p-4 text-base text-paper-ink"
            >
              {email.view.body.length > 0 ? (
                <Message nodes={email.view.body} files={email.files} />
              ) : (
                <p>{MESSAGES.empty}</p>
              )}
            </section>
          )}

          {files.length > 0 && (
            <FileResultList label="Attachments">
              {files.map(({ file, index }) => (
                <FileResult
                  key={`${index}-${file.name}`}
                  name={file.name}
                  icon="text"
                  meta={file.message && file.size === 0 ? "Attached email" : formatSize(file.size)}
                  state="done"
                  actions={
                    <>
                      {file.message && (
                        <Button
                          size="sm"
                          aria-label={`Open ${file.name}`}
                          onClick={() => show(current, [...path, index])}
                        >
                          Open
                        </Button>
                      )}
                      {file.size > 0 && (
                        <Button
                          size="sm"
                          variant="secondary"
                          aria-label={`Download ${file.name}`}
                          onClick={() => saveAttachment(file)}
                        >
                          Download
                        </Button>
                      )}
                    </>
                  }
                >
                  {canRun(file.name) && (
                    <span className="text-sm text-warning-text">
                      This kind of file can run code. Open it only if you expected it.
                    </span>
                  )}
                </FileResult>
              ))}
            </FileResultList>
          )}

          {email.view.links.length > 0 && (
            <details className="text-sm" id={`${ID}-links`}>
              <summary className="cursor-pointer font-medium">
                {email.view.links.length === 1
                  ? "Where the link leads"
                  : `Where the ${email.view.links.length} links lead`}
              </summary>
              <ul className="mt-2 grid gap-2">
                {email.view.links.map((link) => (
                  <li key={`${link.text} ${link.address}`}>
                    <span className="block">{link.text || "A picture or an empty link"}</span>
                    <span className="block break-all text-fg-muted">{link.address}</span>
                  </li>
                ))}
              </ul>
            </details>
          )}
          {email.headers && (
            <details className="text-sm" id={`${ID}-headers`}>
              <summary className="cursor-pointer font-medium">Headers</summary>
              <pre className="mt-2 whitespace-pre-wrap break-all font-mono text-fg-muted text-xs">
                {email.headers}
              </pre>
            </details>
          )}

          <div className="flex flex-wrap items-end gap-3">
            <Select
              id={`${ID}-paper`}
              label="Paper for the PDF"
              value={paper}
              onChange={(event) => setPaper(event.target.value as Paper)}
            >
              {(Object.keys(PAPERS) as Paper[]).map((key) => (
                <option key={key} value={key}>
                  {PAPERS[key].name}
                </option>
              ))}
            </Select>
            <Button variant="primary" loading={progress !== null} onClick={() => void savePdf()}>
              Save as PDF
            </Button>
          </div>
          {progress && (
            <Progress label={`Making the PDF: ${progress.label}`} value={progress.value} />
          )}
          {error && <Alert tone="danger">{error}</Alert>}
          {saved && (
            <Alert tone="success" id={`${ID}-saved`}>
              {saved.text}
              {saved.notes.map((note) => ` ${note}`).join("")}
            </Alert>
          )}
        </>
      )}
    </>
  );
}
