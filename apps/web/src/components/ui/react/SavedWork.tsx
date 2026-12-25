import {
  type History,
  MAX_WORK_BYTES,
  packWork,
  redo,
  startHistory,
  stepHistory,
  undo,
  unpackWork,
  WORK_MESSAGES,
} from "@networksinsights/tool-sdk/saved-work";
import { useCallback, useEffect, useRef, useState } from "react";
import type { DeviceStore } from "../../../lib/runtime/device-store";
import { saveFile } from "../../../lib/runtime/save-file";
import { Alert } from "./Alert";
import { Button } from "./Button";

// Work the visitor comes back to (ADR 0096): `useSavedWork` keeps it in this browser through the
// tool's own store (ADR 0086), with Undo and Redo, and SavedWorkBar offers those, a file to carry it
// to another device, and deleting it. Nothing is kept until the visitor changes something.

/** How long the visitor rests before the work is kept. */
const KEEP_AFTER_MS = 400;

export type WorkStatus = "loading" | "new" | "kept" | "refused" | "deleted";

export interface SavedWorkState {
  status: WorkStatus;
  /** What happened, such as a file that could not be opened. */
  notice: { tone: "info" | "warning"; text: string } | null;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  onOpen: (file: File) => void;
  onSave: () => void;
  onDelete: () => void;
}

export interface SavedWorkOptions<T> {
  /** The tool's own store: `openDeviceStore("<tool-id>")`, made once. */
  store: DeviceStore;
  /** The tool's id. */
  tool: string;
  version: number;
  empty: () => T;
  /** Reads what is in a file or in the store; throws `BadWork` when it is not right. */
  read: (data: unknown, version: number) => T;
  /** The name of the saved file, without its ending. */
  fileName: (work: T) => string;
}

export interface SavedWork<T> {
  work: T;
  /**
   * Changes the work. Changes in a row with the same `key` are one step of Undo. Something that comes
   * later, such as a photo that had to be read first, gives a function of the work as it is then.
   */
  change: (next: T | ((now: T) => T), key?: string) => void;
  /** False until what the browser kept has been read. */
  ready: boolean;
  bar: SavedWorkState;
}

