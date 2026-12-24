import { describe, expect, it } from "vitest";
import { pictureFacts } from "./picture-facts";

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
