// openDeviceStore(): the one way a tool keeps something in the visitor's browser between visits
// (ADR 0086). Import it from "@ui".
//
// A tool may use it only when its manifest declares `keeps`; the check:tools gate fails otherwise,
// and fails on any tool code that names localStorage, sessionStorage or indexedDB itself. The key
// is derived from the tool's id, so a tool cannot reach another tool's data or the theme. Storage
// can be switched off, full or blocked in a private window: every call then reports that it did
// not work instead of throwing, and the tool says so to the visitor.

// The keeps module only, not the SDK's index: that would bring Zod into the page.
import { deviceStoreKey } from "@networksinsights/tool-sdk/keeps";

export interface DeviceStore {
  /** The key this store writes, `ni-tool-<id>`; shown on the privacy page. */
  readonly key: string;
  /** The kept text, or null when nothing is kept or storage cannot be read. */
  read(): string | null;
  /** Keeps the text. False when the browser refused: storage off, full or blocked. */
  write(value: string): boolean;
  /** Deletes what is kept. False when the browser refused. */
  clear(): boolean;
  /**
   * Calls back with the new text (or null) when another tab of this site changes it. Returns the
   * function that stops listening.
   */
  watch(onChange: (value: string | null) => void): () => void;
}

/** What the browser provides. Tests pass their own. */
export interface DeviceStoreEnvironment {
  storage: () => Pick<Storage, "getItem" | "setItem" | "removeItem">;
  target?: Pick<Window, "addEventListener" | "removeEventListener"> | undefined;
}

const browser = (): DeviceStoreEnvironment => ({
  storage: () => globalThis.localStorage,
  target: typeof window === "undefined" ? undefined : window,
});

/** The store of one tool, under the key derived from its id. */
export function openDeviceStore(
  toolId: string,
  environment: DeviceStoreEnvironment = browser(),
): DeviceStore {
  const key = deviceStoreKey(toolId);
  return {
    key,
    read() {
      try {
        return environment.storage().getItem(key);
      } catch {
        return null;
      }
    },
    write(value) {
      try {
        environment.storage().setItem(key, value);
        return true;
      } catch {
        return false;
      }
    },
    clear() {
      try {
        environment.storage().removeItem(key);
        return true;
      } catch {
        return false;
      }
    },
    watch(onChange) {
      const target = environment.target;
      if (!target) return () => {};
      const listener = (event: Event) => {
        const change = event as StorageEvent;
        // A null key means the visitor cleared all of the site's storage.
        if (change.key === key || change.key === null) onChange(change.newValue ?? null);
      };
      target.addEventListener("storage", listener);
      return () => target.removeEventListener("storage", listener);
    },
  };
}
