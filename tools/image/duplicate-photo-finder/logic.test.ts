import { describe, expect, it } from "vitest";
import {
  alike,
  better,
  copiesOf,
  csvCell,
  freeName,
  groupPhotos,
  isPhoto,
  listFile,
  listName,
  type Photo,
  PRINT_SIDE,
  type Print,
  printOf,
  sameSizes,
} from "./logic";
import {
  type FileHandle,
  type FolderHandle,
  filesBelow,
  HOME,
  MOVE_MESSAGES,
  moveCopies,
  undoMoves,
} from "./move";

type Paint = (x: number, y: number) => readonly [number, number, number];
const SIDE = PRINT_SIDE;
/** A print of a drawing, x and y from 0 to 1. */
const print = (paint: Paint, width = 4000, height = 3000): Print =>
  printOf(
    Array.from({ length: SIDE * SIDE }, (_, index) => [
      ...paint((index % SIDE) / SIDE, Math.floor(index / SIDE) / SIDE),
      255,
    ]).flat(),
    width,
    height,
  );
const hill: Paint = (x, y) => (y > 0.5 + 0.2 * Math.sin(x * 6) ? [40, 120, 40] : [120, 170, 240]);
const beach: Paint = (x, y) =>
  y > 0.7 ? [230, 200, 140] : x > 0.6 ? [250, 180, 90] : [70, 90, 200];
const change =
  (paint: Paint, by: (value: number, x: number, y: number) => number): Paint =>
  (x, y) =>
    paint(x, y).map((value) => Math.min(255, Math.max(0, by(value, x, y)))) as unknown as readonly [
      number,
      number,
      number,
    ];

let last = 0;
const photo = (name: string, look: Print, more: Partial<Photo> = {}): Photo => ({
  id: ++last,
  name: name.split("/").at(-1) ?? name,
  path: name,
  size: 1000,
  modified: 1,
  print: look,
  digest: "",
  ...more,
});

describe("two photos", () => {
  it("are alike when one is a smaller or lightly edited copy", () => {
    const noisy = change(hill, (value, x, y) => value + 6 * Math.sin(x * 97 + y * 61));
    expect(alike(print(hill), print(noisy, 1000, 750), "strict")).toBe(true);
    const lighter = change(hill, (value) => value + 9);
    expect(alike(print(hill), print(lighter), "strict")).toBe(false);
    expect(alike(print(hill), print(lighter), "normal")).toBe(true);
  });

  it("are not alike when they show something else, or have another shape", () => {
    expect(alike(print(hill), print(beach), "loose")).toBe(false);
    expect(alike(print(hill), print(hill, 3000, 4000), "loose")).toBe(false);
    // The same light and dark in other colours.
    const purple: Paint = (x, y) => {
      const [red, green, blue] = hill(x, y);
      return [green, red, blue];
    };
    expect(alike(print(hill), print(purple), "normal")).toBe(false);
  });

  it("without light and dark must have the very same colour", () => {
    const blank =
      (value: number): Paint =>
      () => [value, value, value];
    expect(alike(print(blank(255)), print(blank(255)), "strict")).toBe(true);
    expect(alike(print(blank(255)), print(blank(240)), "loose")).toBe(false);
  });
});

