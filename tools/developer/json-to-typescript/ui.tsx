import { Button, Checkbox, Input, Select, saveFile, Textarea } from "@ui";
import { useMemo, useState } from "react";
import { convert, STYLES, type Style } from "./logic";

// The workspace of JSON to TypeScript: a JSON sample in, TypeScript out as it is typed, with the
// root type's name, interfaces or type aliases, and `export` as choices. Nothing leaves the page:
// Copy writes only to the visitor's clipboard and Download saves a .ts file.

const SAMPLE = `{
  "id": 42,
  "name": "Ada Lovelace",
  "email": "ada@example.org",
  "tags": ["admin", "editor"],
  "address": { "city": "London", "postcode": "W1" },
  "orders": [
    { "id": 1, "total": 19.99, "paid": true },
    { "id": 2, "total": 5, "paid": false, "coupon": "WELCOME" }
  ]
}`;

const STYLE_LABELS: Readonly<Record<Style, string>> = {
  interface: "interface",
  type: "type alias",
};

export default function ToolUi() {
  const [text, setText] = useState(SAMPLE);
  const [rootName, setRootName] = useState("Root");
  const [style, setStyle] = useState<Style>("interface");
  const [exported, setExported] = useState(true);
  const [message, setMessage] = useState("");
  const result = useMemo(
    () => convert(text, { style, exported, rootName }),
    [text, style, exported, rootName],
  );

  const copy = async () => {
    if (!result.ok) return;
    try {
      await navigator.clipboard.writeText(result.code);
      setMessage("Copied to the clipboard.");
    } catch {
      setMessage("Your browser did not allow copying. Select the code and copy it.");
    }
  };

  return (
    <>
      <Textarea
        id="json-to-typescript-input"
        label="JSON sample"
        rows={12}
        className="font-mono"
        autoCapitalize="none"
        spellCheck={false}
        value={text}
        error={result.ok ? undefined : result.error}
        onChange={(event) => {
          setText(event.target.value);
          setMessage("");
        }}
      />
      <div className="grid items-start gap-4 sm:grid-cols-3">
        <Input
          id="json-to-typescript-root"
          label="Root type name"
          value={rootName}
          spellCheck={false}
          autoComplete="off"
          onChange={(event) => setRootName(event.target.value)}
        />
        <Select
          id="json-to-typescript-style"
          label="Write each object as"
          value={style}
          onChange={(event) => setStyle(event.target.value as Style)}
        >
          {STYLES.map((entry) => (
            <option key={entry} value={entry}>
              {STYLE_LABELS[entry]}
            </option>
          ))}
        </Select>
        <div className="sm:pt-7">
          <Checkbox
            id="json-to-typescript-export"
            label="Add export"
            checked={exported}
            onChange={(event) => setExported(event.target.checked)}
          />
        </div>
      </div>
      {result.ok && (
        <>
          <Textarea
            id="json-to-typescript-output"
            label="TypeScript"
            rows={14}
            className="font-mono"
            spellCheck={false}
            readOnly
            value={result.code}
          />
          <p className="text-sm text-fg-muted" id="json-to-typescript-result">
            {result.types === 1 ? "1 type" : `${result.types} types`},{" "}
            {result.optional === 1 ? "1 optional key" : `${result.optional} optional keys`}
          </p>
          <div className="ni-workspace__actions">
            <Button variant="primary" onClick={copy}>
              Copy
            </Button>
            <Button
              variant="secondary"
              onClick={() => saveFile(result.code, "types.ts", { type: "text/plain" })}
            >
              Download .ts
            </Button>
          </div>
        </>
      )}
      <p className="text-sm text-fg-muted" aria-live="polite" id="json-to-typescript-message">
        {message}
      </p>
    </>
  );
}
