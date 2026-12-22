import { describe, expect, it } from "vitest";
import {
  checkArchive,
  crc32,
  dataOffset,
  decodeName,
  locateDirectory,
  readDirectory,
  type ZipRecord,
} from "./zip";

// Web APIs every runtime has; the SDK compiles against plain ES, so they are declared here.
declare const TextEncoder: new () => { encode(text: string): Uint8Array };
declare const TextDecoder: new () => { decode(bytes: Uint8Array): string };

interface Entry {
  name: string;
  data?: string;
  flags?: number;
  method?: number;
  /** The size the directory declares, when it should lie. */
  declared?: number;
}

const le16 = (n: number) => [n & 0xff, (n >>> 8) & 0xff];
const le32 = (n: number) => [n & 0xff, (n >>> 8) & 0xff, (n >>> 16) & 0xff, (n >>> 24) & 0xff];

/** A stored (uncompressed) ZIP, written byte by byte, so these tests need no ZIP library. */
function makeZip(entries: Entry[], options: { comment?: string } = {}): Uint8Array {
  const encoder = new TextEncoder();
  const locals: number[] = [];
  const central: number[] = [];
  for (const entry of entries) {
    const name = [...encoder.encode(entry.name)];
    const data = [...encoder.encode(entry.data ?? "")];
    const crc = crc32(new Uint8Array(data));
    const flags = (entry.flags ?? 0) | 0x0800;
    const size = entry.declared ?? data.length;
    const offset = locals.length;
    locals.push(...le32(0x04034b50), ...le16(20), ...le16(flags), ...le16(entry.method ?? 0));
    locals.push(...le32(0), ...le32(crc), ...le32(data.length), ...le32(data.length));
    locals.push(...le16(name.length), ...le16(0), ...name, ...data);
    central.push(...le32(0x02014b50), ...le16(0x031e), ...le16(20), ...le16(flags));
    central.push(...le16(entry.method ?? 0), ...le32(0), ...le32(crc), ...le32(data.length));
    central.push(...le32(size), ...le16(name.length), ...le16(0), ...le16(0), ...le16(0));
    central.push(...le16(0), ...le32(0o100644 << 16), ...le32(offset), ...name);
  }
  const comment = [...encoder.encode(options.comment ?? "")];
  const end = [
    ...le32(0x06054b50),
    ...le16(0),
    ...le16(0),
    ...le16(entries.length),
    ...le16(entries.length),
    ...le32(central.length),
    ...le32(locals.length),
    ...le16(comment.length),
    ...comment,
  ];
  return new Uint8Array([...locals, ...central, ...end]);
}

function records(zip: Uint8Array): ZipRecord[] {
  const located = locateDirectory(zip, zip.length);
  if (!located.ok) throw new Error(located.problem);
  const { offset, size, entries } = located.directory;
  const parsed = readDirectory(zip.subarray(offset, offset + size), entries);
  if (!parsed.ok) throw new Error(parsed.problem);
  return parsed.records;
}

describe("reading a ZIP's index", () => {
  it("lists every entry with its sizes and names, past a comment", () => {
    const zip = makeZip(
      [
        { name: "word/document.xml", data: "<w:document/>" },
        { name: "नोट.txt", data: "hi" },
      ],
      { comment: "made by hand" },
    );
    const list = records(zip);
    expect(list.map((record) => decodeName(record))).toEqual(["word/document.xml", "नोट.txt"]);
    expect(list[0]?.uncompressedSize).toBe(13);
    const header = zip.subarray(list[1]?.localHeaderOffset ?? 0);
    const start = dataOffset(header, list[1]?.localHeaderOffset ?? 0);
    expect(new TextDecoder().decode(zip.subarray(start ?? 0, (start ?? 0) + 2))).toBe("hi");
  });

  it("names what is wrong with a file that is not a usable ZIP", () => {
    expect(locateDirectory(new TextEncoder().encode("%PDF-1.7 not a zip"), 18)).toEqual({
      ok: false,
      problem: "notZip",
    });
    const zip = makeZip([{ name: "a.txt", data: "a" }]);
    const damaged = zip.slice();
    damaged.set(le32(0x12345678), zip.length - 22 - 46 - 5);
    const located = locateDirectory(damaged, damaged.length);
    if (!located.ok) throw new Error(located.problem);
    const { offset, size } = located.directory;
    expect(readDirectory(damaged.subarray(offset, offset + size), 1)).toEqual({
      ok: false,
      problem: "damaged",
    });
    const zip64 = zip.slice();
    zip64.set(le16(0xffff), zip.length - 22 + 10);
    expect(locateDirectory(zip64, zip64.length)).toEqual({ ok: false, problem: "zip64" });
  });

  it("reads a name that is not marked UTF-8 as code page 437", () => {
    expect(
      decodeName({
        nameBytes: new Uint8Array([0x63, 0x61, 0x66, 0x82]),
        utf8: false,
        unicodeName: null,
      }),
    ).toBe("café");
  });

  it("computes the standard CRC-32", () => {
    expect(crc32(new TextEncoder().encode("123456789"))).toBe(0xcbf43926);
  });
});

describe("checkArchive", () => {
  const limits = { maxEntries: 3, maxUnpackedBytes: 100 };

  it("allows an archive within its limits and says what it unpacks to", () => {
    expect(checkArchive(records(makeZip([{ name: "a", data: "12345" }])), limits)).toEqual({
      ok: true,
      unpackedBytes: 5,
    });
  });

  it("refuses too many entries, any encrypted entry and too many declared bytes", () => {
    const four = makeZip(["a", "b", "c", "d"].map((name) => ({ name })));
    expect(checkArchive(records(four), limits)).toEqual({
      ok: false,
      problem: "tooMany",
      entries: 4,
    });
    expect(checkArchive(records(makeZip([{ name: "a", flags: 1 }])), limits)).toMatchObject({
      problem: "encrypted",
    });
    expect(checkArchive(records(makeZip([{ name: "a", method: 99 }])), limits)).toMatchObject({
      problem: "encrypted",
    });
    expect(checkArchive(records(makeZip([{ name: "a", declared: 101 }])), limits)).toEqual({
      ok: false,
      problem: "tooBig",
      unpackedBytes: 101,
    });
  });
});
