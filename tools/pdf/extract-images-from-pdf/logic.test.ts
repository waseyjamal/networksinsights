import { crc32 } from "@networksinsights/tool-sdk/zip";
import { unzlibSync, zlibSync } from "fflate";
import { describe, expect, it } from "vitest";
import {
  checkFile,
  encodePng,
  fromBgra,
  imageNames,
  isOpaque,
  isTiny,
  jpegFrame,
  keepsJpeg,
  LIMITS,
  MESSAGES,
  type Pixels,
  zipName,
} from "./logic";

/** The head of a JPEG: an APP0 block, then a frame header. */
function jpeg(width: number, height: number, channels: number, marker = 0xc0): Uint8Array {
  const frame = [
    0xff,
    marker,
    0,
    8 + channels * 3,
    8,
    height >> 8,
    height & 255,
    width >> 8,
    width & 255,
    channels,
  ];
  return Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0, 4, 1, 2, ...frame, ...new Array(20).fill(0)]);
}

describe("files", () => {
  it("takes one PDF up to 100 MB", () => {
    expect(checkFile({ name: "a.pdf", type: "application/pdf", size: 5 })).toBeNull();
    expect(checkFile({ name: "a.PDF", type: "", size: 5 })).toBeNull();
    expect(checkFile({ name: "a.pdf", type: "", size: LIMITS.maxInputBytes + 1 })).toMatch(
      "100 MB",
    );
    expect(checkFile({ name: "a.jpg", type: "image/jpeg", size: 5 })).toBe(MESSAGES.notAPdf);
  });

  it("names pictures by page, counting on each page", () => {
    const images = [
      { page: 1, type: "jpg" },
      { page: 3, type: "png" },
      { page: 3, type: "jpg" },
    ] as const;
    expect(imageNames("My report.pdf", images)).toEqual([
      "My report-page-1-image-1.jpg",
      "My report-page-3-image-1.png",
      "My report-page-3-image-2.jpg",
    ]);
    expect(zipName(".pdf")).toBe("document-images.zip");
  });

  it("calls a picture tiny only when it is small both ways", () => {
    expect(isTiny({ width: 32, height: 63 })).toBe(true);
    expect(isTiny({ width: 32, height: 64 })).toBe(false);
  });
});

describe("JPEG as it is stored", () => {
  it("reads the size of baseline and progressive files", () => {
    expect(jpegFrame(jpeg(3000, 2000, 3))).toEqual({ width: 3000, height: 2000, channels: 3 });
    expect(jpegFrame(jpeg(300, 20, 1, 0xc2))).toEqual({ width: 300, height: 20, channels: 1 });
    expect(jpegFrame(Uint8Array.of(1, 2, 3))).toBeNull();
    expect(jpegFrame(jpeg(3, 2, 3).slice(0, 12))).toBeNull();
  });

  it("keeps grey and RGB, and nothing that would open wrong", () => {
    const size = { width: 300, height: 200 };
    const rgb = jpeg(300, 200, 3);
    expect(keepsJpeg(["DCTDecode"], 2, rgb, size)).toBe(true);
    expect(keepsJpeg(["DCTDecode"], 7, jpeg(300, 200, 1), size)).toBe(true);
    expect(keepsJpeg(["DCTDecode"], 3, jpeg(300, 200, 4), size)).toBe(false);
    expect(keepsJpeg(["DCTDecode"], 7, jpeg(300, 200, 4), size)).toBe(false);
    // Packed once more, another format, or a spot colour (9 is Separation).
    expect(keepsJpeg(["FlateDecode", "DCTDecode"], 2, rgb, size)).toBe(false);
    expect(keepsJpeg(["JPXDecode"], 2, rgb, size)).toBe(false);
    expect(keepsJpeg(["DCTDecode"], 9, jpeg(300, 200, 1), size)).toBe(false);
    expect(keepsJpeg(["DCTDecode"], 2, rgb, { width: 299, height: 200 })).toBe(false);
  });
});

