import {
  Alert,
  Button,
  Checkbox,
  createWorkerClient,
  Dropzone,
  Progress,
  Select,
  saveFile,
  Tabs,
  Textarea,
  usePreview,
  WorkerJobError,
} from "@ui";
import { useMemo, useState } from "react";
import {
  checkFile,
  type Direction,
  FONTS,
  type FontUse,
  formatSize,
  type Input,
  type Job,
  type JobResult,
  LIMITS,
  MESSAGES,
  outputName,
  run,
} from "./logic";

// The workspace of Kruti Dev to Unicode Converter: pasted text converts as it is typed, and a Word file
// goes to worker.ts, which first says which fonts it uses and then converts the chosen ones (ADR 0093).

const client = createWorkerClient<Job, JobResult>(
  () => new Worker(new URL("./worker.ts", import.meta.url), { type: "module" }),
);

const DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
/** Texts up to this many characters convert as they are typed; longer ones in the worker. */
const AT_ONCE = 10_000;

async function convertText(input: Input): Promise<string> {
  const answer = await client.run({ kind: "text", input });
  return answer.kind === "text" ? answer.text : "";
}

const failure = (caught: unknown) =>
  caught instanceof WorkerJobError && caught.expected ? caught.message : MESSAGES.failed;

export default function ToolUi() {
  return (
    <Tabs
      id="kruti-dev-to-unicode-tabs"
      label="What to convert"
      tabs={[
        { id: "text", label: "Text", panel: <TextPanel /> },
        { id: "word", label: "Word file", panel: <WordPanel /> },
      ]}
    />
  );
}

function TextPanel() {
  const [text, setText] = useState("");
  const [direction, setDirection] = useState<Direction>("toUnicode");
  const [keepEnglish, setKeepEnglish] = useState(true);
  const [hindiDigits, setHindiDigits] = useState(false);
  const [message, setMessage] = useState("");
  const forward = direction === "toUnicode";

  const input = useMemo(
    () => ({ text, direction, keepEnglish, hindiDigits }),
    [text, direction, keepEnglish, hindiDigits],
  );
  const long = text.length > AT_ONCE;
  const quick = useMemo(() => (long ? "" : run(input)), [long, input]);
  const slow = usePreview(convertText, long ? input : null, [input]);
  const output = long ? (slow.result ?? "") : quick;

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(output);
      setMessage("Copied.");
    } catch {
      setMessage("The browser did not allow copying. Select the text and copy it yourself.");
    }
  };

  return (
    <div className="grid gap-5">
      <Select
        id="kruti-dev-to-unicode-direction"
        label="Convert"
        value={direction}
        onChange={(event) => setDirection(event.target.value as Direction)}
      >
        <option value="toUnicode">Kruti Dev to Unicode</option>
        <option value="toKrutiDev">Unicode to Kruti Dev</option>
      </Select>
      <Textarea
        id="kruti-dev-to-unicode-text"
        label={forward ? "Kruti Dev text" : "Unicode Hindi text"}
        hint={
          forward
            ? "Paste it here. It looks like Hkkjr, because this box does not use the Kruti Dev font."
            : "Paste or type Hindi, such as भारत."
        }
        rows={7}
        maxLength={LIMITS.maxCharacters}
        spellCheck={false}
        value={text}
        onChange={(event) => {
          setMessage("");
          setText(event.target.value);
        }}
      />
      {forward && (
        <div className="grid gap-2">
          <Checkbox
            label="Keep English words, such as PDF, as they are"
            checked={keepEnglish}
            onChange={(event) => setKeepEnglish(event.target.checked)}
          />
          <Checkbox
            label="Write digits as ०१२३"
            checked={hindiDigits}
            onChange={(event) => setHindiDigits(event.target.checked)}
          />
        </div>
      )}
      <Textarea
        id="kruti-dev-to-unicode-result"
        label={forward ? "Unicode Hindi" : "Kruti Dev text"}
        hint={forward ? undefined : "Set this text in the Kruti Dev 010 font to read it as Hindi."}
        rows={7}
        readOnly
        value={output}
      />
      <div className="ni-workspace__actions">
        <Button variant="primary" disabled={output === ""} onClick={() => void copy()}>
          Copy text
        </Button>
        <Button
          disabled={output === ""}
          onClick={() =>
            saveFile(
              new Blob([output], { type: "text/plain;charset=utf-8" }),
              forward ? "unicode.txt" : "kruti-dev.txt",
              { type: "text/plain" },
            )
          }
        >
          Download .txt
        </Button>
        <Button variant="ghost" disabled={text === ""} onClick={() => setText("")}>
          Clear
        </Button>
      </div>
      {message && (
        <p className="text-sm text-fg-muted" role="status">
          {message}
        </p>
      )}
    </div>
  );
}

interface Converted {
  bytes: Uint8Array<ArrayBuffer>;
  characters: number;
  sample: string;
  name: string;
}

