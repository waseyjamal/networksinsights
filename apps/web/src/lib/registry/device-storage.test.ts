import { describe, expect, it } from "vitest";
import { checkDeviceStorage } from "./device-storage";

const check = (source: string, keeps = false, id = "online-notepad") =>
  checkDeviceStorage(source, "ui.tsx", id, keeps);

describe("checkDeviceStorage (ADR 0086)", () => {
  it("refuses every browser storage API named in tool code", () => {
    for (const source of [
      'localStorage.setItem("a", "b");',
      'window.localStorage.getItem("a");',
      "sessionStorage.clear();",
      'const db = indexedDB.open("x");',
      'caches.open("x");',
      "navigator.storage.getDirectory();",
      'document.cookie = "a=b";',
      "const { localStorage: s } = window;",
    ]) {
      expect(check(source, true).problems, source).not.toHaveLength(0);
    }
  });

  it("ignores comments, strings and object keys that only mention them", () => {
    const source = [
      "// localStorage is never used here",
      'const label = "indexedDB";',
      "const labels = { localStorage: 1 };",
      "type T = { caches: number };",
    ].join("\n");
    expect(check(source).problems).toEqual([]);
  });

  it("accepts openDeviceStore with the tool's own id when the manifest declares keeps", () => {
    const use = check('const store = openDeviceStore("online-notepad");', true);
    expect(use).toEqual({ problems: [], opensStore: true });
  });

  it("refuses openDeviceStore without keeps, with another id, or with a computed id", () => {
    expect(check('openDeviceStore("online-notepad");', false).problems[0]).toContain(
      "declares no keeps",
    );
    expect(check('openDeviceStore("wheel-spinner");', true).problems[0]).toContain(
      'openDeviceStore("online-notepad")',
    );
    expect(check("openDeviceStore(id);", true).opensStore).toBe(false);
    expect(check("openDeviceStore(`online-notepad`);", true).problems).toHaveLength(1);
  });
});
