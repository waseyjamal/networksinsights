// fontkit's Indic shaper uses regenerator-runtime's generators: it must load first (ADR 0087).
import "regenerator-runtime/runtime.js";
import { fitToPaper } from "@networksinsights/tool-sdk/chart";
import { chartWorker } from "@networksinsights/tool-sdk/chart-worker";
import { defineWorker, ToolError } from "@networksinsights/tool-sdk/worker";
import fontkit from "@pdf-lib/fontkit";
import {
  clip,
  degrees,
  drawText,
  endPath,
  LineCapStyle,
  PDFDocument,
  PDFHexString,
  type PDFImage,
  PDFName,
  PDFOperator,
  PDFOperatorNames,
  popGraphicsState,
  pushGraphicsState,
  rectangle,
  rgb,
} from "pdf-lib";
import {
  drawFamily,
  type Family,
  gedcomText,
  isPhoto,
  type Job,
  type JobResult,
  LIMITS,
  MESSAGES,
  PHOTO_LIMITS,
  readGedcom,
  TooMany,
  withoutLiving,
  writeGedcom,
} from "./logic";

// The Web Worker of "Family Tree Maker" (ADR 0096): it reads GEDCOM files, makes photos small, and
// draws the tree as a picture or a PDF from the same marks. Nothing leaves the device.

const charts = chartWorker<Blob>(
  {
    clip,
    degrees,
    drawText,
    endPath,
    LineCapStyle,
    PDFHexString,
    PDFName,
    PDFOperator,
    PDFOperatorNames,
    popGraphicsState,
    pushGraphicsState,
    rectangle,
    rgb,
  },
  async () => {
    const pdf = await PDFDocument.create();
    pdf.registerFontkit(fontkit);
    return pdf;
  },
  (width, height) => new OffscreenCanvas(width, height),
);

/** The middle square of a photo, small, as a data address. */
async function smallPhoto(file: File): Promise<string> {
  if (file.size > PHOTO_LIMITS.bytes) throw new ToolError(MESSAGES.photoSize);
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new ToolError(MESSAGES.photo);
  }
  const { width, height } = bitmap;
  const side = Math.min(width, height);
  const canvas = new OffscreenCanvas(PHOTO_LIMITS.side, PHOTO_LIMITS.side);
  const context = canvas.getContext("2d");
  if (!context) throw new ToolError(MESSAGES.photo);
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.imageSmoothingQuality = "high";
  // A little above the middle: faces are there in an upright photo.
  const top = (height - side) * (height > width ? 0.3 : 0.5);
  context.drawImage(bitmap, (width - side) / 2, top, side, side, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  for (const quality of [0.85, 0.7, 0.5]) {
    const blob = await canvas.convertToBlob({ type: "image/jpeg", quality });
    const bytes = new Uint8Array(await blob.arrayBuffer());
    let text = "";
    for (const byte of bytes) text += String.fromCharCode(byte);
    const photo = `data:image/jpeg;base64,${btoa(text)}`;
    if (photo.length <= LIMITS.photo && isPhoto(photo)) return photo;
  }
  throw new ToolError(MESSAGES.photo);
}

const photoBytes = (photo: string) =>
  Uint8Array.from(atob(photo.slice(photo.indexOf(",") + 1)), (char) => char.charCodeAt(0));

/** Decoded photos, kept while the visitor works. */
const bitmaps = new Map<string, Promise<ImageBitmap | null>>();
async function photoBitmaps(family: Family): Promise<Map<string, ImageBitmap | null>> {
  const found = new Map<string, ImageBitmap | null>();
  if (!family.photos) return found;
  for (const { id, photo } of family.people) {
    if (photo === "") continue;
    let bitmap = bitmaps.get(photo);
    if (!bitmap) {
      // A photo from a changed file may be no picture at all: its place stays grey.
      bitmap = createImageBitmap(new Blob([photoBytes(photo)], { type: "image/jpeg" })).catch(
        () => null,
      );
      bitmaps.set(photo, bitmap);
    }
    found.set(String(id), await bitmap);
  }
  return found;
}

async function photoImages(
  family: Family,
  pdf: PDFDocument,
): Promise<Map<string, PDFImage | null>> {
  const found = new Map<string, PDFImage | null>();
  if (!family.photos) return found;
  for (const { id, photo } of family.people)
    if (photo !== "")
      found.set(String(id), await pdf.embedJpg(photoBytes(photo)).catch(() => null));
  return found;
}

defineWorker<Job, JobResult>(async (input, context) => {
  if (input.kind === "photo") return { kind: "photo", photo: await smallPhoto(input.file) };
  if (input.kind === "gedcom") {
    const text = gedcomText(new Uint8Array(await input.file.arrayBuffer()));
    if ("error" in text) throw new ToolError(text.error);
    const read = readGedcom(text.text);
    if ("error" in read) throw new ToolError(read.error);
    return { kind: "gedcom", ...read };
  }
  const family = input.family.hideLiving ? withoutLiving(input.family, input.year) : input.family;
  if (input.kind === "write") return { kind: "write", text: writeGedcom(family) };
  const env = await charts.textEnv([
    family.heading,
    ...family.people.flatMap((person) => [
      person.given,
      person.surname,
      person.birth,
      person.birthPlace,
      person.death,
    ]),
  ]);
  let drawn: ReturnType<typeof drawFamily>;
  try {
    drawn = drawFamily(family, env);
  } catch (caught) {
    throw caught instanceof TooMany ? new ToolError(caught.message) : caught;
  }
  const { page, cards, shown, smallest } = drawn;
  switch (input.kind) {
    case "preview":
      return {
        kind: "preview",
        picture: await charts.preview(page, await photoBitmaps(family)),
        width: page.width,
        height: page.height,
        smallest,
        cards,
        shown,
        missing: env.tally.missing,
      };
    case "png":
      return { kind: "png", picture: await charts.picture(page, await photoBitmaps(family)) };
    case "pdf": {
      const sheet = fitToPaper(page, family.paper, family.turn).page;
      const title = family.heading.trim() || "Family tree";
      const bytes = await charts.pdf([sheet], title, context, (pdf) => photoImages(family, pdf));
      return { kind: "pdf", bytes };
    }
  }
});
