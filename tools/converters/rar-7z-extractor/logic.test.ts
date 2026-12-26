import { readFileSync } from "node:fs";
import SevenZip from "7z-wasm/7zz.umd.js";
import { describe, expect, it } from "vitest";
import {
  arrange,
  type Entry,
  extractArguments,
  type Format,
  formatOf,
  inside,
  isLockedIndex,
  isTroubled,
  LIMITS,
  listArguments,
  listErrors,
  listingProblem,
  MESSAGES,
  partOf,
  readListing,
  readTroubles,
  SEVEN_ASSETS,
  SEVEN_HEAD,
  sevenIndex,
  zipName,
} from "./logic";
import { bytesOf, type CreateSeven, runSeven, takeOut } from "./seven";

// The archives are samples of the libarchive project (apps/web/e2e/fixtures/README.md), opened with the
// real 7-Zip; the 7Z files with hostile names are made here by 7-Zip itself.

const create = SevenZip as unknown as CreateSeven;
const sample = (name: string) =>
  new Uint8Array(
    readFileSync(new URL(`../../../apps/web/e2e/fixtures/archives/${name}`, import.meta.url)),
  );

type Files = Record<string, Uint8Array>;
const run = (files: Files, parts: string[], most = 1e8) =>
  runSeven(
    create,
    {},
    ({ FS }) => {
      for (const [name, bytes] of Object.entries(files)) FS.writeFile(`/in/${name}`, bytes);
    },
    parts,
    most,
  );
const askOf = (files: Files, password = "") => {
  const [name = "", bytes = new Uint8Array(0)] = Object.entries(files)[0] ?? [];
  return { format: formatOf(bytes) as Format, archive: `/in/${name}`, password };
};
async function list(files: Files, password = "") {
  const { out, errors } = await run(files, listArguments(askOf(files, password)));
  return { listing: readListing(out), troubles: readTroubles([...listErrors(out), ...errors]) };
}
async function take(files: Files, password = "", path?: string, most?: number) {
  const made = await run(files, extractArguments(askOf(files, password), path), most);
  const { files: found, links } = takeOut(made.fs);
  const texts = Object.fromEntries(
    found.map((file) => [file.path, new TextDecoder().decode(bytesOf(made.fs, file.full))]),
  );
  return { ...made, texts, links, troubles: readTroubles(made.errors, path !== undefined) };
}
async function pack(files: Record<string, string>, password = "") {
  const made = await runSeven(
    create,
    {},
    ({ FS }) => {
      for (const [path, text] of Object.entries(files)) {
        const folder = path.split("/").slice(0, -1).join("/");
        if (folder) FS.mkdir(`/in/${folder}`);
        FS.writeFile(`/in/${path}`, new TextEncoder().encode(text));
      }
    },
    ["a", "-t7z", ...(password ? [`-p${password}`] : []), "/out/made.7z", "/in/."],
    1e8,
  );
  return new Uint8Array(bytesOf(made.fs, "/out/made.7z"));
}

describe("choosing the files", () => {
  const files = (...names: string[]) => names.map((name) => ({ name, size: 10 }));

  it("knows an archive by its first bytes", () => {
    expect(formatOf(sample("rar5-files.rar"))).toBe("Rar5");
    expect(formatOf(sample("split.part1.rar"))).toBe("Rar");
    expect(formatOf(sample("zstandard.7z"))).toBe("7z");
    expect(formatOf(new TextEncoder().encode("PK\u0003\u0004 not one"))).toBeNull();
  });

  it("reads the number of a part in all three ways of naming", () => {
    expect(partOf("a.part03.rar")).toEqual({ base: "a", number: 3, joined: false });
    expect(partOf("a.r00")?.number).toBe(2);
    expect(partOf("a.s00")?.number).toBe(102);
    expect(partOf("a.7z.012")).toEqual({ base: "a.7z", number: 12, joined: true });
    expect(partOf("a.rar")).toBeNull();
  });

  it("puts the parts in order", () => {
    expect(arrange(files("b.part2.rar", "b.part10.rar", "b.part1.rar"))).toEqual({
      ok: false,
      message: MESSAGES.missingPart,
    });
    expect(arrange(files("b.7z.002", "b.7z.001"))).toEqual({
      ok: true,
      order: [1, 0],
      joined: true,
      name: "b.7z.001",
    });
    expect(arrange(files("b.r01", "b.rar", "b.r00"))).toMatchObject({ order: [1, 2, 0] });
    expect(arrange(files("any name"))).toMatchObject({ ok: true, joined: false });
  });

  it("refuses two archives, a set without its start, and too much", () => {
    const message = (chosen: ReturnType<typeof arrange>) => (chosen.ok ? "" : chosen.message);
    expect(message(arrange(files("a.rar", "b.rar")))).toBe(MESSAGES.several);
    expect(message(arrange(files("a.part2.rar")))).toBe(MESSAGES.noFirst);
    expect(message(arrange([{ name: "a.rar", size: LIMITS.maxInputBytes + 1 }]))).toBe(
      MESSAGES.tooLarge,
    );
  });

  it("loads 7-Zip from the folder of the installed version", () => {
    const { version } = JSON.parse(
      readFileSync(new URL("../../node_modules/7z-wasm/package.json", import.meta.url), "utf8"),
    );
    expect(SEVEN_ASSETS).toBe(`/vendor/7z-wasm/${version}/`);
  });

  it("names the ZIP after the archive", () => {
    expect(["a.part1.rar", "b.7z.001", "c.d.rar", ".7z"].map(zipName)).toEqual([
      "a.zip",
      "b.zip",
      "c.d.zip",
      "files.zip",
    ]);
    expect(inside("a*b/c?.rar")).toBe("a_b_c_.rar");
  });
});

