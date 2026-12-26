// Opening a visitor's picture in the page (ADR 0099): checked before it is decoded, turned upright by
// the browser, and given back as a bitmap or as pixels. Import it from "@ui".

import {
  checkPicture,
  fewEnoughPixels,
  PICTURE_MESSAGES,
} from "@networksinsights/tool-sdk/picture-input";

/** A picture that cannot be used, with a message for the visitor. */
export class PictureError extends Error {}

/** The picture of a file. Close the bitmap when it is no longer needed. */
export async function openPicture(file: File): Promise<ImageBitmap> {
  const refused = checkPicture(file);
  if (refused) throw new PictureError(refused);
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new PictureError(PICTURE_MESSAGES.unreadable);
  }
  if (!fewEnoughPixels(bitmap.width, bitmap.height)) {
    bitmap.close();
    throw new PictureError(PICTURE_MESSAGES.tooManyPixels);
  }
  return bitmap;
}

/** The pixels of a picture, drawn smaller when a side is longer than `most`. */
export function pictureData(bitmap: ImageBitmap, most: number): ImageData {
  const scale = Math.min(1, most / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) throw new PictureError(PICTURE_MESSAGES.unreadable);
  context.imageSmoothingQuality = "high";
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  return context.getImageData(0, 0, canvas.width, canvas.height);
}
