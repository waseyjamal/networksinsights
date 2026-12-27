// Runs 7-Zip (7z-wasm, ADR 0101) on one archive. Each run starts a new copy of it with a file system of
// its own in memory, so nothing of one archive is there for the next, whatever a broken file did to it.
// Every write is counted: an archive that unpacks to more than allowed is stopped at that point. The
// library and the archive are handed in, so the tests run the real thing without a browser.

import { inside } from "./logic";

interface Node {
  contents?: ArrayBufferView<ArrayBuffer>;
  usedBytes?: number;
}
interface Stat {
  mode: number;
  size: number;
  mtime: Date;
}
export interface SevenFs {
  mkdir(path: string): unknown;
  mount(type: unknown, options: object, at: string): unknown;
  writeFile(path: string, data: Uint8Array): void;
  readdir(path: string): string[];
  lstat(path: string): Stat;
  isDir(mode: number): boolean;
  isFile(mode: number): boolean;
  lookupPath(path: string): { node: Node };
  unlink(path: string): void;
  write(...parts: unknown[]): number;
}
export interface Seven {
  FS: SevenFs;
  WORKERFS: unknown;
  callMain(parts: string[]): number;
}
export type CreateSeven = (options: object) => Promise<Seven>;

export interface Run {
  /** 7-Zip's own answer: 0 is good, 1 a warning, 2 an error; null when it broke off. */
  code: number | null;
  out: string[];
  errors: string[];
  fs: SevenFs;
  /** It was stopped because it wrote too much. */
  stopped: boolean;
}

export async function runSeven(
  create: CreateSeven,
  options: object,
  mount: (seven: Seven) => void,
  parts: readonly string[],
  mostBytes: number,
  wrote: (bytes: number) => void = () => {},
): Promise<Run> {
  const out: string[] = [];
  const errors: string[] = [];
  const seven = await create({
    ...options,
    print: (line: string) => out.push(line),
    printErr: (line: string) => errors.push(line),
    quit: () => {},
  });
  const { FS } = seven;
  FS.mkdir("/in");
  FS.mkdir("/out");
  mount(seven);
  let bytes = 0;
  let stopped = false;
  const write = FS.write.bind(FS);
  FS.write = (...given) => {
    // What 7-Zip prints goes through here too.
    if ((given[0] as { tty?: unknown }).tty) return write(...given);
    bytes += Number(given[3]);
    if (bytes > mostBytes) {
      stopped = true;
      throw new Error("too much");
    }
    wrote(bytes);
    return write(...given);
  };
  let code: number | null = null;
  try {
    code = seven.callMain([...parts]) ?? 0;
  } catch {
    // A damaged archive can make 7-Zip give up in the middle; what it said is in `errors`.
  }
  return { code, out, errors, fs: FS, stopped };
}

/** Puts files at the place where the archive is looked for, without reading them into memory. */
export const mountFiles =
  (files: readonly { name: string; data: Blob }[]) =>
  ({ FS, WORKERFS }: Seven): void => {
    FS.mount(
      WORKERFS,
      { blobs: files.map(({ name, data }) => ({ name: inside(name), data })) },
      "/in",
    );
  };

export interface Taken {
  /** From the folder everything was unpacked to. */
  path: string;
  full: string;
  modified: Date;
}

/** The files that came out, folder by folder. Links are counted and never followed. */
export function takeOut(fs: SevenFs): { files: Taken[]; links: number } {
  const files: Taken[] = [];
  let links = 0;
  const walk = (folder: string) => {
    for (const name of fs.readdir(folder)) {
      if (name === "." || name === "..") continue;
      const full = `${folder}/${name}`;
      const { mode, mtime } = fs.lstat(full);
      if (fs.isDir(mode)) walk(full);
      else if (fs.isFile(mode)) files.push({ path: full.slice(5), full, modified: mtime });
      else links += 1;
    }
  };
  walk("/out");
  return { files, links };
}

/** The bytes of a file that came out, where they are: nothing is copied. */
export function bytesOf(fs: SevenFs, full: string): Uint8Array<ArrayBuffer> {
  const { contents, usedBytes } = fs.lookupPath(full).node;
  // A file written in one piece is kept as signed bytes, a longer one as unsigned: the same bytes.
  if (!contents || !ArrayBuffer.isView(contents)) return new Uint8Array(0);
  return new Uint8Array(contents.buffer, contents.byteOffset, usedBytes ?? contents.byteLength);
}
