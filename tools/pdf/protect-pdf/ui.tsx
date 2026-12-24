import {
  Alert,
  Button,
  Checkbox,
  createWorkerClient,
  Dropzone,
  FileResult,
  FileResultList,
  Input,
  Progress,
  saveFile,
  WorkerJobError,
} from "@ui";
import { useState } from "react";
import {
  type Allowed,
  checkFile,
  type Field,
  type Form,
  formatSize,
  type Job,
  type JobResult,
  LIMITS,
  limitsText,
  MESSAGES,
  passwordHint,
  protectedName,
  readForm,
} from "./logic";

// The workspace of Protect PDF with Password. Choosing a PDF opens it in worker.ts to see whether it is
// signed or locked already; the button locks it there and checks the copy before it is shown (ADR 0094).

const ID = "protect-pdf";

const client = createWorkerClient<Job, JobResult>(
  () => new Worker(new URL("./worker.ts", import.meta.url), { type: "module" }),
);

const failure = (caught: unknown) =>
  caught instanceof WorkerJobError && caught.expected ? caught.message : MESSAGES.failed;
const pagesText = (pages: number) =>
  `${pages.toLocaleString("en")} ${pages === 1 ? "page" : "pages"}`;

type Facts = Extract<JobResult, { kind: "inspect" }>;

const EMPTY: Form = {
  askOpen: true,
  open: "",
  openAgain: "",
  limit: false,
  lift: "",
  liftAgain: "",
  allowed: { print: false, copy: false, change: false },
};
const STOPS: [keyof Allowed, string][] = [
  ["print", "Stop printing"],
  ["copy", "Stop copying text and pictures"],
  ["change", "Stop changes, notes and form filling"],
];

