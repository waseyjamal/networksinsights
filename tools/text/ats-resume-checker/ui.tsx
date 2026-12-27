import {
  Alert,
  Badge,
  Button,
  createWorkerClient,
  Dropzone,
  Progress,
  Select,
  saveFile,
  Textarea,
  WorkerJobError,
} from "@ui";
import { useMemo, useState } from "react";
import {
  advertWords,
  checkFile,
  findingsOf,
  formatSize,
  type Job,
  LIMITS,
  type Match,
  MESSAGES,
  matchWords,
  type Result,
  shownText,
  type Tone,
  textName,
  wordList,
} from "./logic";

// The workspace of ATS Resume Checker. Choosing a file reads it in worker.ts; the findings, the plain
// text and the comparison with a job advert are worked out here from what the worker read. There is no
// score on purpose (ADR 0093).

const ID = "ats-resume-checker";

const client = createWorkerClient<Job, Result>(
  () => new Worker(new URL("./worker.ts", import.meta.url), { type: "module" }),
);

const TONES: Readonly<Record<Tone, { label: string; badge: "danger" | "warning" | "success" }>> = {
  problem: { label: "Fix", badge: "danger" },
  check: { label: "Check", badge: "warning" },
  good: { label: "Good", badge: "success" },
};

interface Opened {
  name: string;
  reading: Result;
}

export default function ToolUi() {
  const [opened, setOpened] = useState<Opened | null>(null);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState("");
  const [straight, setStraight] = useState(false);
  const [advert, setAdvert] = useState("");
  const [words, setWords] = useState("");
  const [message, setMessage] = useState("");

  const open = async (files: File[]) => {
    const file = files[0];
    if (!file) return;
    setOpened(null);
    setMessage("");
    setStraight(false);
    const checked = checkFile(file);
    if (!checked.ok) {
      setError(`${file.name}: ${checked.error}`);
      return;
    }
    setError("");
    setBusy(true);
    setProgress(0);
    try {
      const reading = await client.run(
        { kind: checked.kind, file },
        { onProgress: ({ done, total }) => setProgress(Math.round((done / total) * 100)) },
      );
      setOpened({ name: file.name, reading });
    } catch (caught) {
      const known = caught instanceof WorkerJobError && caught.expected;
      setError(`${file.name}: ${known ? caught.message : MESSAGES.damaged}`);
    } finally {
      setBusy(false);
    }
  };

  const reading = opened?.reading;
  const findings = useMemo(() => (reading ? findingsOf(reading) : []), [reading]);
  const text = reading ? shownText((straight && reading.across) || reading.lines) : "";
  const wanted = useMemo(() => wordList(words), [words]);
  const matches = useMemo(
    () => (reading ? matchWords(wanted, reading.lines.join("\n")) : []),
    [reading, wanted],
  );

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setMessage("Text copied.");
    } catch {
      setMessage("The browser did not allow copying. Select the text and copy it yourself.");
    }
  };

  return (
    <>
      <Dropzone
        id={`${ID}-file`}
        accept=".pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
        multiple={false}
        title="Drop your resume here"
        hint={`or click to choose. One PDF or Word file (.docx), up to ${formatSize(LIMITS.maxInputBytes)}`}
        onFiles={(files) => void open(files)}
      />
      {busy && <Progress value={progress} label="Reading the resume" />}
      {error && (
        <Alert tone="warning" title="This file was not read">
          {error}
        </Alert>
      )}

      {opened && reading && (
        <>
          <section aria-labelledby={`${ID}-findings-title`} className="grid gap-4">
            <h3 id={`${ID}-findings-title`} className="text-lg break-words">
              What we found in {opened.name}
            </h3>
            <ul className="grid gap-3" id={`${ID}-findings`}>
              {findings.map(({ id, tone, title, detail }) => (
                <li key={id} className="grid gap-1 rounded-xl border border-border p-4">
                  <p className="flex flex-wrap items-center gap-2 font-semibold">
                    <Badge tone={TONES[tone].badge}>{TONES[tone].label}</Badge>
                    {title}
                  </p>
                  <p className="text-sm break-words text-fg-muted">{detail}</p>
                </li>
              ))}
            </ul>
            <p className="text-sm text-fg-muted">
              There is no score here: each hiring system reads in its own way, and none publishes
              how it ranks.
            </p>
          </section>

          {text !== "" && (
            <>
              {reading.across && (
                <Select
                  id={`${ID}-order`}
                  label="How the columns are read"
                  value={straight ? "across" : "columns"}
                  onChange={(event) => setStraight(event.target.value === "across")}
                >
                  <option value="columns">One column after the other</option>
                  <option value="across">Straight across the page, as simple programs do</option>
                </Select>
              )}
              <Textarea
                id={`${ID}-text`}
                label="The text a program reads"
                readOnly
                rows={14}
                value={text}
              />
              <div className="ni-workspace__actions">
                <Button onClick={() => void copy()}>Copy text</Button>
                <Button
                  onClick={() =>
                    saveFile(
                      new Blob([text], { type: "text/plain;charset=utf-8" }),
                      textName(opened.name),
                      { type: "text/plain" },
                    )
                  }
                >
                  Download .txt
                </Button>
              </div>
              {message && (
                <p className="text-sm text-fg-muted" role="status">
                  {message}
                </p>
              )}
            </>
          )}
        </>
      )}

      <Textarea
        id={`${ID}-advert`}
        label="Job advert (optional)"
        hint="Paste the advert to see which of its words your resume does not have. It stays on your device."
        rows={6}
        maxLength={LIMITS.maxAdvert}
        value={advert}
        onChange={(event) => setAdvert(event.target.value)}
      />
      <div className="ni-workspace__actions">
        <Button
          disabled={advert.trim() === ""}
          onClick={() => setWords(advertWords(advert, LIMITS.maxWords).join("\n"))}
        >
          Pick out its words
        </Button>
      </div>
      {(words !== "" || advert.trim() !== "") && (
        <Textarea
          id={`${ID}-words`}
          label="Words to look for"
          hint="One word or phrase per line. Remove those that say nothing about the job, and add your own."
          rows={8}
          maxLength={LIMITS.maxAdvert}
          value={words}
          onChange={(event) => setWords(event.target.value)}
        />
      )}
      {wanted.length > 0 &&
        (reading ? (
          <Matches matches={matches} />
        ) : (
          <p className="text-sm text-fg-muted" id={`${ID}-need-file`}>
            Choose your resume above to compare it with these words.
          </p>
        ))}
    </>
  );
}