describe("the groups", () => {
  it("put the best first and say which are the same file", () => {
    const look = print(hill);
    const photos = [
      photo("small.jpg", print(hill, 1000, 750), { size: 90 }),
      photo("beach (1).jpg", look, { digest: "aa" }),
      photo("beach.jpg", look, { digest: "aa" }),
      photo("other.jpg", print(beach)),
    ];
    const groups = groupPhotos(photos, "normal");
    const names = groups.map(({ members }) =>
      members.map(({ id, exact }) => [photos.find((one) => one.id === id)?.name, exact]),
    );
    expect(names).toEqual([
      [
        ["beach.jpg", true],
        ["beach (1).jpg", true],
        ["small.jpg", false],
      ],
    ]);
  });

  it("prefer more pixels, a larger file, a plain name, then the older one", () => {
    const look = print(hill);
    const order = [
      photo("a.jpg", print(hill, 5000, 4000)),
      photo("b.jpg", look, { size: 2000 }),
      photo("c.jpg", look, { modified: 1 }),
      photo("d.jpg", look, { modified: 2 }),
      photo("a copy.jpg", look, { modified: 0 }),
    ];
    expect([...order].reverse().sort(better)).toEqual(order);
  });

  it("always keep one photo, whatever is ticked", () => {
    const groups = [
      {
        members: [
          { id: 1, exact: false },
          { id: 2, exact: true },
          { id: 3, exact: false },
        ],
      },
    ];
    expect([...copiesOf(groups, new Map())]).toEqual([2, 3]);
    expect([
      ...copiesOf(
        groups,
        new Map([
          [3, false],
          [1, true],
        ]),
      ),
    ]).toEqual([1, 2]);
    expect([...copiesOf(groups, new Map([[1, true]]))]).toEqual([2, 3]);
  });

  it("read whole files only where sizes match", () => {
    expect(sameSizes([{ size: 5 }, { size: 7 }, { size: 5 }])).toEqual([true, false, true]);
  });

  it("are saved as a list that a spreadsheet cannot run", () => {
    const photos = [photo('=1+1,"x".jpg', print(hill)), photo("b.jpg", print(hill))];
    const [group] = groupPhotos(photos, "strict");
    const file = listFile(
      group ? [group] : [],
      new Map(photos.map((one) => [one.id, one])),
      new Set([photos[0]?.id ?? 0]),
    );
    expect(file).toContain(`1,copy,"'=1+1,""x"".jpg",4000,3000,1000,no\r\n`);
    expect(file).toContain("1,keep,b.jpg,");
    expect(csvCell("plain.jpg")).toBe("plain.jpg");
  });

  it("names the list after the folder", () => {
    expect(listName("Album")).toBe("Album-duplicates.csv");
    expect(listName("")).toBe("photos-duplicates.csv");
  });
});

it("looks at photos and not at hidden or other files", () => {
  const names = ["a.JPG", "b.heic", "c.webp", "._a.jpg", "d.mp4", "e"];
  expect(names.map((name) => isPhoto({ name, type: "" }))).toEqual([
    true,
    true,
    true,
    false,
    false,
    false,
  ]);
  expect(freeName("a.jpg", (name) => ["a.jpg", "a (2).jpg"].includes(name))).toBe("a (3).jpg");
});

// A folder in memory that behaves as the browser's does.
const failure = (name: string) => Object.assign(new Error(name), { name });
class MemoryFolder implements FolderHandle {
  readonly kind = "directory";
  readonly entries = new Map<string, MemoryFolder | File>();
  trouble: { write?: "wrong" | "fail"; remove?: boolean } = {};
  constructor(readonly name: string) {}
  private handle(name: string): FileHandle {
    const folder = this;
    return {
      kind: "file",
      name,
      async getFile() {
        const file = folder.entries.get(name);
        if (!(file instanceof File)) throw failure("NotFoundError");
        return file;
      },
      async createWritable() {
        const parts: Blob[] = [];
        return {
          async write(data) {
            if (folder.trouble.write === "fail") throw failure("QuotaExceededError");
            parts.push(folder.trouble.write === "wrong" ? new Blob(["?"]) : data);
          },
          async close() {
            folder.entries.set(name, new File(parts, name, { lastModified: 99 }));
          },
        };
      },
    };
  }
  async *values() {
    for (const [name, entry] of this.entries)
      yield entry instanceof MemoryFolder ? entry : this.handle(name);
  }
  async getFileHandle(name: string, options?: { create?: boolean }) {
    const entry = this.entries.get(name);
    if (entry instanceof MemoryFolder) throw failure("TypeMismatchError");
    if (!entry && !options?.create) throw failure("NotFoundError");
    if (!entry) this.entries.set(name, new File([], name));
    return this.handle(name);
  }
  async getDirectoryHandle(name: string, options?: { create?: boolean }) {
    const entry = this.entries.get(name);
    if (entry instanceof MemoryFolder) return entry;
    if (entry) throw failure("TypeMismatchError");
    if (!options?.create) throw failure("NotFoundError");
    const made = new MemoryFolder(name);
    made.trouble = this.trouble;
    this.entries.set(name, made);
    return made;
  }
  async removeEntry(name: string) {
    if (this.trouble.remove) throw failure("NoModificationAllowedError");
    if (!this.entries.delete(name)) throw failure("NotFoundError");
  }
}
/** Every file with its words, as "2023/a.jpg: words". */
async function inside(folder: MemoryFolder, prefix = ""): Promise<string[]> {
  const lines: string[] = [];
  for (const [name, entry] of folder.entries)
    if (entry instanceof MemoryFolder) lines.push(...(await inside(entry, `${prefix}${name}/`)));
    else lines.push(`${prefix}${name}: ${await entry.text()}`);
  return lines.sort();
}
function album() {
  const root = new MemoryFolder("Album");
  const year = new MemoryFolder("2023");
  root.entries.set("a.jpg", new File(["first"], "a.jpg", { lastModified: 5 }));
  root.entries.set("notes.txt", new File(["no"], "notes.txt"));
  root.entries.set("2023", year);
  year.entries.set("a.jpg", new File(["second"], "a.jpg", { lastModified: 6 }));
  return { root, year };
}

