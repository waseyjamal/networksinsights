import { formatSize } from "@networksinsights/tool-sdk/archive-names";
import {
  Alert,
  Button,
  createWorkerClient,
  Dropzone,
  Input,
  Progress,
  saveFile,
  WorkerJobError,
} from "@ui";
import { useRef, useState } from "react";
import {
  type Archive,
  arrange,
  type Entry,
  type Job,
  type JobResult,
  LIMITS,
  type Listing,
  MESSAGES,
  type Trouble,
  zipName,
} from "./logic";

// The workspace of RAR and 7Z Extractor: open an archive or all its parts, give the password when it
// has one, and save one file or everything as a ZIP. 7-Zip loads in the worker with the first archive,
// never with the page. The password stays in this page's memory until another archive is opened.

const client = createWorkerClient<Job, JobResult>(
  () => new Worker(new URL("./worker.ts", import.meta.url), { type: "module" }),
);

/** Files shown at a time: more would make the page slow. */
const SHOWN = 100;

const wordsOf = (caught: unknown) =>
  caught instanceof WorkerJobError && caught.expected ? caught.message : MESSAGES.damaged;
const count = (number: number, one: string, many: string) =>
  `${number.toLocaleString("en")} ${number === 1 ? one : many}`;

interface Opened {
  archive: Archive;
  name: string;
}

