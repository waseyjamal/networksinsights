import {
  Alert,
  Button,
  Checkbox,
  Input,
  openDeviceStore,
  Select,
  Switch,
  saveFile,
  Textarea,
} from "@ui";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  addNote,
  countText,
  deleteNote,
  editActive,
  emptyState,
  type FindOptions,
  fileNameOf,
  findNext,
  loadState,
  MAX_TOTAL_CHARACTERS,
  type NotepadState,
  replaceAll,
  savedAgo,
  saveState,
  titleOf,
} from "./logic";

// The workspace of Online Notepad: the note list with New and Delete, the editor with its counts,
// find and replace, .txt files, and Delete all notes. The notes are kept in this browser only,
// under the tool's own key, through openDeviceStore (ADR 0086). Nothing is kept until the visitor
// types, nothing is ever sent anywhere, and a change made in another tab is picked up here.

/** How long typing pauses before the notes are kept. */
const SAVE_AFTER_MS = 400;
const EDITOR_ID = "online-notepad-text";
/** Largest .txt file the notepad opens, in bytes. */
const MAX_FILE_BYTES = 4 * 1024 * 1024;

type Status =
  | { kind: "idle" }
  | { kind: "saved"; at: number }
  | { kind: "refused" }
  | { kind: "deleted" };

/** The editor. The design-system Textarea takes no ref, so the element is found by its id. */
const editorElement = () => {
  const element = document.getElementById(EDITOR_ID);
  return element instanceof HTMLTextAreaElement ? element : null;
};

