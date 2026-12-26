// What the tools that open a visitor's picture ask before they decode it (ADR 0099): is it a kind the
// browser draws, is the file small enough, and are there few enough pixels. Pure: no DOM, no Node.

/** The most pixels opened: 50 megapixels, near 200 MB of memory once decoded. */
export const MAX_PICTURE_PIXELS = 50_000_000;
export const MAX_PICTURE_BYTES = 50 * 1024 * 1024;

export const PICTURE_INPUTS = {
  "image/jpeg": { label: "JPG", extension: "jpg" },
  "image/png": { label: "PNG", extension: "png" },
  "image/webp": { label: "WebP", extension: "webp" },
} as const;
export type PictureInput = keyof typeof PICTURE_INPUTS;

/** For the `accept` of a file input. */
export const PICTURE_ACCEPT = "image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp";

export const PICTURE_MESSAGES = {
  notAPicture: "This file is not a JPG, PNG or WebP picture.",
  tooLarge: (limit: string) => `This file is larger than ${limit}.`,
  unreadable: "This picture could not be read. It may be damaged.",
  tooManyPixels: "This picture has more than 50 megapixels, more than the browser can hold.",
} as const;

/** The kind of a file, by its media type or, when the browser gave none, by its name. */
export function pictureInputOf(file: { name: string; type: string }): PictureInput | null {
  if (file.type in PICTURE_INPUTS) return file.type as PictureInput;
  if (file.type !== "") return null;
  const ending = /\.([a-z]+)$/i.exec(file.name)?.[1]?.toLowerCase();
  if (ending === "jpg" || ending === "jpeg") return "image/jpeg";
  if (ending === "png") return "image/png";
  return ending === "webp" ? "image/webp" : null;
}

/** What is wrong with a file before it is read, or null. */
export function checkPicture(
  file: { name: string; type: string; size: number },
  maxBytes: number = MAX_PICTURE_BYTES,
): string | null {
  if (!pictureInputOf(file)) return PICTURE_MESSAGES.notAPicture;
  return file.size > maxBytes ? PICTURE_MESSAGES.tooLarge(formatBytes(maxBytes)) : null;
}

export const fewEnoughPixels = (width: number, height: number) =>
  width > 0 && height > 0 && width * height <= MAX_PICTURE_PIXELS;

/** Bytes as a person reads them, in steps of 1,024: `980 bytes`, `612 KB`, `2.4 MB`. */
export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} ${bytes === 1 ? "byte" : "bytes"}`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb < 10 ? kb.toFixed(1) : Math.round(kb)} KB`;
  const mb = kb / 1024;
  return `${mb < 10 ? mb.toFixed(1) : Math.round(mb)} MB`;
}

/** The name of a file without its ending, for naming what is made from it. */
export const baseName = (name: string) => name.replace(/\.[^.]+$/, "").trim() || "picture";

/**
 * A picture made smaller by averaging: every pixel of the result is the mean of the area it covers, so
 * thin lines fade instead of breaking up. RGBA in; RGBA out, with colours weighted by their alpha.
 */
export function shrinkPixels(
  data: ArrayLike<number>,
  width: number,
  height: number,
  toWidth: number,
  toHeight: number,
): Uint8ClampedArray<ArrayBuffer> {
  const out = new Uint8ClampedArray(toWidth * toHeight * 4);
  for (let row = 0; row < toHeight; row++) {
    const top = (row * height) / toHeight;
    const bottom = ((row + 1) * height) / toHeight;
    for (let column = 0; column < toWidth; column++) {
      const left = (column * width) / toWidth;
      const right = ((column + 1) * width) / toWidth;
      let [red, green, blue, alpha, area] = [0, 0, 0, 0, 0];
      for (let y = Math.floor(top); y < bottom; y++) {
        const high = Math.min(y + 1, bottom) - Math.max(y, top);
        for (let x = Math.floor(left); x < right; x++) {
          const part = high * (Math.min(x + 1, right) - Math.max(x, left));
          const at = (y * width + x) * 4;
          const seen = part * (data[at + 3] ?? 0);
          red += (data[at] ?? 0) * seen;
          green += (data[at + 1] ?? 0) * seen;
          blue += (data[at + 2] ?? 0) * seen;
          alpha += seen;
          area += part;
        }
      }
      const at = (row * toWidth + column) * 4;
      if (alpha > 0) {
        out[at] = red / alpha;
        out[at + 1] = green / alpha;
        out[at + 2] = blue / alpha;
      }
      out[at + 3] = area > 0 ? alpha / area : 0;
    }
  }
  return out;
}