export default function ToolUi() {
  const [opened, setOpened] = useState<Opened | null>(null);
  const [listing, setListing] = useState<Listing | null>(null);
  const [password, setPassword] = useState("");
  const [locked, setLocked] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const [progress, setProgress] = useState<{ value: number; label: string } | null>(null);
  const [find, setFind] = useState("");
  const [errors, setErrors] = useState<Record<number, string>>({});
  const [left, setLeft] = useState<Trouble[]>([]);
  const [status, setStatus] = useState("");
  const job = useRef<AbortController | null>(null);

  /** One job at a time; `label` says what is being done. */
  const run = async (label: string, task: Job, fail: (words: string) => void) => {
    job.current?.abort();
    const controller = new AbortController();
    job.current = controller;
    setBusy(label);
    setStatus("");
    try {
      return await client.run(task, {
        signal: controller.signal,
        onProgress: ({ done, total, stage }) =>
          setProgress({ value: Math.round((done / total) * 100), label: stage ?? label }),
      });
    } catch (caught) {
      if (!controller.signal.aborted) fail(wordsOf(caught));
      return null;
    } finally {
      if (job.current === controller) {
        job.current = null;
        setBusy("");
        setProgress(null);
      }
    }
  };

  const list = async (next: Opened) => {
    setError("");
    const answer = await run(
      "Reading the archive",
      { kind: "list", archive: next.archive },
      setError,
    );
    if (answer?.kind === "locked") {
      setLocked(true);
      if (answer.tried) setError(MESSAGES.wrongPassword);
    }
    if (answer?.kind === "list") {
      setLocked(false);
      setListing(answer.listing);
    }
  };

  const open = async (files: File[]) => {
    if (files.length === 0) return;
    setOpened(null);
    setListing(null);
    setLocked(false);
    setPassword("");
    setFind("");
    setErrors({});
    setLeft([]);
    setStatus("");
    const chosen = arrange(files);
    if (!chosen.ok) {
      setError(chosen.message);
      return;
    }
    const parts = chosen.order.flatMap((index) => files[index] ?? []);
    const next = {
      archive: { files: parts, joined: chosen.joined, password: "" },
      name: chosen.name,
    };
    setOpened(next);
    await list(next);
  };

  const withPassword = opened && { ...opened, archive: { ...opened.archive, password } };

  const saveOne = async (entry: Entry) => {
    if (!withPassword) return;
    const answer = await run(
      `Unpacking ${entry.saveAs}`,
      {
        kind: "one",
        archive: withPassword.archive,
        entry: { path: entry.path, turn: entry.turn, locked: entry.locked },
      },
      (words) => setErrors((now) => ({ ...now, [entry.index]: words })),
    );
    if (answer?.kind !== "one") return;
    setErrors(({ [entry.index]: _gone, ...rest }) => rest);
    saveFile(answer.blob, entry.saveAs);
    setStatus(`${entry.saveAs} is saved.`);
  };

  const saveAll = async () => {
    if (!withPassword || !listing) return;
    setError("");
    setLeft([]);
    const answer = await run(
      "Unpacking",
      {
        kind: "all",
        archive: withPassword.archive,
        bytes: listing.bytes,
        locked: listing.locked,
      },
      setError,
    );
    if (answer?.kind !== "all") return;
    const name = zipName(withPassword.name);
    saveFile(answer.blob, name, { type: "application/zip" });
    // 7-Zip complains about some links too; they are left out and counted, whatever it says.
    const links = new Set(listing.files.filter((file) => file.link).map((file) => file.path));
    setLeft(answer.left.filter(({ path }) => path === null || !links.has(path)));
    setStatus(
      `${count(answer.saved, "file is", "files are")} saved in ${name}.${links.size > 0 ? ` ${count(links.size, "link was", "links were")} left out.` : ""}`,
    );
  };

  const wanted = find.trim().toLowerCase();
  const matches = listing?.files.filter((file) => file.shown.toLowerCase().includes(wanted)) ?? [];
  const waiting = busy !== "";
  const needsPassword = listing?.locked === true && password === "";

  return (
    <div id="rar-7z-extractor-workspace" className="grid gap-4">
      <Dropzone
        id="rar-7z-extractor-file"
        accept=".rar,.7z,.001,.r00,application/vnd.rar,application/x-rar-compressed,application/x-7z-compressed,*/*"
        multiple
        title="Drop a RAR or 7Z file here"
        hint={`or click to choose. For a split archive, choose all parts together. Up to ${formatSize(LIMITS.maxInputBytes)}`}
        onFiles={(files) => void open(files)}
      />
      {waiting && (
        <div className="grid gap-2">
          <Progress
            label={progress?.label ?? busy}
            {...(progress ? { value: progress.value } : {})}
          />
          <div className="ni-workspace__actions">
            <Button variant="ghost" size="sm" onClick={() => job.current?.abort()}>
              Cancel
            </Button>
          </div>
        </div>
      )}
      {error && (
        <Alert tone="warning" id="rar-7z-extractor-error">
          {error}
        </Alert>
      )}
      {opened && (locked || listing?.locked) && (
        <form
          className={`grid items-end gap-3 ${locked ? "sm:grid-cols-[1fr_auto]" : ""}`}
          onSubmit={(event) => {
            event.preventDefault();
            if (locked && withPassword) {
              setOpened(withPassword);
              void list(withPassword);
            }
          }}
        >
          <Input
            id="rar-7z-extractor-password"
            label="Password of the archive"
            type="password"
            autoComplete="off"
            maxLength={LIMITS.password}
            hint={
              locked
                ? MESSAGES.password
                : "Some files are locked. The password is used on this page only and is not kept."
            }
            value={password}
            onChange={(event) => setPassword(event.target.value)}
          />
          {locked && (
            <Button type="submit" variant="primary" disabled={password === "" || waiting}>
              Open
            </Button>
          )}
        </form>
      )}
      {opened && listing && (
        <>
          <p className="text-sm text-fg-muted" id="rar-7z-extractor-summary">
            {`${opened.name}: ${count(listing.files.length, "file", "files")}${listing.folders > 0 ? ` in ${count(listing.folders, "folder", "folders")}` : ""}, ${formatSize(listing.bytes)} unpacked`}
          </p>
          {listing.cut && (
            <Alert tone="warning" title="Not all of this archive is here">
              <p id="rar-7z-extractor-cut">{MESSAGES.cut}</p>
            </Alert>
          )}
          {listing.files.length > 0 && (
            <div className="ni-workspace__actions">
              <Button
                variant="primary"
                disabled={waiting || needsPassword}
                onClick={() => void saveAll()}
              >
                Save all as a ZIP
              </Button>
            </div>
          )}
          {left.length > 0 && (
            <Alert tone="warning" title="Some files are not in the ZIP">
              <ul id="rar-7z-extractor-left">
                {left.slice(0, 20).map(({ path, message }) => (
                  <li key={path}>{`${path}: ${message}`}</li>
                ))}
              </ul>
              {left.length > 20 && <p>{`And ${left.length - 20} more.`}</p>}
            </Alert>
          )}
          {listing.files.length > 10 && (
            <Input
              id="rar-7z-extractor-find"
              label="Find a file"
              autoComplete="off"
              value={find}
              onChange={(event) => setFind(event.target.value)}
            />
          )}
          <ul className="grid gap-3" id="rar-7z-extractor-list">
            {matches.slice(0, SHOWN).map((entry) => (
              <li key={entry.index} className="grid gap-1" data-entry={entry.shown}>
                <span className="break-all text-sm">
                  {entry.shown}
                  {entry.size !== null && `, ${formatSize(entry.size)}`}
                </span>
                {entry.link ? (
                  <span className="text-sm text-fg-muted">Not extracted. {MESSAGES.link}</span>
                ) : (
                  <div>
                    <Button
                      size="sm"
                      disabled={waiting || (entry.locked && password === "")}
                      onClick={() => void saveOne(entry)}
                    >
                      {`Save ${entry.saveAs}`}
                    </Button>
                  </div>
                )}
                {errors[entry.index] && (
                  <span className="text-sm text-danger-text" role="alert">
                    {errors[entry.index]}
                  </span>
                )}
              </li>
            ))}
          </ul>
          {matches.length > SHOWN && (
            <p className="text-sm text-fg-muted">
              {`The first ${SHOWN} of ${matches.length.toLocaleString("en")} files are shown. Write a part of a name above to find another one.`}
            </p>
          )}
        </>
      )}
      <p className="text-sm" aria-live="polite" id="rar-7z-extractor-status">
        {status}
      </p>
    </div>
  );
}
