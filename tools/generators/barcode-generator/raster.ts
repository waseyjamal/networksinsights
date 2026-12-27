// A finished barcode as a grey picture and as a PNG file. The bars land on whole pixels, so their
// edges are sharp and every bar has its exact width; the letters are outlines, filled with soft
// edges. Written here because a canvas cannot draw in every browser's worker, and cannot write the
// resolution into the file. Pure: the packing (zlib) is handed in.

import { crc32 } from "@networksinsights/tool-sdk/zip";
import type { Rect } from "./drawing";

export interface Raster {
  width: number;
  height: number;
  /** 0 is black, 255 is white. */
  pixels: Uint8Array;
}

/** Closed outlines as points: [x0, y0, x1, y1, …], in pixels. */
export type Outline = readonly number[];

export function blankRaster(width: number, height: number): Raster {
  return { width, height, pixels: new Uint8Array(width * height).fill(255) };
}

/** Fills boxes whose edges are rounded to whole pixels. */
export function fillBoxes(raster: Raster, boxes: readonly Rect[]): void {
  for (const { x, y, width, height } of boxes) {
    const [left, right] = [Math.round(x), Math.round(x + width)];
    const [top, bottom] = [Math.max(0, Math.round(y)), Math.round(y + height)];
    for (let row = top; row < Math.min(bottom, raster.height); row++)
      raster.pixels.fill(
        0,
        row * raster.width + Math.max(0, left),
        row * raster.width + Math.min(raster.width, right),
      );
  }
}

/** Lines through every pixel row, and steps in every pixel, that decide how dark an edge is. */
const FINE = 4;

/** Fills outlines black where they wind around a point (the non-zero rule fonts are drawn with). */
export function fillOutlines(raster: Raster, outlines: readonly Outline[]): void {
  const { width, height, pixels } = raster;
  // Where each line through the picture meets an edge, and which way the edge goes there.
  const lines = new Map<number, [number, number][]>();
  for (const outline of outlines) {
    const count = outline.length;
    for (let i = 0; i < count; i += 2) {
      const x0 = outline[i] ?? 0;
      const y0 = (outline[i + 1] ?? 0) * FINE - 0.5;
      const x1 = outline[(i + 2) % count] ?? 0;
      const y1 = (outline[(i + 3) % count] ?? 0) * FINE - 0.5;
      const turn = y1 > y0 ? 1 : -1;
      const last = Math.min(height * FINE, Math.ceil(Math.max(y0, y1)));
      for (let line = Math.max(0, Math.ceil(Math.min(y0, y1))); line < last; line++) {
        const hit: [number, number] = [x0 + ((line - y0) / (y1 - y0)) * (x1 - x0), turn];
        const hits = lines.get(line);
        if (hits) hits.push(hit);
        else lines.set(line, [hit]);
      }
    }
  }
  const rows = new Set([...lines.keys()].map((line) => Math.floor(line / FINE)));
  const cover = new Float32Array(width);
  for (const row of rows) {
    cover.fill(0);
    for (let step = 0; step < FINE; step++) {
      const hits = (lines.get(row * FINE + step) ?? []).sort((a, b) => a[0] - b[0]);
      let winding = 0;
      for (const [index, [x, turn]] of hits.entries()) {
        winding += turn;
        const next = hits[index + 1];
        if (winding !== 0 && next) spread(cover, x, next[0]);
      }
    }
    for (let x = 0; x < width; x++) {
      const ink = Math.min(1, (cover[x] ?? 0) / FINE);
      if (ink > 0) {
        const at = row * width + x;
        pixels[at] = Math.round((pixels[at] ?? 255) * (1 - ink));
      }
    }
  }
}

/** Adds how much of each pixel lies between two places on a line. */
function spread(cover: Float32Array, from: number, to: number): void {
  const start = Math.max(0, from);
  const end = Math.min(cover.length, to);
  for (let x = Math.floor(start); x < end; x++)
    cover[x] = (cover[x] ?? 0) + Math.min(x + 1, end) - Math.max(x, start);
}

/** The raster as a grey PNG file that says how many pixels go into a metre. */
export function writePng(raster: Raster, dpi: number, pack: (data: Uint8Array) => Uint8Array) {
  const { width, height, pixels } = raster;
  // Each row is stored as its difference from the one above ("Up"): most bars rows become zeros.
  const rows = new Uint8Array((width + 1) * height);
  for (let y = 0; y < height; y++) {
    const to = y * (width + 1);
    rows[to] = 2;
    for (let x = 0; x < width; x++)
      rows[to + 1 + x] =
        (pixels[y * width + x] ?? 0) - (y > 0 ? (pixels[(y - 1) * width + x] ?? 0) : 0);
  }
  const perMetre = Math.round(dpi / 0.0254);
  const header = [...u32(width), ...u32(height), 8, 0, 0, 0, 0];
  const parts = [
    Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a),
    chunk("IHDR", Uint8Array.from(header)),
    chunk("pHYs", Uint8Array.from([...u32(perMetre), ...u32(perMetre), 1])),
    chunk("IDAT", pack(rows)),
    chunk("IEND", new Uint8Array(0)),
  ];
  const file = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) {
    file.set(part, at);
    at += part.length;
  }
  return file;
}

const u32 = (value: number) => [
  (value >>> 24) & 255,
  (value >>> 16) & 255,
  (value >>> 8) & 255,
  value & 255,
];

function chunk(name: string, data: Uint8Array): Uint8Array {
  const body = new Uint8Array(4 + data.length);
  for (let i = 0; i < 4; i++) body[i] = name.charCodeAt(i);
  body.set(data, 4);
  const out = new Uint8Array(12 + data.length);
  out.set(u32(data.length), 0);
  out.set(body, 4);
  out.set(u32(crc32(body) >>> 0), 8 + data.length);
  return out;
}
