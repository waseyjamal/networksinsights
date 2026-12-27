// What a picture file is and how large, from its first bytes, without decoding it (ADR 0094). E-books
// and emails are laid out from these sizes before any picture is drawn. Pure: no DOM, no Node.

export type PictureKind = "png" | "jpeg" | "gif" | "webp" | "bmp" | "svg";
export interface PictureFacts {
  kind: PictureKind;
  /** Pixels; for an SVG, the size it asks for. */
  width: number;
  height: number;
}

export const PICTURE_TYPES: Readonly<Record<PictureKind, string>> = {
  png: "image/png",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  bmp: "image/bmp",
  svg: "image/svg+xml",
};

const word = (bytes: Uint8Array, at: number, length: number) =>
  String.fromCharCode(...bytes.subarray(at, at + length));

function jpegSize(bytes: Uint8Array): { width: number; height: number } | null {
  let at = 2;
  while (at + 9 < bytes.length) {
    if (bytes[at] !== 0xff) {
      at++;
      continue;
    }
    const marker = bytes[at + 1] ?? 0;
    // Fill bytes, and markers that stand alone.
    if (marker === 0xff || marker === 0 || marker === 1 || (marker >= 0xd0 && marker <= 0xd8)) {
      at += marker === 0xff ? 1 : 2;
      continue;
    }
    const u16 = (from: number) => ((bytes[from] ?? 0) << 8) | (bytes[from + 1] ?? 0);
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker))
      return { width: u16(at + 7), height: u16(at + 5) };
    if (marker === 0xda || marker === 0xd9) return null;
    at += 2 + Math.max(2, u16(at + 2));
  }
  return null;
}

/** The kind and size of a picture, or null when it is none of the kinds browsers draw. */
export function pictureFacts(bytes: Uint8Array): PictureFacts | null {
  if (bytes.length < 16) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const made = (kind: PictureKind, width: number, height: number): PictureFacts | null =>
    width > 0 && height > 0 ? { kind, width, height } : null;
  if (view.getUint32(0) === 0x89504e47 && bytes.length >= 24)
    return made("png", view.getUint32(16), view.getUint32(20));
  if (bytes[0] === 0xff && bytes[1] === 0xd8) {
    const size = jpegSize(bytes);
    return size && made("jpeg", size.width, size.height);
  }
  if (word(bytes, 0, 4) === "GIF8")
    return made("gif", view.getUint16(6, true), view.getUint16(8, true));
  if (word(bytes, 0, 2) === "BM" && bytes.length >= 26)
    return made("bmp", Math.abs(view.getInt32(18, true)), Math.abs(view.getInt32(22, true)));
  if (word(bytes, 0, 4) === "RIFF" && word(bytes, 8, 4) === "WEBP" && bytes.length >= 30) {
    const form = word(bytes, 12, 4);
    if (form === "VP8 ")
      return made("webp", view.getUint16(26, true) & 0x3fff, view.getUint16(28, true) & 0x3fff);
    if (form === "VP8L") {
      const bits = view.getUint32(21, true);
      return made("webp", (bits & 0x3fff) + 1, ((bits >> 14) & 0x3fff) + 1);
    }
    if (form === "VP8X") {
      const three = (at: number) => view.getUint16(at, true) | ((bytes[at + 2] ?? 0) << 16);
      return made("webp", three(24) + 1, three(27) + 1);
    }
    return null;
  }
  const head = word(bytes, 0, Math.min(2000, bytes.length));
  const svg = /<svg\b[^>]*>/i.exec(head)?.[0];
  if (svg) {
    const size = (name: string) =>
      Number.parseFloat(
        new RegExp(`\\s${name}\\s*=\\s*["']([\\d.]+)(?:px)?["']`, "i").exec(svg)?.[1] ?? "",
      );
    const box = /viewBox\s*=\s*["']([^"']+)["']/i
      .exec(svg)?.[1]
      ?.trim()
      .split(/[\s,]+/)
      .map(Number);
    const width = size("width") || box?.[2] || 300;
    const height = size("height") || box?.[3] || 150;
    return made("svg", width, height);
  }
  return null;
}
