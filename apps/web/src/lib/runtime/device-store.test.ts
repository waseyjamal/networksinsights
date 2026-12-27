import { describe, expect, it, vi } from "vitest";
import { type DeviceStoreEnvironment, openDeviceStore } from "./device-store";

function memory() {
  const items = new Map<string, string>();
  const storage = {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
    removeItem: (key: string) => void items.delete(key),
  };
  return { items, environment: { storage: () => storage } satisfies DeviceStoreEnvironment };
}

describe("openDeviceStore (ADR 0086)", () => {
  it("keeps text under the tool's own key only", () => {
    const { items, environment } = memory();
    items.set("ni-theme", "dark");
    const store = openDeviceStore("online-notepad", environment);
    expect(store.key).toBe("ni-tool-online-notepad");
    expect(store.read()).toBeNull();
    expect(store.write("hello")).toBe(true);
    expect(store.read()).toBe("hello");
    expect([...items.keys()].sort()).toEqual(["ni-theme", "ni-tool-online-notepad"]);
    expect(store.clear()).toBe(true);
    expect(store.read()).toBeNull();
    expect(items.get("ni-theme")).toBe("dark");
  });

  it("reports a refused write, read or delete instead of throwing", () => {
    const refuse = () => {
      throw new DOMException("full", "QuotaExceededError");
    };
    const environment: DeviceStoreEnvironment = {
      storage: () => ({ getItem: refuse, setItem: refuse, removeItem: refuse }),
    };
    const store = openDeviceStore("online-notepad", environment);
    expect(store.write("x")).toBe(false);
    expect(store.read()).toBeNull();
    expect(store.clear()).toBe(false);
    const blocked = openDeviceStore("online-notepad", { storage: refuse });
    expect(blocked.read()).toBeNull();
    expect(blocked.write("x")).toBe(false);
  });

  it("hears changes from another tab to its key, or a full clear, and nothing else", () => {
    const listeners: ((event: Event) => void)[] = [];
    const target = {
      addEventListener: (_: string, listener: (event: Event) => void) => listeners.push(listener),
      removeEventListener: vi.fn(),
    } as unknown as Pick<Window, "addEventListener" | "removeEventListener">;
    const store = openDeviceStore("online-notepad", { ...memory().environment, target });
    const onChange = vi.fn();
    const stop = store.watch(onChange);
    const fire = (key: string | null, newValue: string | null) =>
      listeners[0]?.({ key, newValue } as unknown as Event);
    fire("ni-theme", "dark");
    fire("ni-tool-online-notepad", "from the other tab");
    fire(null, null);
    expect(onChange.mock.calls).toEqual([["from the other tab"], [null]]);
    stop();
    expect(target.removeEventListener).toHaveBeenCalled();
  });
});