function WordPanel() {
  const [file, setFile] = useState<File | null>(null);
  const [fonts, setFonts] = useState<FontUse[]>([]);
  const [chosen, setChosen] = useState<string[]>([]);
  const [font, setFont] = useState<string>(FONTS[0]);
  const [hindiDigits, setHindiDigits] = useState(false);
  const [busy, setBusy] = useState<"" | "scan" | "convert">("");
  const [progress, setProgress] = useState(0);
  const [stage, setStage] = useState("");
  const [error, setError] = useState("");
  const [result, setResult] = useState<Converted | null>(null);

  const open = async (files: File[]) => {
    const next = files[0];
    if (!next) return;
    setFile(null);
    setFonts([]);
    setResult(null);
    setError("");
    const problem = checkFile(next);
    if (problem) {
      setError(`${next.name}: ${problem}`);
      return;
    }
    setBusy("scan");
    setProgress(0);
    setStage("Reading the document");
    try {
      const answer = await client.run({ kind: "scan", file: next });
      if (answer.kind !== "scan") return;
      setFile(next);
      setFonts(answer.fonts);
      setChosen(answer.fonts.filter((use) => use.kruti).map((use) => use.font));
    } catch (caught) {
      setError(`${next.name}: ${failure(caught)}`);
    } finally {
      setBusy("");
    }
  };

  const convert = async () => {
    if (!file) return;
    setResult(null);
    setError("");
    setBusy("convert");
    setProgress(0);
    try {
      const answer = await client.run(
        { kind: "convert", file, fonts: chosen, font, hindiDigits },
        {
          onProgress: ({ done, total, stage: now }) => {
            setProgress(Math.round((done / total) * 100));
            setStage(now ?? "");
          },
        },
      );
      if (answer.kind === "convert") setResult({ ...answer, name: outputName(file.name) });
    } catch (caught) {
      setError(`${file.name}: ${failure(caught)}`);
    } finally {
      setBusy("");
    }
  };

  const toggle = (name: string, on: boolean) => {
    setResult(null);
    setChosen((now) => (on ? [...now, name] : now.filter((each) => each !== name)));
  };

  return (
    <div className="grid gap-5">
      <Dropzone
        id="kruti-dev-to-unicode-file"
        accept={`.docx,${DOCX}`}
        multiple={false}
        title="Drop a Word document here"
        hint={`or click to choose. One .docx file, up to ${formatSize(LIMITS.maxInputBytes)}`}
        onFiles={(files) => void open(files)}
      />
      {file && fonts.length === 0 && (
        <Alert tone="warning" title="No text found">
          {file.name} has no text to convert. A scanned page is a picture, not text.
        </Alert>
      )}
      {file && fonts.length > 0 && (
        <>
          <fieldset className="grid gap-2" id="kruti-dev-to-unicode-fonts">
            <legend className="mb-2 text-sm font-medium">
              Fonts in {file.name}. Text in the ticked ones is converted.
            </legend>
            {fonts.map((use) => (
              <Checkbox
                key={use.font}
                label={`${use.font} (${use.characters.toLocaleString("en")} ${
                  use.characters === 1 ? "character" : "characters"
                })`}
                checked={chosen.includes(use.font)}
                onChange={(event) => toggle(use.font, event.target.checked)}
              />
            ))}
          </fieldset>
          {!fonts.some((use) => use.kruti) && (
            <Alert tone="info" title="No font here is called Kruti Dev">
              Tick a font only if its text is typed in the Kruti Dev layout. DevLys 010 is one of
              those. Text that already is Unicode needs no conversion.
            </Alert>
          )}
          <Select
            id="kruti-dev-to-unicode-font"
            label="New font for the Hindi text"
            hint="Word shows it when the computer has it, and picks another Hindi font when not."
            value={font}
            onChange={(event) => {
              setResult(null);
              setFont(event.target.value);
            }}
          >
            {FONTS.map((name) => (
              <option key={name}>{name}</option>
            ))}
          </Select>
          <Checkbox
            label="Write digits as ०१२३"
            checked={hindiDigits}
            onChange={(event) => {
              setResult(null);
              setHindiDigits(event.target.checked);
            }}
          />
          <div className="ni-workspace__actions">
            <Button
              variant="primary"
              loading={busy === "convert"}
              disabled={chosen.length === 0}
              onClick={() => void convert()}
            >
              Convert document
            </Button>
          </div>
        </>
      )}
      {busy && <Progress value={progress} label={stage || "Reading the document"} />}
      {error && (
        <p className="text-sm text-danger-text" role="alert">
          {error}
        </p>
      )}
      {result && (
        <>
          <p className="text-sm" id="kruti-dev-to-unicode-summary">
            {result.characters.toLocaleString("en")} characters converted: {result.name},{" "}
            {formatSize(result.bytes.length)}.
          </p>
          {result.sample && (
            <p lang="hi" className="text-lg" id="kruti-dev-to-unicode-sample">
              {result.sample}
            </p>
          )}
          <div className="ni-workspace__actions">
            <Button
              variant="primary"
              onClick={() =>
                saveFile(new Blob([result.bytes], { type: DOCX }), result.name, {
                  type: DOCX,
                  extension: "docx",
                })
              }
            >
              Download Word file
            </Button>
          </div>
        </>
      )}
    </div>
  );
}