export default function ToolUi() {
  const store = useMemo(() => openDeviceStore("online-notepad"), []);
  const [state, setState] = useState<NotepadState>(() => emptyState(0));
  const [loaded, setLoaded] = useState(false);
  const [problem, setProblem] = useState("");
  const [notice, setNotice] = useState("");
  const [status, setStatus] = useState<Status>({ kind: "idle" });
  const [confirm, setConfirm] = useState<"note" | "all" | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [find, setFind] = useState("");
  const [replacement, setReplacement] = useState("");
  const [options, setOptions] = useState<FindOptions>({ matchCase: false, wholeWord: false });
  const [findMessage, setFindMessage] = useState("");
  const fileInput = useRef<HTMLInputElement>(null);
  const pending = useRef<NotepadState | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  // Read what this browser kept, after hydration: the static page never holds anyone's notes.
  useEffect(() => {
    const result = loadState(store.read(), Date.now());
    setState(result.state);
    if (!result.ok) setProblem(result.problem);
    else if (!result.fresh)
      setStatus({ kind: "saved", at: result.state.notes[0]?.updated ?? Date.now() });
    setLoaded(true);
  }, [store]);

  const flush = useCallback(() => {
    clearTimeout(timer.current);
    const next = pending.current;
    if (!next) return;
    pending.current = null;
    setStatus(
      store.write(saveState(next)) ? { kind: "saved", at: Date.now() } : { kind: "refused" },
    );
  }, [store]);

  /** Applies a change the visitor made and keeps it shortly after. */
  const change = useCallback(
    (next: NotepadState) => {
      setState(next);
      setProblem("");
      pending.current = next;
      clearTimeout(timer.current);
      timer.current = setTimeout(flush, SAVE_AFTER_MS);
    },
    [flush],
  );

  // Keep the last words when the tab is hidden or closed, and pick up other tabs' changes.
  useEffect(() => {
    const hide = () => flush();
    window.addEventListener("pagehide", hide);
    document.addEventListener("visibilitychange", hide);
    const stop = store.watch((value) => {
      if (value === null) {
        setState(emptyState(Date.now()));
        setNotice("The notes were deleted in another tab.");
        return;
      }
      const result = loadState(value, Date.now());
      if (result.ok) {
        setState(result.state);
        setNotice("The notes were changed in another tab, so this tab now shows that version.");
      }
    });
    return () => {
      window.removeEventListener("pagehide", hide);
      document.removeEventListener("visibilitychange", hide);
      stop();
      flush();
    };
  }, [flush, store]);

  // "Saved 2 minutes ago" stays true as time passes.
  useEffect(() => {
    const tick = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(tick);
  }, []);

  const active = state.notes.find((note) => note.id === state.activeId) ?? state.notes[0];
  const text = active?.text ?? "";
  const counts = useMemo(() => countText(text), [text]);

  const edit = (value: string) => {
    const next = editActive(state, value, Date.now());
    if (typeof next === "string") setNotice(next);
    else change(next);
  };

  const add = (initial = "") => {
    const next = addNote(state, Date.now(), initial);
    if (typeof next === "string") {
      setNotice(next);
      return false;
    }
    change(next);
    setNotice("");
    editorElement()?.focus();
    return true;
  };

  const select = (start: number, end: number) => {
    const area = editorElement();
    if (!area) return;
    area.focus();
    area.setSelectionRange(start, end);
  };

  const findNextMatch = () => {
    const from = editorElement()?.selectionEnd ?? 0;
    const match = findNext(text, find, options, from);
    if (!match) {
      setFindMessage(find === "" ? "Type what to find." : `“${find}” is not in this note.`);
      return;
    }
    setFindMessage("");
    select(match[0], match[1]);
  };

  const replaceEvery = () => {
    const result = replaceAll(text, find, replacement, options);
    if (result.count === 0) {
      setFindMessage(find === "" ? "Type what to find." : `“${find}” is not in this note.`);
      return;
    }
    edit(result.text);
    setFindMessage(`Replaced ${result.count} ${result.count === 1 ? "match" : "matches"}.`);
  };

  const openFile = async (file: File) => {
    if (file.size > MAX_FILE_BYTES) {
      setNotice("That file is larger than 4 MB, which is more than the notepad can keep.");
      return;
    }
    const content = await file.text();
    if (add(content)) setNotice(`Opened ${file.name} as a new note.`);
  };

  const statusText =
    status.kind === "saved"
      ? `Saved on this device ${savedAgo(status.at, Math.max(now, status.at))}.`
      : status.kind === "refused"
        ? "Not saved: this browser refused to keep the notes (storage is off, full or private). Save the note as a .txt file to keep it."
        : status.kind === "deleted"
          ? "Every note was deleted from this device."
          : "Notes are kept on this device only once you type.";

  return (
    <>
      <div className="flex flex-wrap items-end gap-2">
        <div className="min-w-48 flex-1">
          <Select
            id="online-notepad-note"
            label="Note"
            value={String(state.activeId)}
            disabled={!loaded}
            onChange={(event) => {
              flush();
              setConfirm(null);
              change({ ...state, activeId: Number(event.target.value) });
            }}
          >
            {state.notes.map((note) => (
              <option key={note.id} value={note.id}>
                {titleOf(note)}
              </option>
            ))}
          </Select>
        </div>
        <Button variant="secondary" size="sm" disabled={!loaded} onClick={() => add()}>
          New note
        </Button>
        <Button
          variant={confirm === "note" ? "danger" : "ghost"}
          size="sm"
          disabled={!loaded}
          onClick={() => {
            if (confirm !== "note") {
              setConfirm("note");
              return;
            }
            setConfirm(null);
            change(deleteNote(state, state.activeId, Date.now()));
          }}
        >
          {confirm === "note" ? "Press again to delete this note" : "Delete note"}
        </Button>
      </div>

      {problem !== "" && <Alert tone="warning">{problem}</Alert>}
      {notice !== "" && (
        <Alert tone="info">
          <span id="online-notepad-notice">{notice}</span>
        </Alert>
      )}

      <Textarea
        id={EDITOR_ID}
        label={active ? titleOf(active) : "Note"}
        className={state.monospace ? "font-mono" : undefined}
        rows={16}
        spellCheck
        disabled={!loaded}
        placeholder="Start typing. Your note is kept in this browser."
        value={text}
        onChange={(event) => edit(event.target.value)}
      />
      <p id="online-notepad-counts" className="text-sm text-fg-muted">
        {counts.words.toLocaleString("en-US")} {counts.words === 1 ? "word" : "words"},{" "}
        {counts.characters.toLocaleString("en-US")}{" "}
        {counts.characters === 1 ? "character" : "characters"},{" "}
        {counts.lines.toLocaleString("en-US")} {counts.lines === 1 ? "line" : "lines"}
      </p>
      <p
        id="online-notepad-status"
        className="text-sm"
        aria-live="polite"
        data-status={status.kind}
      >
        {statusText}
      </p>

      <div className="ni-workspace__actions">
        <Switch
          label="Monospace font"
          checked={state.monospace}
          disabled={!loaded}
          onChange={(event) => change({ ...state, monospace: event.target.checked })}
        />
      </div>

      <details>
        <summary className="cursor-pointer text-sm font-medium">Find and replace</summary>
        <div className="grid gap-4 pt-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <Input
              id="online-notepad-find"
              label="Find"
              value={find}
              onChange={(event) => {
                setFind(event.target.value);
                setFindMessage("");
              }}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  findNextMatch();
                }
              }}
            />
            <Input
              id="online-notepad-replace"
              label="Replace with"
              value={replacement}
              onChange={(event) => setReplacement(event.target.value)}
            />
          </div>
          <div className="flex flex-wrap gap-4">
            <Checkbox
              label="Match case"
              checked={options.matchCase}
              onChange={(event) => setOptions({ ...options, matchCase: event.target.checked })}
            />
            <Checkbox
              label="Whole words only"
              checked={options.wholeWord}
              onChange={(event) => setOptions({ ...options, wholeWord: event.target.checked })}
            />
          </div>
          <div className="ni-workspace__actions">
            <Button variant="secondary" size="sm" onClick={findNextMatch}>
              Find next
            </Button>
            <Button variant="secondary" size="sm" onClick={replaceEvery}>
              Replace all
            </Button>
          </div>
          <p id="online-notepad-find-result" className="text-sm text-fg-muted" aria-live="polite">
            {findMessage}
          </p>
        </div>
      </details>

      <div className="ni-workspace__actions">
        <Button
          variant="secondary"
          size="sm"
          disabled={!loaded || text === ""}
          onClick={() =>
            active &&
            saveFile(text, fileNameOf(active), {
              type: "text/plain;charset=utf-8",
              extension: "txt",
            })
          }
        >
          Save as .txt
        </Button>
        <Button
          variant="secondary"
          size="sm"
          disabled={!loaded}
          onClick={() => fileInput.current?.click()}
        >
          Open a .txt file
        </Button>
        <input
          ref={fileInput}
          id="online-notepad-file"
          type="file"
          accept=".txt,text/plain"
          className="sr-only"
          tabIndex={-1}
          aria-label="Open a .txt file"
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (file) void openFile(file);
          }}
        />
        <Button
          variant={confirm === "all" ? "danger" : "ghost"}
          size="sm"
          disabled={!loaded}
          onClick={() => {
            if (confirm !== "all") {
              setConfirm("all");
              return;
            }
            setConfirm(null);
            clearTimeout(timer.current);
            pending.current = null;
            const cleared = store.clear();
            setState(emptyState(Date.now()));
            setStatus(cleared ? { kind: "deleted" } : { kind: "refused" });
          }}
        >
          {confirm === "all" ? "Press again to delete every note" : "Delete all notes"}
        </Button>
      </div>
      <p className="text-sm text-fg-muted">
        Up to {MAX_TOTAL_CHARACTERS.toLocaleString("en-US")} characters across all notes.
      </p>
    </>
  );
}