export default function ToolUi() {
  const [chosen, setChosen] = useState<{ file: File; facts: Facts } | null>(null);
  const [opening, setOpening] = useState(false);
  const [fileError, setFileError] = useState("");
  const [form, setForm] = useState<Form>(EMPTY);
  const [show, setShow] = useState(false);
  const [problem, setProblem] = useState<{ field: Field; error: string } | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [result, setResult] = useState<{ blob: Blob; name: string; meta: string } | null>(null);

  const change = (part: Partial<Form>) => {
    setForm((now) => ({ ...now, ...part }));
    setProblem(null);
    setResult(null);
  };

  const choose = async (file: File) => {
    setResult(null);
    setProblem(null);
    setChosen(null);
    const refused = checkFile(file);
    if (refused) {
      setFileError(`${file.name}: ${refused}`);
      return;
    }
    setFileError("");
    setOpening(true);
    try {
      const facts = await client.run({ kind: "inspect", file });
      if (facts.kind !== "inspect") return;
      if (facts.protection === "none") setChosen({ file, facts });
      else
        setFileError(
          `${file.name}: ${facts.protection === "open" ? MESSAGES.alreadyOpen : MESSAGES.alreadyLimits}`,
        );
    } catch (caught) {
      setFileError(`${file.name}: ${failure(caught)}`);
    } finally {
      setOpening(false);
    }
  };

  const protect = async () => {
    if (!chosen) return;
    setResult(null);
    const read = readForm(form);
    if (!read.ok) {
      setProblem(read);
      return;
    }
    setProblem(null);
    setProgress(0);
    try {
      const { file } = chosen;
      const made = await client.run(
        { kind: "protect", file, lock: read.lock },
        { onProgress: ({ done, total }) => setProgress((done / total) * 100) },
      );
      if (made.kind !== "protect") return;
      const parts = [
        pagesText(made.pages),
        formatSize(made.bytes.length),
        read.lock.open ? "asks for the password" : "opens freely",
        limitsText(read.lock.allowed),
      ];
      setResult({
        blob: new Blob([made.bytes], { type: "application/pdf" }),
        name: protectedName(file.name),
        meta: parts.filter(Boolean).join(", "),
      });
    } catch (caught) {
      setProblem({ field: "form", error: failure(caught) });
    } finally {
      setProgress(null);
    }
  };

  const secret = (field: Exclude<Field, "form">, label: string, hint?: string) => (
    <Input
      id={`${ID}-${field}`}
      label={label}
      hint={hint}
      type={show ? "text" : "password"}
      autoComplete="new-password"
      spellCheck={false}
      value={form[field]}
      error={problem?.field === field ? problem.error : undefined}
      onChange={(event) => change({ [field]: event.target.value })}
    />
  );

  return (
    <>
      <Dropzone
        id={`${ID}-file`}
        accept="application/pdf,.pdf"
        multiple={false}
        title="Drop a PDF here"
        hint={`or click to choose. One PDF, up to ${formatSize(LIMITS.maxInputBytes)}`}
        onFiles={(files) => files[0] && void choose(files[0])}
      />
      {opening && <p className="text-sm text-fg-muted">Opening the PDF…</p>}
      {fileError && (
        <Alert tone="warning" title="This file was not opened">
          {fileError}
        </Alert>
      )}

      {chosen && (
        <>
          <p className="text-sm text-fg-muted" id={`${ID}-original`}>
            {`${chosen.file.name}: ${pagesText(chosen.facts.pages)}, ${formatSize(chosen.file.size)}`}
          </p>
          {chosen.facts.signatures > 0 && (
            <Alert tone="warning" title="This PDF is signed" id={`${ID}-signed`}>
              A lock changes the file, so its digital signature will no longer count as valid in the
              copy. Keep the original too.
            </Alert>
          )}
          <form
            className="grid gap-4"
            onSubmit={(event) => {
              event.preventDefault();
              void protect();
            }}
          >
            <Checkbox
              id={`${ID}-ask`}
              label="Ask for a password to open the PDF"
              checked={form.askOpen}
              onChange={(event) => change({ askOpen: event.target.checked })}
            />
            {form.askOpen && (
              <div className="grid items-start gap-4 sm:grid-cols-2">
                {secret("open", "Password to open", passwordHint(form.open) ?? undefined)}
                {secret("openAgain", "The same password again")}
              </div>
            )}
            <Checkbox
              id={`${ID}-limit`}
              label="Limit what people can do with it"
              checked={form.limit}
              onChange={(event) => change({ limit: event.target.checked })}
            />
            {form.limit && (
              <>
                <div className="grid gap-2">
                  {STOPS.map(([key, label]) => (
                    <Checkbox
                      key={key}
                      id={`${ID}-${key}`}
                      label={label}
                      checked={!form.allowed[key]}
                      onChange={(event) =>
                        change({ allowed: { ...form.allowed, [key]: !event.target.checked } })
                      }
                    />
                  ))}
                </div>
                <div className="grid items-start gap-4 sm:grid-cols-2">
                  {secret(
                    "lift",
                    "Password to lift the limits",
                    passwordHint(form.lift) ?? "Keep this one to yourself",
                  )}
                  {secret("liftAgain", "The lifting password again")}
                </div>
                <p className="text-sm text-fg-muted">
                  Limits are a request that Adobe Acrobat and most apps follow. Some apps ignore
                  them, so only the password to open keeps the content secret.
                </p>
              </>
            )}
            <Checkbox
              id={`${ID}-show`}
              label="Show the passwords"
              checked={show}
              onChange={(event) => setShow(event.target.checked)}
            />
            <Alert tone="info" title="Write the password down">
              It is not saved anywhere. Nobody, this site included, can open the PDF without it.
            </Alert>
            <div className="ni-workspace__actions">
              <Button variant="primary" type="submit" loading={progress !== null}>
                Protect PDF
              </Button>
            </div>
          </form>
        </>
      )}

      {progress !== null && <Progress value={progress} label="Locking and checking the PDF" />}
      {problem?.field === "form" && (
        <p className="text-sm text-danger-text" role="alert">
          {problem.error}
        </p>
      )}
      {result && (
        <FileResultList label="Protected PDF">
          <FileResult
            name={result.name}
            meta={result.meta}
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
  );
}
