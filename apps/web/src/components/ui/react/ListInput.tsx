import {
  checkListFile,
  columnNames,
  type ListSheet,
  looksLikeHeadings,
} from "@networksinsights/tool-sdk/lists";
import { useMemo, useRef, useState } from "react";
import { WorkerJobError } from "../../../lib/runtime/worker-client";
import { cx } from "../attrs";
import { Button } from "./Button";
import { Checkbox } from "./Checkbox";
import { Dropzone } from "./Dropzone";
import { Select } from "./Select";
import { Textarea } from "./Textarea";

// A list from the visitor: pasted, or read from an Excel or CSV file (ADR 0092). `useListInput`
// keeps the state and gives the rows; the tool's worker opens the file. The first row is taken for
// the names of the columns when it looks like them, and the visitor can say otherwise.

export interface ListInputState {
  text: string;
  /** The file in use, which takes the place of the pasted text. */
  file: { name: string; sheets: ListSheet[] } | null;
  /** The name of the file being read. */
  reading: string;
  error: string;
  sheet: number;
  headings: boolean;
  /** Whether the list has columns to name; pasted addresses, for one, do not. */
  columns: boolean;
  /** How many rows the list has, without its headings. */
  count: number;
  onText: (text: string) => void;
  onFile: (file: File) => void;
  onRemove: () => void;
  onSheet: (sheet: number) => void;
  onHeadings: (headings: boolean) => void;
}

export interface ListInputProps {
  /** The id of the text box; the other controls add to it: -file, -sheet, -headings, -source. */
  id: string;
  label: string;
  hint?: string | undefined;
  placeholder?: string | undefined;
  rows?: number | undefined;
  fileTitle?: string | undefined;
  /** From `useListInput`. */
  state?: ListInputState | undefined;
  className?: string | undefined;
}

export function ListInput({
  id,
  label,
  hint,
  placeholder,
  rows = 6,
  fileTitle = "Or choose an Excel or CSV file",
  state,
  className,
}: ListInputProps) {
  const file = state?.file;
  return (
    <div className={cx("grid gap-4", className)}>
      {!file && (
        <Textarea
          id={id}
          label={label}
          hint={hint}
          placeholder={placeholder}
          rows={rows}
          value={state?.text}
          onChange={(event) => state?.onText(event.target.value)}
        />
      )}
      <Dropzone
        id={`${id}-file`}
        accept=".xlsx,.xlsm,.csv,.tsv,.txt"
        multiple={false}
        title={file ? "Choose another file" : fileTitle}
        hint=".xlsx, .xlsm, .csv or .txt, up to 25 MB"
        onFiles={(files) => files[0] && state?.onFile(files[0])}
      />
      {state?.reading && (
        <p className="text-sm text-fg-muted" role="status">
          Reading {state.reading}…
        </p>
      )}
      {state?.error && (
        <p className="text-sm text-danger-text" role="alert">
          {state.error}
        </p>
      )}
      {file && state && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm text-fg-muted" id={`${id}-source`}>
            <span className="font-semibold break-all">{file.name}</span>
            {`: ${state.count.toLocaleString("en")} ${state.count === 1 ? "row" : "rows"}`}
          </p>
          <Button size="sm" variant="ghost" onClick={state.onRemove}>
            Remove file
          </Button>
        </div>
      )}
      {file && state && file.sheets.length > 1 && (
        <Select
          id={`${id}-sheet`}
          label="Sheet"
          value={String(state.sheet)}
          onChange={(event) => state.onSheet(Number(event.target.value))}
        >
          {file.sheets.map((sheet, index) => (
            <option key={sheet.name} value={index}>
              {sheet.name}
            </option>
          ))}
        </Select>
      )}
      {state?.columns && (state.count > 1 || state.headings) && (
        <Checkbox
          id={`${id}-headings`}
          label="The first row holds the names of the columns"
          checked={state.headings}
          onChange={(event) => state.onHeadings(event.target.checked)}
        />
      )}
    </div>
  );
}

export interface ListInputOptions {
  /** Opens a file in the tool's worker. */
  open: (file: File) => Promise<ListSheet[]>;
  /** Pasted text as rows. */
  parse: (text: string) => string[][];
  /** Whether pasted text has columns that a first row could name. Left out, it always does. */
  hasColumns?: (text: string) => boolean;
  /** Whether a cell is the name of a column this tool knows, besides the usual ones. */
  isHeading?: (cell: string) => boolean;
}

const READ_FAILED = "This file could not be read. Try another one.";

/** The state of a ListInput, and the list in it: its rows without the headings, and its columns. */
export function useListInput({ open, parse, hasColumns, isHeading }: ListInputOptions): {
  rows: string[][];
  names: string[];
  state: ListInputState;
} {
  const [text, setText] = useState("");
  const [file, setFile] = useState<ListInputState["file"]>(null);
  const [reading, setReading] = useState("");
  const [error, setError] = useState("");
  const [sheet, setSheet] = useState(0);
  const [chosen, setChosen] = useState<boolean | null>(null);
  const latest = useRef(0);

  // biome-ignore lint/correctness/useExhaustiveDependencies: `parse` is one function for the life of a tool
  const all = useMemo(
    () => (file ? (file.sheets[sheet]?.rows ?? []) : parse(text)),
    [file, sheet, text],
  );
  const columns = file !== null || (hasColumns?.(text) ?? true);
  const headings = columns && (chosen ?? looksLikeHeadings(all, isHeading));
  const rows = useMemo(() => (headings ? all.slice(1) : all), [all, headings]);
  const names = useMemo(() => columnNames(all, headings), [all, headings]);

  const onFile = async (picked: File) => {
    const id = ++latest.current;
    const problem = checkListFile(picked);
    if (problem) {
      setError(`${picked.name}: ${problem}`);
      return;
    }
    setError("");
    setReading(picked.name);
    try {
      const sheets = await open(picked);
      // A file chosen since then has the place now.
      if (latest.current !== id) return;
      setFile({ name: picked.name, sheets });
      setSheet(0);
      setChosen(null);
    } catch (caught) {
      if (latest.current !== id) return;
      const words =
        caught instanceof WorkerJobError && caught.expected ? caught.message : READ_FAILED;
      setError(`${picked.name}: ${words}`);
    }
    setReading("");
  };

  return {
    rows,
    names,
    state: {
      text,
      file,
      reading,
      error,
      sheet,
      headings,
      columns,
      count: rows.length,
      onText: (value) => {
        setText(value);
        setChosen(null);
      },
      onFile: (picked) => void onFile(picked),
      onRemove: () => {
        latest.current++;
        setFile(null);
        setSheet(0);
        setChosen(null);
        setError("");
        setReading("");
      },
      onSheet: (value) => {
        setSheet(value);
        setChosen(null);
      },
      onHeadings: setChosen,
    },
  };
}