function Matches({ matches }: { matches: readonly Match[] }) {
  const groups = [
    {
      state: "missing",
      title: "Not in your resume",
      note: "Add a word only if it is true of you, in the sentence where you did it.",
    },
    {
      state: "form",
      title: "There in another form",
      note: "A strict program may count these as missing. Use the advert's own form once.",
    },
    { state: "found", title: "In your resume", note: "" },
  ] as const;
  return (
    <section aria-labelledby={`${ID}-matches-title`} className="grid gap-4">
      <h3 id={`${ID}-matches-title`} className="text-lg">
        The advert's words
      </h3>
      {groups.map(({ state, title, note }) => {
        const words = matches.filter((match) => match.state === state);
        if (words.length === 0) return null;
        return (
          <div key={state} className="grid gap-2" id={`${ID}-${state}`}>
            <h4 className="font-semibold">
              {title} ({words.length})
            </h4>
            {note && <p className="text-sm text-fg-muted">{note}</p>}
            <ul className="flex flex-wrap gap-2">
              {words.map((match) => (
                <li
                  key={match.word}
                  className="rounded-md border border-border px-2 py-1 text-sm break-words"
                >
                  {match.word}
                  {match.state === "form" && (
                    <span className="text-fg-muted"> (you wrote “{match.as}”)</span>
                  )}
                </li>
              ))}
            </ul>
          </div>
        );
      })}
    </section>
  );
}