describe("opening archives with 7-Zip", () => {
  it("lists and unpacks a RAR5 file", async () => {
    const files = { "a.rar": sample("rar5-files.rar") };
    const { listing, troubles } = await list(files);
    expect(troubles).toEqual([]);
    expect(listing?.files.map((file) => file.shown)).toEqual([
      "test1.bin",
      "test2.bin",
      "test3.bin",
      "test4.bin",
    ]);
    const { fs, troubles: left } = await take(files);
    expect(left).toEqual([]);
    expect(takeOut(fs).files.map(({ full }) => bytesOf(fs, full).length)).toEqual(
      listing?.files.map((file) => file.size),
    );
  });

  it("puts a split RAR together, and says when a part is missing", async () => {
    const parts = Object.fromEntries(
      [1, 2, 3, 4].map((part) => [`s.part${part}.rar`, sample(`split.part${part}.rar`)]),
    );
    const whole = await take(parts);
    expect(whole.troubles).toEqual([]);
    expect(Object.keys(whole.texts).length).toBeGreaterThan(0);
    const { "s.part4.rar": _gone, ...three } = parts;
    expect((await take(three)).troubles.map((one) => one.message)).toContain(MESSAGES.missingPart);
  });

  it("asks for the password of locked names, and takes the right one", async () => {
    for (const [name, password] of [
      ["rar5-locked-names.rar", "password"],
      ["locked-names.7z", "12345678"],
    ] as const) {
      const files = { [name]: sample(name) };
      for (const wrong of ["", "wrong"]) {
        const { listing, troubles } = await list(files, wrong);
        expect(listing, name).toBeNull();
        // For a 7Z it breaks off in silence, so its header is asked (below).
        if (name.endsWith(".rar")) expect(troubles[0]?.message).toBe(MESSAGES.wrongPassword);
      }
      const { listing } = await list(files, password);
      expect(listing?.files.length, name).toBeGreaterThan(0);
      expect((await take(files, password)).troubles, name).toEqual([]);
    }
  });

  it("knows a 7Z with locked names from a damaged one", () => {
    const locked = (bytes: Uint8Array) => {
      const index = sevenIndex(bytes.subarray(0, SEVEN_HEAD));
      return index !== null && isLockedIndex(bytes.subarray(index.from, index.to), index.crc);
    };
    const bytes = sample("locked-names.7z");
    expect(locked(bytes)).toBe(true);
    expect(locked(sample("zstandard.7z"))).toBe(false);
    const broken = bytes.slice();
    broken[broken.length - 3] = 255 - (broken[broken.length - 3] ?? 0);
    expect(locked(broken)).toBe(false);
    expect(locked(bytes.slice(0, 20))).toBe(false);
  });

  it("gives the files one password opens and names the one it does not", async () => {
    const files = { "a.rar": sample("rar5-two-passwords.rar") };
    const { listing } = await list(files);
    expect(listing?.locked).toBe(true);
    const { texts, troubles } = await take(files, "password");
    expect(troubles).toEqual([{ message: MESSAGES.wrongForFile, path: "d.txt" }]);
    expect(Object.keys(texts).filter((path) => !isTroubled(path, troubles))).toEqual([
      "a.txt",
      "b.txt",
      "c.txt",
    ]);
    const other = await take(files, "password2", "d.txt");
    expect(other.troubles).toEqual([]);
    expect(Object.keys(other.texts)).toEqual(["d.txt"]);
  });

  it("never follows a link, and marks it in the list", async () => {
    const files = { "a.rar": sample("rar5-link.rar") };
    const { listing } = await list(files);
    expect(listing?.files.filter((file) => file.link).map((file) => file.shown)).not.toEqual([]);
    const { texts } = await take(files);
    expect(Object.keys(texts)).toEqual(["file.txt"]);
  });

  it("names a method it cannot unpack", async () => {
    const { troubles } = await take({ "a.7z": sample("zstandard.7z") });
    expect(troubles[0]?.message).toBe(MESSAGES.unsupported);
  });

  it("says when an archive is damaged", async () => {
    const bytes = sample("rar5-files.rar");
    const broken = bytes.slice();
    for (let at = 300; at < 330; at += 1) broken[at] = 255 - (broken[at] ?? 0);
    const { troubles } = await take({ "a.rar": broken });
    expect(troubles.length).toBeGreaterThan(0);
    const cut = await take({ "a.rar": bytes.slice(0, 40) });
    expect(Object.keys(cut.texts)).toEqual([]);
  });

  it("says an archive is cut short, and still gives the files that are whole", async () => {
    const files = { "a.rar": sample("rar5-files.rar").slice(0, 1000) };
    const { listing, troubles } = await list(files);
    expect(listing?.cut).toBe(true);
    expect(listing?.files).toHaveLength(3);
    expect(troubles).toEqual([{ message: MESSAGES.cut, path: null }]);
    const all = await take(files);
    expect(all.troubles).toEqual([
      { message: MESSAGES.cut, path: null },
      { message: MESSAGES.damagedFile, path: "test3.bin" },
    ]);
    const whole = await take({ "a.rar": sample("rar5-files.rar") });
    expect(all.texts["test1.bin"]).toBe(whole.texts["test1.bin"]);
    expect(all.texts["test2.bin"]).toBe(whole.texts["test2.bin"]);
    expect((await list({ "a.rar": sample("rar5-files.rar") })).listing?.cut).toBe(false);
  });

  it("notices in the list that a part is missing", async () => {
    const { troubles } = await list({ "split.part1.rar": sample("split.part1.rar") });
    expect(troubles[0]?.message).toBe(MESSAGES.missingPart);
  });

  it("takes out files whose names look like switches, lists or patterns", async () => {
    const names = ["-y", "@x", "a*b.txt", "abb.txt", "z = q", "फ़ाइल.txt", "in/in.txt"];
    const made = await pack(Object.fromEntries(names.map((name) => [name, `<${name}>`])), "word");
    const files = { "a.7z": made };
    const { listing } = await list(files, "word");
    expect(listing?.files.map((file) => file.path).sort()).toEqual([...names].sort());
    expect(listing?.folders).toBe(1);
    for (const { path } of listing?.files ?? [])
      expect(Object.values((await take(files, "word", path)).texts)).toEqual([`<${path}>`]);
  });

  it("stops an archive that writes more than allowed", async () => {
    const files = { "a.7z": await pack({ "zeros.txt": "0".repeat(3_000_000) }) };
    expect(files["a.7z"].length).toBeLessThan(5_000);
    expect((await take(files, "", undefined, 1_000_000)).stopped).toBe(true);
    expect((await take(files, "", undefined, 3_000_000)).stopped).toBe(false);
  });
});