export function useSavedWork<T>({
  store,
  tool,
  version,
  empty,
  read,
  fileName,
}: SavedWorkOptions<T>): SavedWork<T> {
  const [history, setState] = useState<History<T>>(() => startHistory(empty()));
  // The newest state, also between two renders: two changes in one event both count.
  const latest = useRef(history);
  const setHistory = useCallback((next: History<T>) => {
    latest.current = next;
    setState(next);
  }, []);
  const [status, setStatus] = useState<WorkStatus>("loading");
  const [notice, setNotice] = useState<SavedWorkState["notice"]>(null);
  const pending = useRef<{ work: T } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const flush = useCallback(() => {
    clearTimeout(timer.current);
    if (!pending.current) return;
    const { work } = pending.current;
    pending.current = null;
    setStatus(store.write(packWork(tool, version, work)) ? "kept" : "refused");
  }, [store, tool, version]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: `empty` and `read` are one function each for the life of a tool
  useEffect(() => {
    const take = (text: string, words: string | null) => {
      const result = unpackWork(text, tool, version, read);
      if (result.ok) {
        setHistory(startHistory(result.work));
        setStatus("kept");
        if (words) setNotice({ tone: "info", text: words });
      } else if (!words) {
        setStatus("new");
        setNotice({
          tone: "warning",
          text: "What this browser kept here cannot be read, so the page starts empty.",
        });
      }
    };
    // After hydration: the page itself never holds anyone's work.
    const kept = store.read();
    if (kept === null) setStatus("new");
    else take(kept, null);
    const stop = store.watch((value) => {
      // Another tab has the last word; what waits here is dropped.
      clearTimeout(timer.current);
      pending.current = null;
      if (value === null) {
        setHistory(startHistory(empty()));
        setStatus("deleted");
        setNotice({ tone: "info", text: "This was deleted in another tab." });
      } else take(value, "This was changed in another tab, so you now see that version.");
    });
    window.addEventListener("pagehide", flush);
    document.addEventListener("visibilitychange", flush);
    return () => {
      window.removeEventListener("pagehide", flush);
      document.removeEventListener("visibilitychange", flush);
      stop();
      flush();
    };
  }, [store, tool, version, flush, setHistory]);

  const keep = (work: T) => {
    pending.current = { work };
    clearTimeout(timer.current);
    timer.current = setTimeout(flush, KEEP_AFTER_MS);
  };
  const go = (next: History<T>) => {
    if (next === latest.current) return;
    setHistory(next);
    setNotice(null);
    keep(next.now);
  };

  const open = async (file: File) => {
    const refuse = (error: string) =>
      setNotice({ tone: "warning", text: `${file.name}: ${error}` });
    if (file.size > MAX_WORK_BYTES) return refuse(WORK_MESSAGES.tooBig);
    let text: string;
    try {
      text = await file.text();
    } catch {
      return refuse(WORK_MESSAGES.damaged);
    }
    const result = unpackWork(text, tool, version, read);
    if (!result.ok) return refuse(result.error);
    // One step, so opening the wrong file can be undone.
    setHistory(stepHistory(latest.current, result.work, null));
    setNotice({ tone: "info", text: `Opened ${file.name}.` });
    keep(result.work);
  };

  return {
    work: history.now,
    change: (next, key) => {
      const { now } = latest.current;
      const work = typeof next === "function" ? (next as (now: T) => T)(now) : next;
      go(stepHistory(latest.current, work, key ?? null));
    },
    ready: status !== "loading",
    bar: {
      status,
      notice,
      canUndo: history.past.length > 0,
      canRedo: history.future.length > 0,
      onUndo: () => go(undo(latest.current)),
      onRedo: () => go(redo(latest.current)),
      onOpen: (file) => void open(file),
      onSave: () =>
        saveFile(packWork(tool, version, history.now), `${fileName(history.now)}.json`, {
          type: "application/json",
          extension: "json",
        }),
      onDelete: () => {
        clearTimeout(timer.current);
        pending.current = null;
        const cleared = store.clear();
        setHistory(startHistory(empty()));
        setNotice(null);
        setStatus(cleared ? "deleted" : "refused");
      },
    },
  };
}

export interface SavedWorkBarProps {
  /** The controls add to it: -undo, -redo, -open, -save, -delete, -status. */
  id: string;
  /** What is kept, after "your": "family tree". */
  what: string;
  /** From `useSavedWork`. */
  state: SavedWorkState;
}

export function SavedWorkBar({ id, what, state }: SavedWorkBarProps) {
  const [sure, setSure] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  const loading = state.status === "loading";
  const first = `Your ${what} will be kept in this browser as you work. Nothing is uploaded.`;
  const words: Record<WorkStatus, string> = {
    // Said from the start: a line that comes later would push the page down.
    loading: first,
    new: first,
    kept: `Your ${what} is kept in this browser, on this device only.`,
    refused: `Not kept: this browser has no room or does not allow it. Save your ${what} to a file.`,
    deleted: `Your ${what} was deleted from this browser.`,
  };
  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" id={`${id}-undo`} disabled={!state.canUndo} onClick={state.onUndo}>
          Undo
        </Button>
        <Button size="sm" id={`${id}-redo`} disabled={!state.canRedo} onClick={state.onRedo}>
          Redo
        </Button>
        <Button size="sm" id={`${id}-save`} disabled={loading} onClick={state.onSave}>
          Save to a file
        </Button>
        <Button size="sm" disabled={loading} onClick={() => picker.current?.click()}>
          Open a saved file
        </Button>
        <input
          ref={picker}
          id={`${id}-open`}
          type="file"
          accept=".json,application/json"
          className="sr-only"
          tabIndex={-1}
          aria-label="Open a saved file"
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (file) state.onOpen(file);
          }}
        />
        <Button
          size="sm"
          id={`${id}-delete`}
          variant={sure ? "danger" : "ghost"}
          disabled={loading}
          onBlur={() => setSure(false)}
          onClick={() => {
            if (sure) state.onDelete();
            setSure(!sure);
          }}
        >
          {sure ? "Press again to delete everything" : "Delete everything"}
        </Button>
      </div>
      <p
        className="text-sm text-fg-muted"
        id={`${id}-status`}
        aria-live="polite"
        data-status={state.status}
      >
        {words[state.status]}
      </p>
      {state.notice && <Alert tone={state.notice.tone}>{state.notice.text}</Alert>}
    </div>
  );
}
