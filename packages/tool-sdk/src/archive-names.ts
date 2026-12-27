// The names and sizes inside an archive: names made safe to show and to save (ADR 0064, ADR 0101). ZIP Create and
// Extract and RAR and 7Z Extractor share them. Pure.

/**
 * A name made safe to show and save: backslashes become slashes, a drive letter and leading
 * slashes go, "." and ".." folders go (no file can climb out of its folder), and control
 * characters are dropped. Returns the cleaned path and whether anything changed.
 */
export function cleanPath(name: string): { path: string; changed: boolean } {
  const parts = name
    .replaceAll("\\", "/")
    .replace(/^[a-zA-Z]:/, "")
    .split("/")
    .map((part) =>
      [...part].filter((char) => char.charCodeAt(0) >= 32 && char.charCodeAt(0) !== 127).join(""),
    )
    .filter((part) => part !== "" && part !== "." && part !== "..");
  const path = parts.join("/");
  return { path, changed: path !== name.replace(/\/$/, "") };
}

/** "notes.txt" taken → "notes (2).txt", then "notes (3).txt". */
export function uniqueName(name: string, taken: Set<string>): string {
  const key = (value: string) => value.toLowerCase();
  if (!taken.has(key(name))) {
    taken.add(key(name));
    return name;
  }
  const dot = name.lastIndexOf(".");
  const stem = dot > 0 ? name.slice(0, dot) : name;
  const extension = dot > 0 ? name.slice(dot) : "";
  for (let n = 2; ; n++) {
    const candidate = `${stem} (${n})${extension}`;
    if (!taken.has(key(candidate))) {
      taken.add(key(candidate));
      return candidate;
    }
  }
}

/** Bytes as the page shows them: "1 GB", "12.5 MB", "980 KB", "512 bytes". */
export function formatSize(bytes: number): string {
  const units = [
    ["GB", 1024 ** 3],
    ["MB", 1024 ** 2],
    ["KB", 1024],
  ] as const;
  for (const [unit, size] of units) {
    if (bytes >= size) {
      const value = bytes / size;
      const shown = Number.isInteger(value) ? String(value) : value.toFixed(1);
      return `${shown} ${unit}`;
    }
  }
  return `${bytes} ${bytes === 1 ? "byte" : "bytes"}`;
}