describe("reading the answers of 7-Zip", () => {
  const block = (lines: string) => ["", "----------", ...lines.split("\n"), ""];

  it("cleans names and tells files of one name apart", () => {
    const listing = readListing(
      block(
        "Path = ../../etc/passwd\nSize = 5\n\nPath = a.txt\nSize = \n\nPath = a.txt\nSize = 7\nEncrypted = +\n\nPath = d\nAttributes = D drwxr-xr-x",
      ),
    );
    const pick = ({ shown, saveAs, size, locked, turn }: Entry) => ({
      shown,
      saveAs,
      size,
      locked,
      turn,
    });
    expect(listing?.files.map(pick)).toEqual([
      { shown: "etc/passwd", saveAs: "passwd", size: 5, locked: false, turn: 0 },
      { shown: "a.txt", saveAs: "a.txt", size: null, locked: false, turn: 0 },
      { shown: "a.txt", saveAs: "a (2).txt", size: 7, locked: true, turn: 1 },
    ]);
    expect(listing).toMatchObject({ folders: 1, bytes: 12, locked: true });
    expect(readListing(["nothing here"])).toBeNull();
  });

  it("refuses too many files before unpacking", () => {
    const base = { files: [], bytes: 0, locked: false, cut: false };
    expect(listingProblem({ ...base, folders: LIMITS.maxEntries })).toBeNull();
    expect(listingProblem({ ...base, folders: LIMITS.maxEntries + 1 })).toBe(MESSAGES.tooMany);
  });

  it("says nothing about a link it could not make", () => {
    const lines = [
      "ERROR: Cannot create hard link : errno=34 : Too many links : /out/b.txt : /out/a.txt",
      "ERROR: Cannot set file attribute : errno=44 : No such file or directory : /out/b.txt",
    ];
    expect(readTroubles(lines)).toEqual([]);
    expect(readTroubles(["ERROR: CRC Failed : Cannot create link.txt"])).toHaveLength(1);
  });

  it("leaves out a damaged file, also when it was the second of its name", () => {
    const troubles = readTroubles(["ERROR: CRC Failed : dir/a : b.txt"]);
    expect(troubles).toEqual([{ message: MESSAGES.damagedFile, path: "dir/a : b.txt" }]);
    expect(isTroubled("dir/a : b.txt", troubles)).toBe(true);
    expect(isTroubled("dir/a : b_1.txt", troubles)).toBe(true);
    expect(isTroubled("dir/a : c.txt", troubles)).toBe(false);
  });
});
