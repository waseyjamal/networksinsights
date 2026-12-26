import { type BackdropChoice, FIRST_CHOICE } from "@networksinsights/tool-sdk/backdrop";
import {
  BackdropFields,
  Button,
  Checkbox,
  createWorkerClient,
  Input,
  Select,
  saveFile,
  Textarea,
  useObjectUrl,
  usePreview,
  WorkerJobError,
} from "@ui";
import { useState } from "react";
import {
  checkSettings,
  type Job,
  type JobResult,
  LANGUAGE_IDS,
  LANGUAGES,
  type LanguageId,
  LIMITS,
  MESSAGES,
  SIZES,
  type SizeId,
} from "./logic";
import { THEME_IDS, THEMES, type ThemeId } from "./themes";

// The workspace of Code to Image Converter: the code and how it looks. worker.ts draws the picture a
// moment after each change; what is shown is the very file that is saved.

const client = createWorkerClient<Job, JobResult>(
  () => new Worker(new URL("./worker.ts", import.meta.url), { type: "module" }),
);
const draw = (job: Job) => client.run(job);

const SAMPLE = `// Counts the words in a text.
export function countWords(text: string): number {
  const words = text.trim().split(/\\s+/);
  return words[0] === "" ? 0 : words.length;
}`;

export default function ToolUi() {
  const [code, setCode] = useState(SAMPLE);
  const [language, setLanguage] = useState<LanguageId | "auto">("auto");
  const [theme, setTheme] = useState<ThemeId>("midnight");
  const [size, setSize] = useState<SizeId>("normal");
  const [numbers, setNumbers] = useState(true);
  const [marked, setMarked] = useState("");
  const [breaks, setBreaks] = useState(false);
  const [wrap, setWrap] = useState("80");
  const [tab, setTab] = useState("2");
  const [backdrop, setBackdrop] = useState<BackdropChoice>({
    ...FIRST_CHOICE,
    dark: true,
    title: "words.ts",
  });
  const [message, setMessage] = useState("");

  const job: Job = {
    code,
    language,
    theme,
    size,
    numbers,
    marked,
    wrap: breaks ? Number(wrap || Number.NaN) : null,
    tab: Number(tab),
    backdrop,
  };
  const problems = checkSettings(job);
  const usable = Object.keys(problems).length === 0;
  const preview = usePreview(draw, usable ? job : null, [JSON.stringify(job)]);
  const made = usable ? preview.result : null;
  const url = useObjectUrl(made?.picture);
  const failed =
    preview.error === null
      ? ""
      : preview.error instanceof WorkerJobError && preview.error.expected
        ? preview.error.message
        : MESSAGES.failed;

  const chooseTheme = (next: ThemeId) => {
    setTheme(next);
    setBackdrop({ ...backdrop, dark: THEMES[next].dark });
  };
  const copy = async (picture: Blob) => {
    try {
      await navigator.clipboard.write([new ClipboardItem({ "image/png": picture })]);
      setMessage("Picture copied. Paste it where you need it.");
    } catch {
      setMessage("This browser did not allow copying a picture. Save it instead.");
    }
  };

  return (
    <>
      <Textarea
        id="code-text"
        label="Your code"
        rows={8}
        spellCheck={false}
        autoCapitalize="off"
        autoComplete="off"
        className="font-mono"
        value={code}
        error={problems.code}
        onChange={(event) => {
          setCode(event.target.value);
          setMessage("");
        }}
      />
      <div className="grid min-h-44 place-items-center sm:min-h-132 rounded-xl border border-border p-2">
        {url && made && (
          <img
            src={url}
            width={made.width}
            height={made.height}
            alt={`Your code in the colours of ${THEMES[theme].label}`}
            className="h-auto max-h-128 w-auto max-w-full"
          />
        )}
      </div>
      <div className="ni-workspace__actions">
        <Button
          variant="primary"
          disabled={!made}
          onClick={() => made && saveFile(made.picture, "code.png", { type: "image/png" })}
        >
          Save PNG
        </Button>
        <Button disabled={!made} onClick={() => made && void copy(made.picture)}>
          Copy picture
        </Button>
      </div>
      {failed && (
        <p className="text-sm text-danger-text" role="alert">
          {failed}
        </p>
      )}
      <p className="text-sm" role="status" id="code-status">
        {message ||
          (made
            ? `${LANGUAGES[made.language]}, ${made.width} × ${made.height} pixels${
                made.reduced ? ", drawn smaller so that every browser can save it" : ""
              }`
            : "The picture appears below.")}
      </p>
      <div className="grid items-start gap-4 sm:grid-cols-3">
        <Select
          id="code-language"
          label="Language"
          value={language}
          onChange={(event) => setLanguage(event.target.value as LanguageId | "auto")}
        >
          <option value="auto">Find it for me</option>
          {LANGUAGE_IDS.map((id) => (
            <option key={id} value={id}>
              {LANGUAGES[id]}
            </option>
          ))}
        </Select>
        <Select
          id="code-theme"
          label="Colours"
          value={theme}
          onChange={(event) => chooseTheme(event.target.value as ThemeId)}
        >
          {THEME_IDS.map((id) => (
            <option key={id} value={id}>
              {THEMES[id].label} ({THEMES[id].dark ? "dark" : "light"})
            </option>
          ))}
        </Select>
        <Select
          id="code-size"
          label="Letters"
          value={size}
          onChange={(event) => setSize(event.target.value as SizeId)}
        >
          {(Object.keys(SIZES) as SizeId[]).map((id) => (
            <option key={id} value={id}>
              {SIZES[id]}
            </option>
          ))}
        </Select>
        <Input
          id="code-marked"
          label="Lines to mark"
          hint="Such as 2, 4-6"
          value={marked}
          error={problems.marked}
          onChange={(event) => setMarked(event.target.value)}
        />
        <Select
          id="code-tab"
          label="A tab is"
          value={tab}
          onChange={(event) => setTab(event.target.value)}
        >
          <option value="2">2 spaces</option>
          <option value="4">4 spaces</option>
          <option value="8">8 spaces</option>
        </Select>
        {breaks && (
          <Input
            id="code-wrap"
            label="Letters in a line"
            type="number"
            inputMode="numeric"
            min={LIMITS.minWrap}
            max={LIMITS.maxWrap}
            value={wrap}
            error={problems.wrap}
            onChange={(event) => setWrap(event.target.value)}
          />
        )}
      </div>
      <div className="flex flex-wrap gap-x-6 gap-y-3">
        <Checkbox
          label="Line numbers"
          checked={numbers}
          onChange={(event) => setNumbers(event.target.checked)}
        />
        <Checkbox
          label="Break long lines"
          checked={breaks}
          onChange={(event) => setBreaks(event.target.checked)}
        />
      </div>
      <BackdropFields id="code-frame" value={backdrop} onChange={setBackdrop} />
    </>
  );
}
