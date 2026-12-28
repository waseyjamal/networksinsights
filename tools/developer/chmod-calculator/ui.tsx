import { Alert, Button, Checkbox, DataTable, Input } from "@ui";
import { useMemo, useState } from "react";
import {
  bit,
  CLASSES,
  describe,
  PERMS,
  PRESETS,
  parseMode,
  SPECIALS,
  toClauses,
  toOctal,
  toSymbolic,
  warnings,
} from "./logic";

// The workspace of Chmod Calculator: tick boxes for each class and the special bits, a box that
// reads 755, rwxr-xr-x or chmod's symbolic clauses, and the mode in every form with the chmod
// command. A symbolic change such as u+x applies to the mode the boxes held before it, as chmod
// changes a file's current mode. Nothing leaves the page; Copy writes only to the clipboard.

const START = 0o644;

export default function ToolUi() {
  const [text, setText] = useState(toOctal(START));
  const [base, setBase] = useState(START);
  const [message, setMessage] = useState("");
  const parsed = useMemo(() => parseMode(text, base), [text, base]);
  const mode = parsed.ok ? parsed.mode : base;

  const choose = (next: number) => {
    setBase(next);
    setText(toOctal(next));
    setMessage("");
  };

  const type = (value: string) => {
    setText(value);
    setMessage("");
    const next = parseMode(value, base);
    if (next.ok && !next.relative) setBase(next.mode);
  };

  const copy = async (label: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setMessage(`${label} copied to the clipboard.`);
    } catch {
      setMessage("Your browser did not allow copying. Select the command and copy it.");
    }
  };

  const octalCommand = `chmod ${toOctal(mode)} file`;
  const symbolicCommand = `chmod ${toClauses(mode)} file`;

  return (
    <>
      <Input
        id="chmod-calculator-mode"
        label="Mode"
        hint="Type 755, rwxr-xr-x, -rwxr-xr-x from ls -l, or a chmod change such as u+x or go-w"
        value={text}
        autoCapitalize="none"
        spellCheck={false}
        autoComplete="off"
        error={parsed.ok ? undefined : parsed.error}
        onChange={(event) => type(event.target.value)}
      />
      {parsed.ok && parsed.relative && (
        <p className="text-sm text-fg-muted" id="chmod-calculator-base">
          Applied to {toOctal(base)} ({toSymbolic(base)}), the mode before this change.
        </p>
      )}
      {parsed.ok && parsed.note && (
        <p className="text-sm text-fg-muted" id="chmod-calculator-note">
          {parsed.note}
        </p>
      )}
      <fieldset className="flex flex-wrap gap-2">
        <legend className="sr-only">Common modes</legend>
        {PRESETS.map((preset) => (
          <Button
            key={preset.mode}
            size="sm"
            variant="secondary"
            aria-pressed={mode === preset.mode}
            title={preset.use}
            onClick={() => choose(preset.mode)}
          >
            {toOctal(preset.mode)}
            <span className="sr-only">, {preset.use}</span>
          </Button>
        ))}
      </fieldset>
      <div className="grid gap-4 sm:grid-cols-4">
        {CLASSES.map((entry) => (
          <fieldset className="grid gap-2" key={entry.who}>
            <legend className="text-sm font-semibold">
              {entry.name} ({entry.who})
            </legend>
            {PERMS.map((perm) => {
              const value = bit(entry.who, perm.perm);
              return (
                <Checkbox
                  key={perm.perm}
                  id={`chmod-calculator-${entry.who}${perm.perm}`}
                  label={perm.name}
                  checked={(mode & value) !== 0}
                  onChange={() => choose(mode ^ value)}
                />
              );
            })}
          </fieldset>
        ))}
        <fieldset className="grid gap-2">
          <legend className="text-sm font-semibold">Special</legend>
          {SPECIALS.map((special) => (
            <Checkbox
              key={special.bit}
              id={`chmod-calculator-${special.name.toLowerCase()}`}
              label={special.name}
              checked={(mode & special.bit) !== 0}
              onChange={() => choose(mode ^ special.bit)}
            />
          ))}
        </fieldset>
      </div>
      <DataTable
        id="chmod-calculator-result"
        phone="wrap"
        label="Mode in every form"
        columns={["Form", "Value"]}
        rows={[
          ["Octal", toOctal(mode)],
          ["Symbolic", toSymbolic(mode)],
          ["ls -l (file)", `-${toSymbolic(mode)}`],
          ["chmod command", octalCommand],
          ["chmod symbolic command", symbolicCommand],
        ]}
      />
      <div className="ni-workspace__actions">
        <Button variant="primary" onClick={() => copy("The command", octalCommand)}>
          Copy command
        </Button>
        <Button variant="secondary" onClick={() => copy("The symbolic command", symbolicCommand)}>
          Copy symbolic command
        </Button>
      </div>
      <p className="text-sm text-fg-muted" aria-live="polite" id="chmod-calculator-message">
        {message}
      </p>
      <ul className="grid gap-1 text-sm" id="chmod-calculator-words">
        {describe(mode).map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
      {warnings(mode).map((warning) => (
        <Alert tone="warning" key={warning}>
          {warning}
        </Alert>
      ))}
    </>
  );
}
