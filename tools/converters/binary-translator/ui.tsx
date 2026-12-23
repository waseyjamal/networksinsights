import { Alert, Button, Checkbox, DataTable, Select, saveFile, Textarea } from "@ui";
import { useDeferredValue, useMemo, useState } from "react";
import {
  BASES,
  type Base,
  byteText,
  charLabel,
  codePointLabel,
  decode,
  encode,
  MAX_ROWS,
  type Separator,
  type Style,
} from "./logic";

// The workspace of Binary Translator: one box in, one box out, translated while typing, and a table
// of the characters with their bytes. Nothing is stored or sent.

const BASE_NAMES: Readonly<Record<Base, string>> = {
  binary: "Binary",
  hexadecimal: "Hexadecimal",
  octal: "Octal",
  decimal: "Decimal",
};
const number = new Intl.NumberFormat("en-US");
const plural = (n: number, word: string) => `${number.format(n)} ${word}${n === 1 ? "" : "s"}`;

export default function ToolUi() {
  const [direction, setDirection] = useState<"encode" | "decode">("encode");
  const [input, setInput] = useState("Hello");
  const [style, setStyle] = useState<Style>({ base: "binary", separator: "space", prefix: false });
  const [message, setMessage] = useState("");

  const job = useDeferredValue(
    useMemo(() => ({ direction, input, style }), [direction, input, style]),
  );
  const result = useMemo(() => {
    if (job.direction === "encode") {
      const done = encode(job.input, job.style);
      return done.ok ? { ...done, output: done.code } : done;
    }
    const done = decode(job.input, job.style.base);
    return done.ok ? { ...done, output: done.text, replaced: 0 } : done;
  }, [job]);
  const output = result.ok ? result.output : "";
  const baseName = BASE_NAMES[style.base];
  const encoding = direction === "encode";
  // The table always separates bytes with a space, whatever the result uses.
  const cells: Style = { base: job.style.base, separator: "space", prefix: false };

  const change = (part: Partial<Style>) => {
    setStyle((now) => ({ ...now, ...part }));
    setMessage("");
  };
  const turnAround = () => {
    setDirection(encoding ? "decode" : "encode");
    if (result.ok) setInput(output);
    setMessage("");
  };
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(output);
      setMessage("Copied.");
    } catch {
      setMessage("Your browser did not allow copying. Select the result and copy it instead.");
    }
  };

  return (
    <>
      <div className="grid items-start gap-3 sm:grid-cols-2">
        <Select
          id="binary-direction"
          label="Translate"
          value={direction}
          onChange={(event) => {
            setDirection(event.target.value === "decode" ? "decode" : "encode");
            setMessage("");
          }}
        >
          <option value="encode">Text to code</option>
          <option value="decode">Code to text</option>
        </Select>
        <Select
          id="binary-base"
          label="Code"
          value={style.base}
          onChange={(event) => change({ base: event.target.value as Base })}
        >
          {BASES.map((base) => (
            <option key={base} value={base}>
              {BASE_NAMES[base]}
            </option>
          ))}
        </Select>
        {encoding && (
          <Select
            id="binary-separator"
            label="Between bytes"
            value={style.separator}
            onChange={(event) => change({ separator: event.target.value as Separator })}
          >
            <option value="space">A space</option>
            <option value="comma">A comma</option>
            <option value="line">A new line</option>
            <option value="none">Nothing</option>
          </Select>
        )}
      </div>
      {encoding && style.base !== "decimal" && (
        <Checkbox
          id="binary-prefix"
          label="Write a prefix before each byte (0b, 0x or 0o)"
          checked={style.prefix}
          onChange={(event) => change({ prefix: event.target.checked })}
        />
      )}
      <Textarea
        id="binary-input"
        label={encoding ? "Text" : baseName}
        rows={5}
        spellCheck={false}
        value={input}
        error={result.ok ? undefined : result.error}
        onChange={(event) => {
          setInput(event.target.value);
          setMessage("");
        }}
      />
      <Textarea
        id="binary-output"
        label={encoding ? baseName : "Text"}
        rows={5}
        readOnly
        spellCheck={false}
        value={output}
      />
      <p id="binary-counts" className="text-sm text-fg-muted" aria-live="polite">
        {result.ok
          ? `${plural(result.chars.length, "character")}, ${plural(result.byteCount, "byte")}.`
          : ""}
      </p>
      {result.ok && result.replaced > 0 && (
        <Alert tone="warning">
          The text holds {plural(result.replaced, "broken character")}, written as U+FFFD.
        </Alert>
      )}
      <div className="ni-workspace__actions">
        <Button variant="secondary" disabled={!result.ok || output === ""} onClick={copy}>
          Copy result
        </Button>
        <Button
          variant="secondary"
          disabled={!result.ok || output === ""}
          onClick={() => saveFile(output, encoding ? `${style.base}.txt` : "text.txt")}
        >
          Save as TXT
        </Button>
        <Button variant="ghost" onClick={turnAround}>
          Translate the result back
        </Button>
        <Button
          variant="ghost"
          onClick={() => {
            setInput("");
            setMessage("");
          }}
        >
          Clear
        </Button>
      </div>
      <p className="text-sm text-fg-muted" aria-live="polite">
        {message}
      </p>
      {result.ok && result.chars.length > 0 && (
        <section aria-labelledby="binary-table-title" className="grid gap-2">
          <h3 id="binary-table-title" className="text-sm font-medium">
            Character by character
          </h3>
          {result.chars.length > MAX_ROWS && (
            <p className="text-sm text-fg-muted">
              The first {MAX_ROWS} of {number.format(result.chars.length)} characters.
            </p>
          )}
          <DataTable
            id="binary-table"
            label="Each character with its code point and bytes"
            columns={["Character", "Code point", `Bytes, ${job.style.base}`]}
            align={["start", "start", "start"]}
            rows={result.chars
              .slice(0, MAX_ROWS)
              .map(({ codePoint, bytes }) => [
                charLabel(codePoint),
                codePointLabel(codePoint),
                bytes.map((byte) => byteText(byte, cells)).join(" "),
              ])}
          />
        </section>
      )}
    </>
  );
}