describe("moving copies", () => {
  it("finds photos below a folder, but not the ones moved before", async () => {
    const { root } = album();
    const old = new MemoryFolder(HOME);
    old.entries.set("z.jpg", new File(["z"], "z.jpg"));
    root.entries.set(HOME, old);
    const { found, count } = await filesBelow(root, isPhoto, 1);
    expect(count).toBe(2);
    expect(found.map(({ path }) => path)).toEqual(["a.jpg"]);
  });

  it("keeps their folders and never writes over a file, and can be undone", async () => {
    const { root } = album();
    const before = await inside(root);
    const { found } = await filesBelow(root, isPhoto, 10);
    const taken = await root.getDirectoryHandle(HOME, { create: true });
    taken.entries.set("a.jpg", new File(["older"], "a.jpg"));
    const { moved, left } = await moveCopies(root, found);
    expect(left).toEqual([]);
    expect(await inside(root)).toEqual([
      `${HOME}/2023/a.jpg: second`,
      `${HOME}/a (2).jpg: first`,
      `${HOME}/a.jpg: older`,
      "notes.txt: no",
    ]);
    const undone = await undoMoves(moved);
    expect(undone.back.map(({ path, now }) => [path, now.path])).toEqual([
      ["a.jpg", "a.jpg"],
      ["2023/a.jpg", "2023/a.jpg"],
    ]);
    expect(await inside(root)).toEqual([...before, `${HOME}/a.jpg: older`].sort());
  });

  it("puts a file back beside one that took its place", async () => {
    const { root } = album();
    const { found } = await filesBelow(root, isPhoto, 10);
    const { moved } = await moveCopies(root, found.slice(0, 1));
    root.entries.set("a.jpg", new File(["new"], "a.jpg"));
    const { back } = await undoMoves(moved);
    expect(back[0]?.now.path).toBe("a (2).jpg");
    expect(await inside(root)).toContain("a.jpg: new");
    expect(await inside(root)).toContain("a (2).jpg: first");
  });

  it("leaves a photo alone that changed since it was compared", async () => {
    const { root } = album();
    const { found } = await filesBelow(root, isPhoto, 10);
    root.entries.set("a.jpg", new File(["edited"], "a.jpg", { lastModified: 50 }));
    const { left } = await moveCopies(root, found.slice(0, 1));
    expect(left).toEqual([{ path: "a.jpg", why: MOVE_MESSAGES.changed }]);
    expect(await inside(root)).toContain("a.jpg: edited");
  });

  it.each([
    ["comes out wrong", { write: "wrong" as const }, MOVE_MESSAGES.notSame],
    ["cannot be written", { write: "fail" as const }, MOVE_MESSAGES.failed],
    ["cannot be taken away", { remove: true }, MOVE_MESSAGES.failed],
  ])("never loses a photo when a copy %s", async (_, trouble, why) => {
    const { root } = album();
    const { found } = await filesBelow(root, isPhoto, 10);
    root.trouble = trouble;
    const { moved, left } = await moveCopies(root, found.slice(0, 1));
    expect(moved).toEqual([]);
    expect(left).toEqual([{ path: "a.jpg", why }]);
    expect(await inside(root)).toContain("a.jpg: first");
  });
});