/** Reads a PNG back: checks its chunks and undoes the row filters. */
function decode(png: Uint8Array) {
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
  expect([...png.subarray(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  let data = new Uint8Array(0);
  const names: string[] = [];
  let [width, height, colorType] = [0, 0, 0];
  for (let at = 8; at < png.length; ) {
    const length = view.getUint32(at);
    const name = String.fromCharCode(...png.subarray(at + 4, at + 8));
    names.push(name);
    expect(view.getUint32(at + 8 + length)).toBe(crc32(png.subarray(at + 4, at + 8 + length)));
    if (name === "IHDR") {
      width = view.getUint32(at + 8);
      height = view.getUint32(at + 12);
      expect(png[at + 16]).toBe(8);
      colorType = png[at + 17] ?? 0;
    }
    if (name === "IDAT") data = unzlibSync(png.subarray(at + 8, at + 8 + length));
    at += length + 12;
  }
  expect(names).toEqual(["IHDR", "IDAT", "IEND"]);
  const channels = { 0: 1, 2: 3, 4: 2, 6: 4 }[colorType] ?? 0;
  const line = width * channels;
  const out = new Uint8Array(line * height);
  for (let y = 0; y < height; y++) {
    const filter = data[y * (line + 1)] ?? 0;
    for (let i = 0; i < line; i++) {
      const a = i >= channels ? (out[y * line + i - channels] ?? 0) : 0;
      const b = y > 0 ? (out[(y - 1) * line + i] ?? 0) : 0;
      const c = i >= channels && y > 0 ? (out[(y - 1) * line + i - channels] ?? 0) : 0;
      const p = a + b - c;
      const [pa, pb, pc] = [Math.abs(p - a), Math.abs(p - b), Math.abs(p - c)];
      const paeth = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      const add = { 0: 0, 1: a, 2: b, 4: paeth }[filter] ?? Number.NaN;
      out[y * line + i] = (data[y * (line + 1) + 1 + i] ?? 0) + add;
    }
  }
  return { width, height, colorType, data: out };
}

/** 37 by 23 pixels with smooth and rough parts; `alpha` and `color` say which channels vary. */
function sample(color: boolean, alpha: boolean): Pixels {
  const [width, height] = [37, 23];
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    const [x, y] = [i % width, Math.floor(i / width)];
    const value = y < 10 ? x * 6 : (i * 7919) % 251;
    data.set(
      [value, color ? y * 11 : value, color ? 255 - value : value, alpha ? (x * 9) % 256 : 255],
      i * 4,
    );
  }
  return { width, height, data };
}

describe("PNG", () => {
  const encode = (pixels: Pixels) => decode(encodePng(pixels, (bytes) => zlibSync(bytes)));

  it.each([
    [true, true, 6, [0, 1, 2, 3]],
    [true, false, 2, [0, 1, 2]],
    [false, true, 4, [0, 3]],
    [false, false, 0, [0]],
  ])("writes every pixel exactly (color %s, alpha %s)", (color, alpha, colorType, kept) => {
    const pixels = sample(color, alpha);
    const back = encode(pixels);
    expect([back.width, back.height, back.colorType]).toEqual([37, 23, colorType]);
    const wanted = [];
    for (let at = 0; at < pixels.data.length; at += 4)
      for (const channel of kept) wanted.push(pixels.data[at + channel]);
    expect([...back.data]).toEqual(wanted);
  });

  it("turns PDFium's rows around, padding left out", () => {
    const row = [3, 2, 1, 9, 6, 5, 4, 8, 0, 0, 0, 0];
    const see = fromBgra(Uint8Array.from([...row, ...row]), 2, 2, 12, true);
    expect([...see.data.subarray(0, 8)]).toEqual([1, 2, 3, 9, 4, 5, 6, 8]);
    expect(isOpaque(see)).toBe(false);
    expect(isOpaque(fromBgra(Uint8Array.from([...row, ...row]), 2, 2, 12, false))).toBe(true);
  });
});
