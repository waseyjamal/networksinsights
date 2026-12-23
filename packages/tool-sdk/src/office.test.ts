import { describe, expect, it } from "vitest";
import { type InflateClass, OfficeError, openOffice, sniffOffice } from "./office";
import { crc32 } from "./zip";

/** Stands in for fflate's inflater: these files are "packed" by repeating one byte. */
class Repeat {
  private readonly give: (chunk: Uint8Array) => void;
  constructor(give: (chunk: Uint8Array) => void) {
    this.give = give;
  }
  push(chunk: Uint8Array) {
    for (const byte of chunk) this.give(new Uint8Array(100).fill(byte));
  }
}
const inflate: InflateClass = Repeat;

interface Part {
  name: string;
  data: Uint8Array;
  method?: number;
  flags?: number;
  size?: number;
  crc?: number;
}

/** A ZIP written by hand, so that its index can lie. */
function zip(parts: Part[]): Uint8Array {
  const out: number[] = [];
  const index: number[] = [];
  const u16 = (to: number[], ...values: number[]) => {
    for (const value of values) to.push(value & 255, (value >> 8) & 255);
  };
  const u32 = (to: number[], ...values: number[]) => {
    for (const value of values) u16(to, value & 0xffff, value >>> 16);
  };
  for (const {
    name,
    data,
    method = 0,
    flags = 0,
    size = data.length,
    crc = crc32(data),
  } of parts) {
    const letters = [...name].map((char) => char.charCodeAt(0));
    const at = out.length;
    u32(out, 0x04034b50);
    u16(out, 20, flags, method, 0, 0);
    u32(out, crc, data.length, size);
    u16(out, letters.length, 0);
    out.push(...letters, ...data);
    u32(index, 0x02014b50);
    u16(index, 20, 20, flags, method, 0, 0);
    u32(index, crc, data.length, size);
    u16(index, letters.length, 0, 0, 0, 0);
    u32(index, 0, at);
    index.push(...letters);
  }
  const end: number[] = [];
  u32(end, 0x06054b50);
  u16(end, 0, 0, parts.length, parts.length);
  u32(end, index.length, out.length);
  u16(end, 0);
  return Uint8Array.from([...out, ...index, ...end]);
}

const bytesOf = (text: string) => Uint8Array.from([...text].map((char) => char.charCodeAt(0)));
const LIMITS = { maxEntries: 5, maxUnpackedBytes: 1000 };
const problem = (run: () => unknown) => {
  try {
    run();
  } catch (caught) {
    return caught instanceof OfficeError ? caught.problem : caught;
  }
  return "none";
};

describe("openOffice", () => {
  it("unpacks a part when it is asked for, by any spelling of its path", () => {
    const file = openOffice(
      zip([
        { name: "xl/workbook.xml", data: bytesOf("<a/>") },
        { name: "xl\\media\\one.png", data: Uint8Array.of(1, 2) },
        {
          name: "b.xml",
          data: Uint8Array.of(65),
          method: 8,
          size: 100,
          crc: crc32(new Uint8Array(100).fill(65)),
        },
      ]),
      LIMITS,
      inflate,
    );
    expect(file.names).toEqual(["xl/workbook.xml", "xl/media/one.png", "b.xml"]);
    expect(file.text("XL/Workbook.xml")).toBe("<a/>");
    expect(file.bytes("xl/media/one.png")).toEqual(Uint8Array.of(1, 2));
    expect(file.text("b.xml")).toBe("A".repeat(100));
    // A picture is never read as text, and a part that is not there is null.
    expect(file.text("xl/media/one.png")).toBeNull();
    expect(file.bytes("nothing")).toBeNull();
  });

  it("refuses what is not a package, with a code for each reason", () => {
    const part = { name: "a.xml", data: bytesOf("x") };
    expect(problem(() => openOffice(bytesOf("hello, I am text"), LIMITS, inflate))).toBe("notZip");
    const ole = Uint8Array.of(0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0);
    expect(sniffOffice(ole)).toBe("ole");
    expect(problem(() => openOffice(ole, LIMITS, inflate))).toBe("protected");
    expect(problem(() => openOffice(zip([{ ...part, flags: 1 }]), LIMITS, inflate))).toBe(
      "encrypted",
    );
    const many = Array.from({ length: 6 }, (_, i) => ({ ...part, name: `${i}.xml` }));
    expect(problem(() => openOffice(zip(many), LIMITS, inflate))).not.toBe("none");
    const large = { ...part, method: 8, size: 1001 };
    expect(problem(() => openOffice(zip([large]), LIMITS, inflate))).not.toBe("none");
    expect(problem(() => openOffice(zip([part]).slice(0, -30), LIMITS, inflate))).not.toBe("none");
  });

  it("stops a part that unpacks to more than it declares, and finds a changed one", () => {
    const read = (part: Part) =>
      problem(() => openOffice(zip([part]), LIMITS, inflate).bytes(part.name));
    expect(read({ name: "a", data: Uint8Array.of(1, 1, 1), method: 8, size: 150 })).toBe("bomb");
    expect(read({ name: "a", data: Uint8Array.of(1), method: 8, size: 150 })).toBe("damaged");
    expect(read({ name: "a", data: Uint8Array.of(1), crc: 5 })).toBe("damaged");
  });
});
