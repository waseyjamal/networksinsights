// Moving copies into a folder named "Duplicates" (ADR 0099), in browsers that let a page change a
// folder the visitor opened (Chrome and Edge). Nothing is ever deleted for good: a photo is written to
// its new place, read back and compared, and only then taken from the old one. Undo does the same the
// other way. The folder handles are the browser's own; they are described here so tests can pass
// folders held in memory.

import { freeName } from "./logic";

export interface FileHandle {
  readonly kind: "file";
  readonly name: string;
  getFile(): Promise<File>;
  createWritable(): Promise<{
    write(data: Blob): Promise<void>;
    close(): Promise<void>;
    abort?(): Promise<void>;
  }>;
}
export interface FolderHandle {
  readonly kind: "directory";
  readonly name: string;
  values(): AsyncIterable<FileHandle | FolderHandle>;
  getFileHandle(name: string, options?: { create?: boolean }): Promise<FileHandle>;
  getDirectoryHandle(name: string, options?: { create?: boolean }): Promise<FolderHandle>;
  removeEntry(name: string): Promise<void>;
  /** Asks the visitor before anything in the folder is changed. */
  requestPermission?(options: { mode: "readwrite" }): Promise<"granted" | "denied" | "prompt">;
}

/** Where the copies go, inside the folder that was opened. It is left out when looking for photos. */
export const HOME = "Duplicates";

export interface Found {
  file: File;
  path: string;
  folder: FolderHandle;
}

/** Every file below a folder that `wanted` takes, folder by folder, up to `most`. */
export async function filesBelow(
  root: FolderHandle,
  wanted: (file: { name: string; type: string }) => boolean,
  most: number,
): Promise<{ found: Found[]; count: number }> {
  const found: Found[] = [];
  let count = 0;
  const visit = async (folder: FolderHandle, prefix: string) => {
    const inside: FolderHandle[] = [];
    for await (const entry of folder.values()) {
      if (entry.kind === "directory") {
        if (!(prefix === "" && entry.name === HOME)) inside.push(entry);
      } else if (wanted({ name: entry.name, type: "" })) {
        count++;
        if (found.length < most)
          found.push({ file: await entry.getFile(), path: prefix + entry.name, folder });
      }
    }
    for (const next of inside) await visit(next, `${prefix}${next.name}/`);
  };
  await visit(root, "");
  return { found, count };
}

/** Why one file was left where it is. */
export const MOVE_MESSAGES = {
  changed: "changed since it was compared",
  notSame: "the copy did not come out the same",
  failed: "the browser could not move it",
} as const;

export interface Move {
  /** The place it came from. */
  folder: FolderHandle;
  name: string;
  path: string;
  /** The place it went to. */
  newFolder: FolderHandle;
  newName: string;
}
export interface Left {
  path: string;
  why: string;
}

const exists = async (folder: FolderHandle, name: string) => {
  try {
    await folder.getFileHandle(name);
    return true;
  } catch (caught) {
    if (caught instanceof Error && caught.name === "NotFoundError") return false;
    // A folder has this name: it is taken too. Anything else, such as no right to look, is a failure.
    if (caught instanceof Error && caught.name === "TypeMismatchError") return true;
    throw caught;
  }
};

async function sameBytes(one: Blob, two: Blob): Promise<boolean> {
  if (one.size !== two.size) return false;
  const step = 4 * 1024 * 1024;
  for (let at = 0; at < one.size; at += step) {
    const [left, right] = await Promise.all(
      [one, two].map(async (blob) => new Uint8Array(await blob.slice(at, at + step).arrayBuffer())),
    );
    if (!left || !right || left.some((byte, index) => byte !== right[index])) return false;
  }
  return true;
}

/** Writes a file into a folder under a free name, checks it, then takes the first one away. */
async function carry(
  from: FolderHandle,
  name: string,
  file: File,
  to: FolderHandle,
  asked: string,
): Promise<{ ok: true; name: string } | { ok: false; why: string }> {
  let target = "";
  try {
    const taken = new Set<string>();
    let free = asked;
    while (await exists(to, free)) {
      taken.add(free);
      free = freeName(asked, (one) => taken.has(one));
    }
    target = free;
    const handle = await to.getFileHandle(target, { create: true });
    const writer = await handle.createWritable();
    await writer.write(file);
    await writer.close();
    if (!(await sameBytes(file, await handle.getFile()))) {
      await to.removeEntry(target);
      return { ok: false, why: MOVE_MESSAGES.notSame };
    }
  } catch {
    // Only what this move wrote is cleared away; the photo is still in its place.
    if (target) await to.removeEntry(target).catch(() => {});
    return { ok: false, why: MOVE_MESSAGES.failed };
  }
  try {
    await from.removeEntry(name);
    return { ok: true, name: target };
  } catch {
    // The new file goes only when the old one is surely still there: one of them must stay.
    if (await exists(from, name).catch(() => false)) await to.removeEntry(target).catch(() => {});
    return { ok: false, why: MOVE_MESSAGES.failed };
  }
}

/** Moves copies into the "Duplicates" folder, keeping the folders they were in. */
export async function moveCopies(
  root: FolderHandle,
  copies: readonly Found[],
  onProgress: (done: number) => void = () => {},
): Promise<{ moved: Move[]; left: Left[] }> {
  const moved: Move[] = [];
  const left: Left[] = [];
  for (const [index, { file, path, folder }] of copies.entries()) {
    onProgress(index);
    const parts = path.split("/");
    const name = parts.pop() ?? path;
    try {
      const now = await (await folder.getFileHandle(name)).getFile();
      if (now.size !== file.size || now.lastModified !== file.lastModified) {
        left.push({ path, why: MOVE_MESSAGES.changed });
        continue;
      }
      let home = await root.getDirectoryHandle(HOME, { create: true });
      for (const part of parts) home = await home.getDirectoryHandle(part, { create: true });
      const result = await carry(folder, name, now, home, name);
      if (result.ok) moved.push({ folder, name, path, newFolder: home, newName: result.name });
      else left.push({ path, why: result.why });
    } catch {
      left.push({ path, why: MOVE_MESSAGES.failed });
    }
  }
  return { moved, left };
}

/** Puts moved files back where they were. `back` gives each its old path and where it is now. */
export async function undoMoves(
  moves: readonly Move[],
  onProgress: (done: number) => void = () => {},
): Promise<{ back: { path: string; now: Found }[]; left: Left[] }> {
  const back: { path: string; now: Found }[] = [];
  const left: Left[] = [];
  for (const [index, { folder, name, path, newFolder, newName }] of moves.entries()) {
    onProgress(index);
    try {
      const file = await (await newFolder.getFileHandle(newName)).getFile();
      const result = await carry(newFolder, newName, file, folder, name);
      if (!result.ok) {
        left.push({ path, why: result.why });
        continue;
      }
      const now = await (await folder.getFileHandle(result.name)).getFile();
      const newPath = path.slice(0, path.length - name.length) + result.name;
      back.push({ path, now: { file: now, path: newPath, folder } });
    } catch {
      left.push({ path, why: MOVE_MESSAGES.failed });
    }
  }
  return { back, left };
}
