import { describe, expect, it } from "vitest";
import { fullSize, openedSmaller, pictureFacts, smallerNote } from "./picture-facts";

const bytes = (...parts: (string | number[])[]) =>
  Uint8Array.from([
    ...parts.flatMap((part) =>
      typeof part === "string" ? [...part].map((c) => c.charCodeAt(0)) : part,
    ),
    ...new Array<number>(30).fill(0),
  ]);

describe("pictureFacts", () => {
  it("reads the kind and size of each format", () => {
    const png = bytes(
      [0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10, 0, 0, 0, 13],
      "IHDR",
      [0, 0, 1, 0, 0, 0, 0, 80],
    );
    expect(pictureFacts(png)).toEqual({ kind: "png", width: 256, height: 80 });
    expect(pictureFacts(bytes("GIF89a", [10, 0, 20, 0]))).toEqual({
      kind: "gif",
      width: 10,
      height: 20,
    });
    // A JPEG with an application segment before its frame header.
    const jpeg = bytes([0xff, 0xd8, 0xff, 0xe0, 0, 4, 1, 1, 0xff, 0xc2, 0, 17, 8, 0, 50, 1, 0]);
    expect(pictureFacts(jpeg)).toEqual({ kind: "jpeg", width: 256, height: 50 });
    const webp = bytes(
      "RIFF",
      [0, 0, 0, 0],
      "WEBPVP8X",
      [10, 0, 0, 0, 0, 0, 0, 0, 99, 0, 0, 49, 0, 0],
    );
    expect(pictureFacts(webp)).toEqual({ kind: "webp", width: 100, height: 50 });
    expect(pictureFacts(bytes('<?xml version="1.0"?><svg viewBox="0 0 40 20">'))).toEqual({
      kind: "svg",
      width: 40,
      height: 20,
    });
  });

  it("knows nothing of other files, and of broken ones", () => {
    expect(pictureFacts(bytes("%PDF-1.7"))).toBeNull();
    expect(pictureFacts(new Uint8Array(3))).toBeNull();
    expect(pictureFacts(bytes([0xff, 0xd8, 0xff, 0xff, 0xff]))).toBeNull();
  });
});

describe("a picture the browser opened smaller", () => {
  const facts = { kind: "jpeg", width: 8160, height: 6120 } as const;

  it("gives the size in the file, turned the way the photo was opened", () => {
    expect(fullSize(facts, { width: 6120, height: 4590 })).toEqual({ width: 8160, height: 6120 });
    expect(fullSize(facts, { width: 4590, height: 6120 })).toEqual({ width: 6120, height: 8160 });
  });

  it("says nothing when it was opened whole, upright or turned, or cannot be read", () => {
    expect(fullSize(facts, { width: 8160, height: 6120 })).toBeNull();
    expect(fullSize(facts, { width: 6120, height: 8160 })).toBeNull();
    expect(fullSize(null, { width: 10, height: 10 })).toBeNull();
    expect(fullSize({ kind: "svg", width: 900, height: 900 }, { width: 9, height: 9 })).toBeNull();
  });

  it("reads the file itself, and an unreadable one is not an error", async () => {
    // 256 by 50 pixels.
    const jpeg = bytes([0xff, 0xd8, 0xff, 0xe0, 0, 4, 1, 1, 0xff, 0xc2, 0, 17, 8, 0, 50, 1, 0]);
    const file = {
      slice: (start: number, end: number) => ({
        arrayBuffer: async () => jpeg.slice(start, end).buffer,
      }),
    };
    expect(await openedSmaller(file, { width: 256, height: 50 })).toBeNull();
    expect(await smallerNote(file, { width: 256, height: 50 })).toBeNull();
    expect(await smallerNote(file, { width: 128, height: 25 })).toBe(
      "This photo is 256 × 50 pixels, but your browser opened it at only 128 × 25, so the result is made from that smaller picture. A computer usually opens it whole.",
    );
    const gone = { slice: () => ({ arrayBuffer: () => Promise.reject(new Error("gone")) }) };
    expect(await openedSmaller(gone, { width: 1, height: 1 })).toBeNull();
  });
});
